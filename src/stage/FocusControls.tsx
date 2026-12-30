import React, { useState } from 'react';
import { maxFocusMinutes, validFocusMinutes } from '../shared/focus';
import './focus.css';

export function FocusControls() {
  const [muted, setMuted] = useState(false);
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState('30');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const minutes = Number(value);
  const valid = validFocusMinutes(minutes);

  const start = async (duration: number) => {
    if (busy || !validFocusMinutes(duration)) return;
    setBusy(true);
    setFailed(false);
    // The stage closes the menu when the main process confirms the session.
    if (!await window.anypet.startFocus(duration, muted).catch(() => false)) {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <form className="pet-focus" aria-label="陪我专注" onSubmit={event => {
      event.preventDefault();
      if (custom) void start(minutes);
    }}>
      <div className="focus-heading">
        <strong>陪我专注</strong>
        <label title="本次不发送定时提醒，结束时只伸懒腰">
          <input type="checkbox" checked={muted} onChange={e => setMuted(e.target.checked)} />
          本次静音
        </label>
      </div>
      <div className="area-options">
        {[25, 50].map(n => <button key={n} type="button" disabled={busy}
          onClick={() => void start(n)}>{n} 分钟</button>)}
        <button type="button" disabled={busy} aria-expanded={custom}
          onClick={() => setCustom(!custom)}>自定义</button>
      </div>
      {custom && <>
        <div className="focus-duration">
          <label>
            <input type="number" min={1} max={maxFocusMinutes} step={1} required autoFocus
              aria-label="自定义专注时长（分钟）" aria-invalid={!valid} aria-describedby="focus-range"
              value={value} onChange={e => setValue(e.target.value)} />
            分钟
          </label>
          <button type="submit" disabled={busy || !valid}>开始专注</button>
        </div>
        <span id="focus-range" aria-live="polite" className={valid ? '' : 'focus-error'}>
          {valid ? '可选' : '请输入'} 1～{maxFocusMinutes} 的整数
        </span>
      </>}
      {failed && <div className="focus-error" role="alert">暂时无法开始，请重新打开菜单。</div>}
      <div>全体在角落陪伴，可从托盘提前结束。</div>
      <div>{muted ? '本次暂停提醒，结束时只伸懒腰。' : '定时提醒照常发送。'}</div>
    </form>
  );
}
