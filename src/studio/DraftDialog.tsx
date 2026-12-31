import { useI18n } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, Trash2 } from 'lucide-react';
import type { DraftSummary } from '../shared/drafts';
import './companion.css';

export function draftSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  return bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1024 / 1024).toFixed(2) + ' MiB';
}

interface Props {
  hasImage: boolean;
  current?: DraftSummary;
  close: () => void;
  removed: (item: DraftSummary) => void;
  resume: (item: DraftSummary) => Promise<string | undefined>;
}

export default function DraftDialog({ hasImage, current, close, removed, resume }: Props) {
  const { t, language } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [items, setItems] = useState<DraftSummary[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState<{ item: DraftSummary; deleting: boolean }>();
  const total = items.reduce((sum, item) => sum + item.bytes, 0);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    let mounted = true;
    window.anypet.listDrafts().then(result => {
      if (!mounted) return;
      if (result.ok) setItems(result.value);
      else setError(t(result.error));
    }).catch(() => setError(t('无法读取本地草稿，请重新打开草稿箱。')))
      .finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; el.close(); };
  }, []);
  useEffect(() => { if (confirm) cancel.current?.focus(); }, [confirm]);

  async function run(item: DraftSummary, deleting: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (deleting) {
        const result = await window.anypet.deleteDraft(item);
        if (!result.ok) { setError(t(result.error)); return; }
        removed(item);
        setItems(list => list.filter(d => d.id !== item.id));
        setNotice(t('已删除草稿，释放 ') + draftSize(item.bytes) + t('。'));
      } else {
        const message = await resume(item);
        if (message) setError(message);
        else close();
      }
    } catch {
      setError(t('操作未完成，请检查草稿图片和目录权限。当前编辑已保留。'));
    } finally {
      setBusy(false);
      setConfirm(undefined);
    }
  }

  function choose(item: DraftSummary, deleting: boolean) {
    setError('');
    setNotice('');
    if (deleting || hasImage) setConfirm({ item, deleting });
    else void run(item, false);
  }

  return (
    <dialog className="companion recovery drafts" ref={dialog} aria-labelledby="draft-title"
      onCancel={e => { e.preventDefault(); if (!busy) confirm ? setConfirm(undefined) : close(); }}>
      <header>
        <FolderOpen size={24} aria-hidden />
        <div>
          <small>{items.length} {t("份 · 共占用")} {draftSize(total)}</small>
          <h2 id="draft-title">{t("本地草稿箱")}</h2>
        </div>
      </header>
      <section aria-busy={busy}>
        {confirm ? <>
          <h3>{t(confirm.deleting ? '删除「{0}」？' : '打开「{0}」？', confirm.item.name || t('未命名草稿'))}</h3>
          <p>{confirm.deleting
            ? t('将永久删除这份草稿和其中的图片。当前画布、衣柜和其他草稿会保留。')
            : t('这会替换当前画布，尚未保存的编辑会丢失。衣柜中的宠物保持不变。')}</p>
        </> : <>
          <p>{t("草稿在本机单独保存，可能含有私人原照。投放、删除宠物或恢复衣柜快照后，草稿仍会保留。")}</p>
          {items.map(item => (
            <div key={item.id} className="recovery-point">
              <div>
                <h3>{item.name || t('未命名草稿')}{current?.id === item.id && t(' · 当前')}</h3>
                <small>{new Date(item.savedAt).toLocaleString(language, { hour12: false })} · {draftSize(item.bytes)}</small>
                <small>{item.issue === 'newer' ? t('请使用更新版本打开') : item.issue ? t('无法读取')
                  : item.editing ? t('来自衣柜') : t('新宠物')}</small>
              </div>
              <button disabled={busy || !!item.issue} onClick={() => choose(item, false)}
                aria-label={t('继续编辑「') + (item.name || t('未命名草稿')) + t('」')}>{t("继续编辑")}</button>
              <button className="error" disabled={busy || item.issue === 'newer'} onClick={() => choose(item, true)}
                aria-label={t('删除「') + (item.name || t('未命名草稿')) + t('」')}>
                <Trash2 size={15} aria-hidden />{t("删除")}
              </button>
            </div>
          ))}
          {!items.length && !busy && !error && <h3>{t("还没有草稿。上传图片后，点「保存草稿」就能下次接着做。")}</h3>}
        </>}
        {error && <p role="alert" className="error">{error}</p>}
        <div role="status">{busy ? t('处理中…') : notice}</div>
      </section>
      <footer>
        {confirm ? <>
          <button ref={cancel} disabled={busy} onClick={() => setConfirm(undefined)}>{t("取消")}</button>
          <button className={confirm.deleting ? 'error' : 'primary'} disabled={busy}
            onClick={() => void run(confirm.item, confirm.deleting)}>
            {confirm.deleting ? t('确认删除') : t('替换当前画布')}
          </button>
        </> : <button disabled={busy} onClick={close}>{t("返回工坊")}</button>}
      </footer>
    </dialog>
  );
}
