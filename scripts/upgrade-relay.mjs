import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { assignment, isRelease, stages } from './upgrade-plan.mjs'
import { handoff, monitor, rollout } from './upgrade-session.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, '')
process.chdir(root)
const dir = join(root, '.upgrade-relay')
const stateFile = join(dir, 'state.json')
const lock = join(dir, 'running')
const stop = join(dir, 'pause')
const paused = () => existsSync(stop)
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const save = (file, obj) => {
  const temp = file + '.' + process.pid + '.tmp'
  writeFileSync(temp, JSON.stringify(obj, null, 2) + '\n')
  renameSync(temp, file)
}
const snapshot = state => save(stateFile, { ...state, updated: new Date().toISOString() })
const binding = n => join(dir, `bind-${n}.json`)
const getHandoff = state => {
  if (!existsSync('HANDOFF.md')) throw Error('缺少 HANDOFF.md')
  return handoff(readFileSync('HANDOFF.md', 'utf8'), state.stage, state.window)
}

function orca(...args) {
  const cli = process.env.ORCA_CLI_COMMAND || (process.env.ORCA_DEV_REPO_ROOT ? 'orca-dev' : 'orca')
  const p = spawnSync(cli, [...args, '--environment', 'local', '--json'], {
    encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024,
  })
  let reply
  try { reply = JSON.parse(p.stdout) } catch { /* 不输出可能含有私密内容的原始回执 */ }
  if (p.status !== 0 || !reply?.ok || !reply.result) {
    throw Error(`Orca ${args.slice(0, 2).join(' ')} 未确认成功（${p.error?.code ?? reply?.error?.code ?? p.status}），请检查 Orca，勿重复投递`)
  }
  return reply.result
}

const sessionId = str => String(str ?? '').replace(/^orca_session_id:/, '')
function resolveChat(handle) {
  // Orca 1.4.x 的 structured handle 也可能是窗格地址，不能拼上会话前缀。
  const reply = orca('agent', 'show', handle)
  if (!reply.orcaSessionId || reply.places?.length !== 1 || reply.places[0].agent !== 'codex') {
    throw Error('无法唯一确定当前 Codex 窗口')
  }
  return sessionId(reply.orcaSessionId)
}
function launch(state) {
  const reply = orca('agent', 'launch', '--worktree', 'path:' + root, '--agent', 'codex',
    '--surface', 'chat', '--prompt', assignment(state.stage, state.window))
  const { outcome } = reply.launch ?? reply
  const id = sessionId(outcome?.handle ?? outcome?.orcaSessionId)
  if (outcome?.kind !== 'structured' || !/^[\w-]+$/.test(id)) {
    console.log('回执形式', Object.keys(outcome ?? {}))
    throw Error('未确认独立 Orca 聊天，请检查已创建的窗口，勿重复启动')
  }
  return id
}

function confirmDone(id) {
  const { places } = orca('agent', 'show', 'orca_session_id:' + id)
  if (!places?.length || !places.every(p => p.state === 'done')) {
    throw Error('上一窗口未确认结束，禁止并发接力')
  }
}

function runChecks(i) {
  const checks = [['npm', 'test'], ['node', 'node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json']]
  if (isRelease(i)) {
    const version = stages[i][0]
    if (read('package.json').version !== version || read('package-lock.json').version !== version ||
        read('package-lock.json').packages[''].version !== version) throw Error('版本号或锁文件尚未对齐')
    checks.push(['npm', 'run', 'test:desktop'], ['npm', 'run', 'dist'])
  }
  for (const [cmd, ...args] of checks) {
    const label = [cmd, ...args].join(' ')
    console.log('验证', label)
    // 参数均为上方固定常量，不执行交接文件或聊天中给出的命令。
    const p = spawnSync(cmd, args, { shell: process.platform === 'win32' && cmd === 'npm',
      stdio: 'ignore', windowsHide: true, timeout: 20 * 60 * 1000 })
    if (p.status !== 0) throw Error(`独立验证失败，请检查 ${label}`)
  }
}

function bind(state, n) {
  if (Number(n) !== state.window || !['starting', 'binding'].includes(state.status)) throw Error('当前窗口编号或状态无效')
  const id = sessionId(process.env.ORCA_AGENT_SESSION_ID)
  if (!id || (state.chat && state.chat !== id && resolveChat(state.chat) !== id)) throw Error('当前窗口与接力任务不匹配')
  const thread = process.env.CODEX_THREAD_ID
  const start = statSync(rollout(thread)).size
  const file = binding(n)
  if (existsSync(file) && read(file).thread !== thread) throw Error('已有其他会话接手')
  save(file, { id, thread, start })
  console.log('已接手', state.stage + 1, stages[state.stage][1])
}

