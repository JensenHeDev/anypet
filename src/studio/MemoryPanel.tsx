import { useI18n } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { BookHeart, ChevronDown, ChevronUp, RotateCcw, Trash2 } from 'lucide-react';
import { localDay, type MemoryOptions, type PetMemory, type Toy } from '../shared/memory';
import { replayMessages } from '../shared/replay';
import type { MemoryResult, WardrobePet } from '../shared/types';
import { memoryView, toyNames } from './memoryView';

interface Props {
  pet: WardrobePet;
  now: number;
  busy: boolean;
  setUpdating: (value: boolean) => void;
}

const toys = Object.keys(toyNames) as Toy[];
const readError = '无法读取回忆，请在衣柜的「本机快照与恢复」中检查存档。';

export default function MemoryPanel({ pet, now, busy, setUpdating }: Props) {
  const { t } = useI18n();
  const [memory, setMemory] = useState<PetMemory>();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const confirm = useRef<HTMLDialogElement>(null);
  const working = useRef(false);
  const revision = useRef(0);
  const today = localDay(now);
  const counts = Object.values(pet.progress?.counts ?? {}).join(',');

  // Refresh an open profile on a real completion or local midnight, not on
  // each clock tick or mood change. A late read cannot undo a clear or opt-out.
  useEffect(() => {
    const current = ++revision.current;
    setNotice('');
    void window.anypet.getMemory(pet.id).then(result => {
      if (revision.current !== current) return;
      if (result.ok) {
        setMemory(result.memory);
        setError('');
      } else {
        setMemory(undefined);
        setError(t(result.error));
      }
    }).catch(() => {
      if (revision.current === current) { setMemory(undefined); setError(t(readError)); }
    });
    return () => { revision.current++; };
  }, [pet.id, today, counts, retry]);

  async function run(action: () => Promise<void>) {
    if (busy || working.current) return;
    working.current = true;
    setUpdating(true);
    setNotice('');
    setError('');
    try { await action(); }
    catch { setError(t('操作未能确认，请重新打开档案检查。')); }
    finally {
      working.current = false;
      setUpdating(false);
    }
  }

  async function update(options?: Partial<MemoryOptions>) {
    await run(async () => {
      const current = ++revision.current;
      const result: MemoryResult = options ? await window.anypet.setMemoryOptions(pet.id, options) :
        await window.anypet.clearMemory(pet.id);
      if (!result.ok) { setError(t(result.error)); return; }
      if (revision.current === current) setMemory(result.memory);
      if (!options) {
        setExpanded(false);
        setNotice(t('已清除这只宠物的回忆和本机快照中的相关记录。'));
      } else if (!result.memory.recording) setNotice(t('已停止记录和邀玩，已有回忆仍可查看。'));
      else setNotice(result.memory.invitations ? t('已开启记录和主动邀玩。') : t('只记录互动，不主动邀玩。'));
    });
    if (!options) confirm.current?.close();
  }

  function replay(toy: Toy) {
    void run(async () => {
      const status = !pet.active ? 'stowed' : pet.missingImages?.includes('main') ? 'missing' :
        await window.anypet.replayToy(pet.id, toy);
      if (status === 'started') setNotice(t('{0}已放上桌面，完成互动后才会计数。', t(toyNames[toy])));
      else setError(t(replayMessages[status]));
    });
  }

  if (!memory) return <div className="memory-panel">
    <h3>{t("共同回忆")}</h3>
    {error ? <><p role="alert" className="error">{error}</p>
      <button onClick={() => { setError(''); setRetry(n => n + 1); }}>{t("重新读取")}</button></> :
      <p role="status">{t("正在读取本机回忆…")}</p>}
  </div>;

  const { week, recent, milestones, preference } = memoryView(memory, now, t);
  const { favorite } = preference;
  const playable = toys.filter(toy => preference.counts[toy] || pet.progress?.counts[toy] ||
    milestones.some(event => event.toy === toy));
  const dateLabel = (day: string) => day === today ? t('今天') : day === week[1].day ? t('昨天') :
    day.slice(0, 4) === today.slice(0, 4) ? t('{0} 月 {1} 日', Number(day.slice(5, 7)), Number(day.slice(8))) : day;
  return <div className="memory-panel" role="region" aria-labelledby="memory-heading">
    <div className="memory-heading">
      <h3 id="memory-heading"><BookHeart size={16} aria-hidden="true" />{t("共同回忆")}</h3>
      <button aria-expanded={expanded} aria-controls="memory-history" onClick={() => setExpanded(!expanded)}>
        {expanded ? <>{t("收起")}<ChevronUp size={15} aria-hidden="true" /></> :
          <>{t("展开近七天")}<ChevronDown size={15} aria-hidden="true" /></>}
      </button>
    </div>
    {favorite && <p className="memory-favorite">{t('最近最常玩{0}，近七天共 {1} 次。', t(toyNames[favorite]), preference.counts[favorite])}</p>}
    {!expanded && (recent.length ? <ul className="memory-facts" aria-label={t("最近的回忆")}>
      {recent.map(({ day, text }, i) => <li key={i}>
        <time dateTime={day}>{dateLabel(day)}</time><span>{text}</span>
      </li>)}
    </ul> : <p>{memory.recording ? t('还没有回忆。下次完成互动，就会记在这里。') :
      t('开启记录后，可以在这里回看一起玩过的日子。')}</p>)}
    {playable.length > 0 && <div className="memory-play" role="group" aria-label={t("再玩一次")}>
      <span>{t("再玩一次")}</span>
      {playable.map(toy => <button key={toy} aria-label={t('再玩一次 · ') + t(toyNames[toy])}
        aria-disabled={busy} onClick={() => replay(toy)}>
        <RotateCcw size={13} aria-hidden="true" />{t(toyNames[toy])}
      </button>)}
    </div>}
    <div className="memory-controls">
      <label><input type="checkbox" role="switch" checked={memory.recording} aria-disabled={busy}
        aria-describedby="memory-policy" onChange={e => void update({ recording: e.target.checked })} />
        {t("记录近期互动")}</label>
      <label><input type="checkbox" role="switch" checked={memory.invitations} aria-disabled={busy || !memory.recording}
        disabled={!memory.recording} aria-describedby="memory-policy"
        onChange={e => void update({ invitations: e.target.checked })} />{t("主动邀玩")}</label>
      <button className="memory-clear" aria-disabled={busy} onClick={() => { if (!busy) confirm.current?.showModal(); }}>
        <Trash2 size={14} aria-hidden="true" />{t("清除回忆")}
      </button>
    </div>
    <small id="memory-policy">{t("开关立即生效。只在本机保存七天内每天的互动次数、最近两种互动和玩具完成时间，另留最近 20 条里程碑。分享包不含回忆。")}{" "}
      {memory.recording ? t('主动邀玩全桌面每天最多一次。关闭记录也会关闭邀玩。') :
        t('只开启记录就能回看，也可再开启邀玩。')}</small>
    <div role="status" aria-atomic="true">{notice}</div>
    {error && <p role="alert" className="error">{error}</p>}
    <div id="memory-history" hidden={!expanded}>
      {expanded && <>
        <h4>{t("近七天")}</h4>
        <p>{toys.map(toy => t('{0} {1} 次', t(toyNames[toy]), preference.counts[toy])).join('　·　')}</p>
        <ol className="memory-facts" aria-label={t("七日互动")}>
          {week.map(({ day, facts }) => <li key={day}>
            <time dateTime={day}>{dateLabel(day)}</time>
            {facts.length ? <span>{facts.map(f => f.text).join(t('、'))}</span> : <small>{t("暂无记录")}</small>}
          </li>)}
        </ol>
        <h4>{t("里程碑")}</h4>
        {milestones.length ? <ol className="memory-facts" aria-label={t("里程碑")}>
          {milestones.map(({ day, text }, i) => <li key={i}><time dateTime={day}>{day}</time><span>{text}</span></li>)}
        </ol> : <p>{t("还没有里程碑。首次玩玩具、亲密度升级或累计接球 10 次、50 次时会记在这里。")}</p>}
      </>}
    </div>
    <dialog className="companion memory-confirm" ref={confirm} aria-labelledby="erase-title" aria-describedby="erase-description"
      onCancel={e => { e.stopPropagation(); if (working.current) e.preventDefault(); }}>
      <section>
        <h3 id="erase-title">{t('清除「{0}」的回忆？', pet.name)}</h3>
        <div id="erase-description">
          <p>{t("将永久清除这只宠物的七天互动记录、里程碑和本机恢复快照中的相关回忆。此操作无法撤销。")}</p>
          <p>{t("亲密度、累计次数（含双宠接球局数）、性格、原照和当前开关保持不变。")}{" "}{memory.recording && t('记录仍开启，之后的互动会生成新回忆。')}</p>
          <p>{t("自行复制的备份、旧目录和隔离的损坏原件不会被修改。隔离原件可在「本机快照与恢复」中随全部快照一起清理。")}</p>
        </div>
      </section>
      <footer>
        <button disabled={busy} onClick={() => confirm.current?.close()}>{t("取消")}</button>
        <button className="memory-clear" aria-disabled={busy} onClick={() => void update()}>{t("确认清除")}</button>
      </footer>
    </dialog>
  </div>;
}
