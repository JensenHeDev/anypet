import { existsSync, readdirSync, watch } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'

export function rollout(thread, home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  if (!/^[a-f0-9-]{36}$/i.test(thread)) throw Error('缺少当前 Codex 会话标识')
  // Codex 按日期分目录。仅定位指定线程，兼容跨午夜、UTC 和本地日期。
  const dates = new Set()
  for (const offset of [-1, 0, 1]) {
    const d = new Date(Date.now() + offset * 86400000)
    dates.add(d.toISOString().slice(0, 10))
    dates.add([d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-'))
  }
  for (const date of dates) {
    const dir = join(home, 'sessions', ...date.split('-'))
    if (!existsSync(dir)) continue
    const found = readdirSync(dir).find(f => f.endsWith(`-${thread}.jsonl`))
    if (found) return join(dir, found)
  }
  throw Error('无法定位新窗口的用量记录，暂停接力')
}

export function observe(meter, event) {
  const p = event.payload ?? {}
  if (event.type === 'response_item') {
    if (['function_call', 'custom_tool_call', 'web_search_call'].includes(p.type) ||
        (p.type === 'message' && p.role === 'assistant')) meter.rounds++
  }
  if (event.type === 'event_msg') {
    if (p.type === 'token_count') {
      const used = p.info?.last_token_usage?.total_tokens
      if (Number.isFinite(used)) meter.context = Math.max(meter.context, used)
    }
    if (p.type === 'task_complete') meter.ended = true
    if (p.type === 'turn_aborted' || p.type === 'error') meter.failed = true
  }
  if (event.type === 'compacted' || p.type === 'context_compacted') meter.failed = true
}

export function handoff(text, stage, n) {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  const head = /^# AnyPet (\d+)\/(\d+) (DONE|CONTINUE|BLOCKED)$/.exec(lines[0].trim())
  if (!head || Number(head[1]) !== stage + 1 || Number(head[2]) !== n) {
    throw Error(`交接文件必须以 # AnyPet ${stage + 1}/${n} DONE、CONTINUE 或 BLOCKED 开头`)
  }
  for (const heading of ['当前进度', '已改文件', '验证结果', '下一步清单']) {
    const at = lines.findIndex(line => line.trim() === '## ' + heading)
    const body = lines.slice(at + 1).find(line => line.trim())
    if (at < 0 || !body || /^#/.test(body)) throw Error('交接文件缺少内容：' + heading)
  }
  return head[3]
}

// 只读取新写入的完整 JSONL 记录。对外仅返回计数、结束和错误标记。
export async function monitor(file, { paused, onProgress, onWarning, start = 0, timeLimit = 3 * 3600000 }) {
  const meter = { rounds: 0, context: 0 }
  const fd = await open(file, 'r')
  let position = start, warning = false, changed = true
  const deadline = Date.now() + timeLimit
  const watcher = watch(file, () => { changed = true })
  watcher.on('error', () => { meter.failed = true })
  try {
    while (Date.now() < deadline) {
      if (meter.failed) throw Error('会话出错、被取消或发生压缩，请检查当前窗口及账户额度')
      if (changed) {
        changed = false
        const size = (await fd.stat()).size
        if (size < position) throw Error('会话记录已切换')
        if (size > position) {
          const buffer = Buffer.alloc(size - position)
          const { bytesRead } = await fd.read(buffer, 0, buffer.length, position)
          const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1
          for (const line of buffer.toString('utf8', 0, end).split('\n')) {
            if (line.trim()) observe(meter, JSON.parse(line))
          }
          position += end
          onProgress({ rounds: meter.rounds, context: meter.context })
        }
      }
      if (meter.failed) continue
      if (meter.ended) return meter
      if (!warning && (paused() || meter.rounds >= 50 || meter.context >= 150000)) {
        warning = true
        await onWarning()
      }
      // Windows 某些文件系统会合并通知，定期核对长度以免漏掉最后一次写入。
      await delay(1500)
      changed ||= (await fd.stat()).size > position
    }
    throw Error('等待当前窗口超时，未开启下一窗口')
  } finally {
    watcher.close()
    await fd.close()
  }
}
