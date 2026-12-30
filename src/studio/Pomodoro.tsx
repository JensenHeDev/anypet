import React, { useEffect, useState } from 'react';
import { Timer } from 'lucide-react';
import { validPlan, type TimerSnapshot } from '../shared/focus';
import './desktopControls.css';

function Countdown({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000));
  return <strong role="timer">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong>;
}

export default function Pomodoro({ active }: { active: boolean }) {
  const [snapshot, setSnapshot] = useState<TimerSnapshot>();
  const [draft, setDraft] = useState({ work: '25', rest: '5', rounds: '4' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let mounted = true;
    const sync = (next: TimerSnapshot) => {
      if (mounted) setSnapshot(old => old && old.revision > next.revision ? old : next);
    };
    const off = window.anypet.onTimer(sync);
    void window.anypet.getTimer().then(sync).catch(() => {
      if (mounted) setError('无法读取计时器，请重新打开提醒。');
    });
    return () => { mounted = false; off(); };
  }, []);

  const plan = { work: Number(draft.work), rest: Number(draft.rest), rounds: Number(draft.rounds) };
  const session = snapshot?.session;
  const cycle = session?.pomodoro;
  const toggle = async () => {
    if (!snapshot || busy) return;
    setBusy(true);
    setError('');
    try {
      const ok = session ? await window.anypet.stopTimer(snapshot.revision) : await window.anypet.startPomodoro(plan);
      if (!ok) setError('计时状态已变，请确认当前轮次和桌宠后再试。');
    } catch { setError('操作失败，请重新打开提醒。'); }
    finally { setBusy(false); }
  };

  return <section className="pomodoro" aria-label="番茄钟">
    <div className="timer-heading">
      <Timer size={16} aria-hidden />
      <b>{session && !cycle ? '陪我专注' : '番茄钟'}</b>
      {session && <>
        <span role="status">{cycle ? `第 ${cycle.round}/${cycle.rounds} 轮 · ${cycle.phase === 'rest' ? '休息' : '专注'}`
          : session.muted ? '本次静音' : '专注中'}</span>
        <Countdown key={session.endsAt} endsAt={session.endsAt} />
        <button type="button" disabled={busy} onClick={toggle}>{cycle ? '结束番茄钟' : '提前结束专注'}</button>
      </>}
    </div>
    {!session && <form onSubmit={event => { event.preventDefault(); void toggle(); }}>
      {([['work', '专注', '分钟', 1, 480], ['rest', '休息', '分钟', 1, 60], ['rounds', '循环', '轮', 2, 8]] as const)
        .map(([key, label, unit, min, max]) =>
          <label key={key}>{label}<input type="number" required min={min} max={max} step={1}
            value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })}
            aria-label={label + '（' + unit + '）'} />{unit}</label>)}
      <button type="submit" disabled={!snapshot || busy || !active || !validPlan(plan)}>开始番茄钟</button>
    </form>}
    <div className="timer-note">{!active ? '请先投放桌宠。收纳后计时继续，提醒静默。'
      : !session && !validPlan(plan) ? '请填整数，专注 1–480 分钟，休息 1–60 分钟，循环 2–8 轮。'
      : session && !cycle ? '可在托盘提前结束本次专注。'
      : '专注时桌宠在角落陪伴，轮间休息时恢复互动。关闭工坊后继续计时，退出应用后结束。'}</div>
    {error && <div role="alert">{error}</div>}
  </section>;
}
