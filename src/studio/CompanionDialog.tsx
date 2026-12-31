import { useI18n } from '../i18n';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Check, Heart, PawPrint, Share2, X } from 'lucide-react';
import type { WardrobePet } from '../shared/types';
import {
  activities, cleanLines, levelOf, levels, moods, moodOf, normalizeProgress, personality, traits,
  type Activity, type Personality, type ShareOptions,
} from '../shared/companion';
import MemoryPanel from './MemoryPanel';
import './companion.css';

interface Props {
  pet: WardrobePet;
  share: boolean;
  close: () => void;
  notify: (text: string) => void;
}

export default function CompanionDialog({ pet, share, close, notify }: Props) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [trait, setTrait] = useState(personality(pet));
  const [raw, setRaw] = useState((pet.customLines ?? []).join('\n'));
  const [options, setOptions] = useState<ShareOptions>({});
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(false);
  const pending = busy || updating;
  const [error, setError] = useState('');
  const [time, setTime] = useState(Date.now);
  const p = pet.progress ?? normalizeProgress();
  const lv = levelOf(p.points);
  const lines = raw.split('\n').map(s => s.trim()).filter(Boolean);
  const invalid = lines.length > 10 || lines.some(s => s.length > 60);
  const days = Math.max(1, Math.floor((time - pet.createdAt) / 86400000) + 1);

  // Close while the element is still attached so Chromium restores focus
  // to the wardrobe button that opened the profile.
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const timer = window.setInterval(() => setTime(Date.now()), 1000);
    return () => { clearInterval(timer); el.close(); };
  }, []);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (share) {
        const res = await window.anypet.exportPetPack(pet.id, options);
        if (res.canceled) return;
        if (!res.ok) throw new Error(res.error || t('导出失败，请重试。'));
        notify(t('已导出「{0}」的分享包', pet.name));
      } else {
        await window.anypet.patchPet(pet.id, { personality: trait, customLines: cleanLines(lines) });
        notify(t('已保存「{0}」的性格与台词', pet.name));
      }
      close();
    } catch (err) {
      setError(err instanceof Error ? t(err.message) : t('保存失败，请重试。'));
    } finally {
      setBusy(false);
    }
  };
  const fields = [
    ['original', t('原始照片'), pet.hasOriginal],
    ['lines', t('自定义台词'), !!pet.customLines?.length],
    ['progress', t('成长记录（亲密度、累计互动与心情）'), !!pet.progress],
  ] as const;

  return (
    <dialog className="companion" ref={dialog} aria-labelledby="companion-title"
      onCancel={ev => { ev.preventDefault(); if (!pending) close(); }}>
      <header>
        {pet.thumbnail && <img src={pet.thumbnail} alt="" />}
        <div>
          <small>{share ? t('导出宠物分享包') : t('宠物档案 · 陪伴第 ') + days + t(' 天')}</small>
          <h2 id="companion-title">{pet.name}</h2>
        </div>
        {!share && <span className="mood"><PawPrint size={14} />{t(moods[moodOf(p, time)])}</span>}
        <button aria-label={t("关闭")} disabled={pending} onClick={close}><X size={18} /></button>
      </header>
      <section>
        {share ? <>
          <h3>{t("选择要分享的内容")}</h3>
          <p>{t("分享包包含桌宠形象、已有姿态、外观与性格。以下内容默认只留在本机。")}</p>
          {fields.map(([key, label, available]) => (
            <label key={key} className="share-option">
              <input type="checkbox" disabled={!available} checked={!!options[key]}
                onChange={e => setOptions({ ...options, [key]: e.target.checked })} />
              {label}{!available && <small>{t("暂无")}</small>}
            </label>
          ))}
          <p>{t("勾选成长记录也不会导出七天互动、里程碑、记忆开关或伙伴关系。")}
            {options.progress && t('成长记录含上次互动日期和各项最近计分时间。')}</p>
          <p>{t("分享前请检查桌宠形象和姿态图本身是否包含私人信息。")}
            {options.original && t('对方也将能查看你上传的原始照片，请确认照片适合分享。')}</p>
        </> : <>
          <div className="bond">
            <h3><Heart size={15} fill="currentColor" /> Lv.{lv}　{t(levels[lv - 1].name)}</h3>
            <span>{t("亲密度")} {p.points} / 100</span>
          </div>
          <progress aria-label={t("亲密度")} value={p.points} max={100} />
          <small>{lv === 5 ? t('已解锁抱抱爱心雨') : t('达到 {0} 点解锁「{1}」', levels[lv].at, t(levels[lv].perk))}
           　{t("·　每天首次互动额外 +3，同一动作每 30 秒 +1")}</small>
          <div className="counts">{(Object.keys(activities) as Activity[]).map(key =>
            <div key={key}><strong>{p.counts[key]}</strong><small>{t(activities[key])}</small></div>
          )}</div>
          <MemoryPanel pet={pet} now={time} busy={pending} setUpdating={setUpdating} />
          <h3>{t("性格")}</h3>
          <div className="traits">{(Object.keys(traits) as Personality[]).map(key =>
            <button key={key} aria-pressed={trait === key} onClick={() => setTrait(key)}>
              <strong>{t(traits[key][0])}{trait === key && <Check size={15} />}</strong>
              <small>{t(traits[key][1])}</small>
            </button>
          )}</div>
          <label htmlFor="custom-lines">{t("专属台词")}</label>
          <textarea id="custom-lines" value={raw} rows={2} aria-invalid={invalid}
            onChange={e => setRaw(e.target.value)} placeholder={t("每行一句，例如「铲屎官，开饭啦！」")} />
          <small className={invalid ? 'error' : ''}>{t("戳戳、抚摸或主动问候时穿插使用。最多 10 句，每句 60 字。")}</small>
        </>}
        {error && <p role="alert" className="error">{error}</p>}
      </section>
      <footer>
        <button disabled={pending} onClick={close}>{t("取消")}</button>
        <button className="primary" disabled={pending || (!share && invalid)} onClick={() => void submit()}>
          {share ? <Share2 size={15} /> : <Check size={16} />}
          {busy ? t('处理中…') : share ? t('选择保存位置') : t('保存档案')}
        </button>
      </footer>
    </dialog>
  );
}
