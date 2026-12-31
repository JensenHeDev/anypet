import { useI18n } from '../i18n';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { traits } from '../shared/companion';
import type { PackPreview, PackSelection } from '../shared/types';
import './companion.css';

interface Props {
  preview: PackPreview;
  close: () => void;
  notify: (text: string, error?: boolean) => void;
}

const frames = [['idle', '待机'], ['walk', '走路'], ['sleep', '睡觉'], ['happy', '开心']] as const;
const levels = { calm: '安静', normal: '普通', hyper: '活泼' };

export default function PackDialog({ preview: pet, close, notify }: Props) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState<PackSelection>({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function cancel() {
    if (submitting.current) return;
    void window.anypet.cancelPetPack(pet.id).catch(() => {});
    close();
  }
  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const result = await window.anypet.importPetPack(pet.id, options);
      if (result.ok) notify(t(options.active ? '已将「{0}」加入衣柜并投放到桌面' : '已将「{0}」加入衣柜', pet.name));
      else notify(result.error ? t(result.error) : t('导入失败，请重新选择分享包。'), true);
    } catch {
      notify(t('未收到导入结果，请先检查衣柜。'), true);
    }
    close();
  }
  const choices = [
    ['behavior', t('性格与活力'), t(traits[pet.personality][0]) + ' · ' + t(levels[pet.liveliness])],
    ['original', t('原始照片'), pet.hasOriginal ? t('含原照') : null],
    ['lines', t('自定义台词'), pet.lineCount ? pet.lineCount + t(' 条') : null],
    ['progress', t('成长记录'), pet.points !== undefined ? t('亲密度 ') + pet.points + ' / 100' : null],
  ] as const;
  const extra = choices.some(([key]) => options[key]);
  return (
    <dialog ref={dialog} className="companion pack-preview" aria-labelledby="pack-title"
      onCancel={e => { e.preventDefault(); cancel(); }}>
      <header>
        <img src={pet.thumbnail} alt={t("主图")} />
        <div>
          <small>{t("分享包预览 · v1")}</small>
          <h2 id="pack-title">{pet.name}</h2>
        </div>
        <button aria-label={t("关闭预览")} onClick={cancel} disabled={busy}><X size={18} /></button>
      </header>
      <section>
        <div className="pack-frames">
          {frames.map(([key, label]) => <figure key={key}>
            {pet.poses[key] ? <img src={pet.poses[key]} alt={t(label + '姿态')} /> : <small>{t("未包含")}</small>}
            <figcaption>{t(label)}</figcaption>
          </figure>)}
        </div>
        <p>{t("作为新宠加入衣柜，保留名字、主图、已有姿态和外观设置。同名宠物也会保留。")}</p>
        <div className="pack-heading">
          <h3>{t("可选内容")}</h3>
          <button disabled={busy || !extra} onClick={() => setOptions({ active: !!options.active })}>{t("只导入外观")}</button>
        </div>
        {choices.map(([key, label, detail]) => (
          <label key={key} className="share-option">
            <input type="checkbox" name={key} disabled={busy || !detail} checked={!!options[key]}
              onChange={e => setOptions({ ...options, [key]: e.target.checked })} />
            {label}<small>{detail ?? t('未包含')}</small>
          </label>
        ))}
        <small>{t("本机记忆、伙伴关系和邀请状态不会导入。")}</small>
      </section>
      <footer>
        <label><input type="checkbox" name="active" disabled={busy} checked={!!options.active}
          onChange={e => setOptions({ ...options, active: e.target.checked })} />{t("立即投放到桌面")}</label>
        <button disabled={busy} onClick={cancel}>{t("取消")}</button>
        <button disabled={busy} className="primary" onClick={submit}>
          {busy ? t('正在导入…') : options.active ? t('导入并投放') : t('导入衣柜')}
        </button>
      </footer>
    </dialog>
  );
}