async function watchChat(state) {
  const file = binding(state.window)
  // 仅等待新窗口自报身份，不读取其他聊天，不靠超时判断工作完成。
  for (let i = 0; i < 240 && !existsSync(file); i++) await delay(1000)
  if (!existsSync(file)) throw Error('新窗口未报到，请核对启动状态、权限和额度')
  const { id, thread, start } = read(file)
  if (id !== state.chat && id !== resolveChat(state.chat)) throw Error('报到的会话与新窗口不一致')
  state.chat = id
  state.status = 'working'
  snapshot(state)
  await monitor(rollout(thread), {
    paused, start,
    onProgress(meter) { Object.assign(state, meter); snapshot(state) },
    onWarning() {
      if (state.warned) return
      state.warned = true
      snapshot(state)
      const reason = paused() ? '用户要求暂停接力' : '接近本窗口交接预算'
      orca('agent', 'send', 'orca_session_id:' + id, reason +
        '。请立即收尾，完成当前验证，按约定更新 HANDOFF.md 并执行 check。未完成写 CONTINUE，阻塞写 BLOCKED。不要启动新任务或新会话。', '--now')
    },
  })
  await delay(3500)
  confirmDone(id)
}

async function run(command, target) {
  mkdirSync(dir, { recursive: true })
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'))
    try { process.kill(pid, 0) } catch (e) {
      if (e.code === 'ESRCH' && command === 'resume') rmSync(lock)
    }
  }
  if (existsSync(lock)) throw Error('已有接力程序在运行，使用 status 查看')
  writeFileSync(lock, String(process.pid), { flag: 'wx' })
  let state
  try {
    let reconnect = false
    if (command === 'start') {
      if (existsSync(stateFile)) throw Error('已有进度，请使用 status 或 resume')
      const end = stages.findLastIndex(s => s[0] === target?.replace(/^v/, '')) + 1
      if (!end) throw Error('请指定目标版本，例如 start v1.8.0')
      if (!existsSync('docs/roadmap.zh-CN.md')) throw Error('缺少升级路线图')
      state = { stage: 0, end, window: 0, attempt: 0, status: 'ready', history: [] }
    } else {
      const previous = read(stateFile)
      if (previous.status === 'complete') throw Error('目标版本已完成')
      if (previous.chat && !existsSync(binding(previous.window))) {
        previous.chat = resolveChat(previous.chat)
        reconnect = true
      }
      if (previous.chat) confirmDone(previous.chat)
      if (previous.launchPending) throw Error('上次启动回执不明，请在 Orca 核对窗口')
      state = previous
      state.attempt = 0
      delete state.reason
    }
    rmSync(stop, { force: true })
    while (state.stage < state.end) {
      if (paused()) throw Error('已按要求暂停')
      if (state.attempt >= 3) throw Error('同一阶段连续三次未完成，请核对交接进度')
      if (reconnect) {
        reconnect = false
        state.status = 'binding'
        snapshot(state)
        orca('agent', 'send', 'orca_session_id:' + state.chat,
          `接力程序已经核对窗口。请在原窗口重试报到并继续原任务。 ${assignment(state.stage, state.window)}`)
      } else {
        Object.assign(state, { window: state.window + 1, attempt: state.attempt + 1, chat: null,
          status: 'starting', launchPending: true, rounds: 0, context: 0, warned: false })
        snapshot(state)
        console.log(`窗口 ${state.window}，阶段 ${state.stage + 1}/${state.end}，${stages[state.stage][1]}`)
        state.chat = launch(state)
        state.launchPending = false
      }
      state.status = 'binding'
      snapshot(state)
      await watchChat(state)
      const result = getHandoff(state)
      state.status = 'checking'
      snapshot(state)
      if (result === 'BLOCKED') throw Error('当前阶段有阻塞，请阅读 HANDOFF.md')
      if (result === 'DONE') runChecks(state.stage)
      state.history.push({ stage: state.stage + 1, window: state.window, result,
        rounds: state.rounds, context: state.context })
      if (result === 'DONE') {
        state.stage++
        state.attempt = 0
      }
      state.chat = null
      state.status = 'ready'
      snapshot(state)
    }
    state.status = 'complete'
    snapshot(state)
    console.log('已完成本地升级和自动验证，未对外发布。')
  } catch (e) {
    if (state) {
      state.status = 'paused'
      state.reason = e.message
      snapshot(state)
    }
    throw e
  } finally {
    rmSync(lock, { force: true })
  }
}

async function main([command = 'status', arg]) {
  if (command === 'start' || command === 'resume') return run(command, arg)
  if (command === 'status' && !existsSync(stateFile)) return console.log('尚未启动')
  const state = read(stateFile)
  if (command === 'bind') return bind(state, arg)
  if (command === 'check') return console.log('交接格式有效', getHandoff(state))
  if (command === 'pause') {
    writeFileSync(stop, '')
    return console.log('已要求暂停，当前窗口收尾后不再启动下一窗口')
  }
  if (command !== 'status') throw Error('可用命令为 start、status、pause、resume、bind、check')
  console.log({ status: state.status, target: stages[state.end - 1][0], completed: state.stage,
    total: state.end, stage: state.stage < state.end ? stages[state.stage][1] : '全部完成',
    window: state.window, rounds: state.rounds, context: state.context,
    pauseRequested: paused(), reason: state.reason, updated: state.updated })
}

main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1 })
