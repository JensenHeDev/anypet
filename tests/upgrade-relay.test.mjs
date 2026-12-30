import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { handoff, monitor, observe } from '../scripts/upgrade-session.mjs'
import { assignment, isRelease, stages } from '../scripts/upgrade-plan.mjs'

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), 'anypet-relay-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

const report = '# AnyPet 1/2 DONE\n## 当前进度\n已完成\n## 已改文件\n模块\n## 验证结果\n已通过\n## 下一步清单\n验收'

test('24 个阶段和 6 次版本验收按顺序执行', () => {
  assert.equal(stages.length, 24)
  assert.deepEqual(stages.flatMap((_, i) => isRelease(i) ? [i + 1] : []), [3, 6, 11, 15, 20, 24])
  assert.match(assignment(4, 7), /# AnyPet 5\/7 DONE/)
})

test('拒绝上一窗口、上一阶段和缺少验证的交接，兼容 Windows 行尾', () => {
  assert.equal(handoff(report.replaceAll('\n', '\r\n'), 0, 2), 'DONE')
  for (const status of ['CONTINUE', 'BLOCKED']) {
    assert.equal(handoff(report.replace('DONE', status), 0, 2), status)
  }
  assert.throws(() => handoff(report, 1, 2))
  assert.throws(() => handoff(report, 0, 3))
  assert.throws(() => handoff(report.replace('已通过', ''), 0, 2))
})

test('只累计助手消息、工具调用与当前上下文，错误和压缩会阻塞', () => {
  const m = { rounds: 0, context: 0 }
  for (const [type, role] of [['message','user'], ['message','assistant'], ['custom_tool_call'], ['function_call_output']]) {
    observe(m, { type: 'response_item', payload: { type, role } })
  }
  observe(m, { type: 'event_msg', payload: { type: 'token_count',
    info: { last_token_usage: { total_tokens: 12000 }, total_token_usage: { total_tokens: 1200000 } } } })
  assert.deepEqual(m, { rounds: 2, context: 12000 })
  for (const event of [{ type: 'compacted' }, { type: 'event_msg', payload: { type: 'error' } }]) {
    const other = { ...m }
    observe(other, event)
    assert.equal(other.failed, true)
  }
})

test('到线自动提醒一次，等到完整的结束记录才退出', async t => {
  const file = join(folder(t), 'events.jsonl')
  writeFileSync(file, JSON.stringify({ type: 'event_msg', payload: {
    type: 'token_count', info: { last_token_usage: { total_tokens: 151000 } },
  } }) + '\n{"type":"event_msg",')
  let sent = 0
  const result = await monitor(file, { paused: () => false, onProgress() {}, timeLimit: 5000,
    onWarning() { sent++; appendFileSync(file, '"payload":{"type":"task_complete"}}\n') } })
  assert.equal(sent, 1)
  assert.equal(result.ended, true)
})

test('隔离模拟 Orca 启动、报到、同阶段续接、独立验证、跨阶段和阻塞暂停', t => {
  const cwd = folder(t)
  for (const dir of ['scripts', 'docs', 'node_modules/typescript/bin']) mkdirSync(join(cwd, dir), { recursive: true })
  for (const file of ['upgrade-plan.mjs', 'upgrade-session.mjs', 'upgrade-relay.mjs']) {
    copyFileSync(new URL('../scripts/' + file, import.meta.url), join(cwd, 'scripts', file))
  }
  writeFileSync(join(cwd, 'docs/roadmap.zh-CN.md'), '')
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { test: 'node --version' } }))
  writeFileSync(join(cwd, 'node_modules/typescript/bin/tsc'), '')
  // 只在临时目录内使用 Node 模拟 Orca CLI，绝不打开真实会话。
  writeFileSync(join(cwd, 'agent'), `
    const fs = require('node:fs'), path = require('node:path')
    const state = JSON.parse(fs.readFileSync('.upgrade-relay/state.json'))
    const n = state.window, id = 'chat-' + n
    if (process.argv[2] === 'show') {
      console.log(JSON.stringify({ok:true,result:{orcaSessionId:id,places:[{agent:'codex',state:'done'}]}}))
    } else {
      const thread = require('node:crypto').randomUUID()
      const dir = path.join('sessions', ...new Date().toISOString().slice(0,10).split('-'))
      fs.mkdirSync(dir, {recursive:true})
      const log = path.join(dir, 'rollout-' + thread + '.jsonl')
      fs.writeFileSync(log, JSON.stringify({type:'event_msg',payload:{type:'turn_aborted'}}) + '\\n')
      require('node:child_process').execFileSync(process.execPath, ['scripts/upgrade-relay.mjs','bind',String(n)],
        {env:{...process.env,ORCA_AGENT_SESSION_ID:id,CODEX_THREAD_ID:thread}})
      fs.writeFileSync('HANDOFF.md', ${JSON.stringify(report)}.replace('1/2 DONE',
        ['','1/1 CONTINUE','1/2 DONE','2/3 BLOCKED'][n]))
      fs.appendFileSync(log, JSON.stringify({type:'event_msg',payload:{type:'task_complete'}}) + '\\n')
      console.log(JSON.stringify({ok:true,result:{outcome:{kind:'structured',handle:'pane-'+n}}}))
    }
  `)
  const result = spawnSync(process.execPath, ['scripts/upgrade-relay.mjs', 'start', 'v1.4.1'],
    { cwd, encoding: 'utf8', timeout: 30000, env: { ...process.env, ORCA_CLI_COMMAND: process.execPath, CODEX_HOME: cwd } })
  assert.equal(result.status, 1)
  const state = JSON.parse(readFileSync(join(cwd, '.upgrade-relay/state.json')))
  assert.equal(state.status, 'paused')
  assert.match(state.reason, /阻塞/)
  assert.deepEqual(state.history.map(s => [s.stage, s.result]), [[1, 'CONTINUE'], [1, 'DONE']])
  assert.equal(state.stage, 1)
  assert.equal(state.window, 3)
})
