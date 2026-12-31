import { useI18n } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { ArchiveRestore, FolderOpen, History, RotateCcw, Trash2 } from 'lucide-react';
import type { RecoveryAction, RecoveryInfo, SnapshotInfo } from '../shared/types';
import './companion.css';

type Confirmation = { action: 'restore' | 'growth' | 'memory' | 'reset-memory' | 'clear'; point?: SnapshotInfo };

export default function RecoveryDialog({ close }: { close?: () => void }) {
  const { t, language } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [info, setInfo] = useState<RecoveryInfo>();
  const [busy, setBusy] = useState(true);
  const [confirm, setConfirm] = useState<Confirmation>();
  const [notice, setNotice] = useState('');
  const blocked = !close || info?.blocked;
  const date = (point: SnapshotInfo) => new Date(point.savedAt).toLocaleString(language, { hour12: false });

  useEffect(() => {
    const el = dialog.current!;
    let mounted = true;
    el.showModal();
    window.anypet.recovery('inspect').then(data => {
      if (mounted) setInfo(data);
    }).catch(() => {
      if (mounted) setNotice(t('无法读取快照。请检查存档目录的访问权限后重试。'));
    }).finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; el.close(); };
  }, []);

  useEffect(() => { if (confirm) cancel.current?.focus(); }, [confirm]);

  async function run(action: RecoveryAction, point?: SnapshotInfo) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      const data = await window.anypet.recovery(action, point?.id);
      if (action === 'close') { close?.(); return; }
      setInfo(data);
      if (action === 'clear' && !data.error) setNotice(t('已清理本机快照和未使用的备份素材。'));
      // On success the main process opens a freshly loaded studio.
      if (['retry', 'restore', 'growth', 'memory', 'reset-memory'].includes(action) && !data.error) return;
    } catch {
      setNotice(t('操作未完成，请检查磁盘空间和访问权限后重试。'));
    }
    setConfirm(undefined);
    setBusy(false);
  }

  return (
    <dialog className="companion recovery" ref={dialog} aria-labelledby="recovery-title"
      onCancel={e => { e.preventDefault(); if (!busy && !blocked && !confirm) void run('close'); else setConfirm(undefined); }}>
      <header>
        <ArchiveRestore size={24} aria-hidden />
        <div>
          <small>{t("自动保存已暂停")}</small>
          <h2 id="recovery-title">{blocked ? t('打开存档遇到问题') : t('本机快照与恢复')}</h2>
        </div>
      </header>
      <section aria-busy={busy}>
        {info?.error && <p role="alert" className="error">{t(info.error)}</p>}
        {info?.progressUnavailable && <p role="alert" className="error">
          {t("成长记录无法读取，已暂停记录互动。可单独恢复成长，衣柜和设置保持不变。")}
        </p>}
        {info?.memoryUnavailable && <p role="alert" className="error">
          {t("互动记忆缺失或损坏，已暂停记忆写入和主宠删除。单独处理记忆时，伙伴关系会一起恢复或重建，衣柜和成长保持不变。")}
        </p>}
        {confirm ? <>
          <h3>{confirm.action === 'clear' ? t('清理所有本机快照？')
            : confirm.action === 'growth' ? t('只恢复成长记录？')
            : confirm.action === 'reset-memory' ? t('为全部宠物重建空记忆？')
            : confirm.action === 'memory' ? t('只恢复互动记忆？') : t('恢复这份衣柜、成长和记忆？')}</h3>
          {confirm.point && <p>{date(confirm.point)} · {confirm.point.petCount} {t("只宠物")}</p>}
          <p>{confirm.action === 'clear'
            ? t('将永久删除所有恢复点、隔离的损坏原文件和不再使用的备份图片。当前存档和仍在使用的图片会保留。')
            : confirm.action === 'growth'
            ? t('只写入快照中与当前宠物匹配的成长记录。损坏的成长文件会隔离保留。工坊将重新加载，未保存的编辑会丢失。')
            : confirm.action === 'reset-memory'
            ? t('没有含记忆的可用快照。将隔离保留损坏的原文件，所有宠物从空记忆开始，记录和邀玩关闭。工坊将重新加载，未保存的编辑会丢失。')
            : confirm.action === 'memory'
            ? t('恢复匹配宠物的近期互动、回忆和开关。未匹配的宠物将从空记忆开始，两个开关关闭。损坏的原文件会隔离保留。工坊将重新加载，未保存的编辑会丢失。')
            : t('将替换衣柜、常规设置、成长和互动记忆（含开关和伙伴关系）。没有伙伴记录的快照会重置双宠接球局数。旧版快照没有记忆，恢复后两个开关关闭。工坊将重新加载，未保存的编辑会丢失。恢复前会保存当前可用存档，损坏的原文件会隔离保留。')}</p>
        </> : <>
          <p>{t("仅在本机保留最近两份有效快照，含宠物、姿态、原照、台词、常规设置、成长和互动记忆，不含 API 密钥。图片涉及个人隐私，隔离的损坏原文件可能保留旧配置，请勿分享存档目录。")}</p>
          {info?.snapshots.map((point, i) =>
            <div className="recovery-point" key={point.id}>
              <div>
                <h3><History size={15} aria-hidden />{date(point)}</h3>
                <small>{point.petCount} {t("只宠物 ·")} {point.growthCount} {t("份匹配的成长记录")}</small>
                {info.memoryUnavailable && <small>{point.memoryCount === undefined
                  ? t('旧版快照，不含记忆') : point.memoryCount + t(' 份匹配的互动记忆')}</small>}
              </div>
              {info.progressUnavailable && point.growthCount > 0 &&
                <button disabled={busy} onClick={() => setConfirm({ action: 'growth', point })}>{t("只恢复成长")}</button>}
              {info.memoryUnavailable && point.memoryCount !== undefined &&
                <button disabled={busy} onClick={() => setConfirm({ action: 'memory', point })}>{t("只恢复记忆")}</button>}
              <button disabled={busy || !point.canRestore} onClick={() => setConfirm({ action: 'restore', point })}>
                {i === 0 ? t('恢复上一份') : t('恢复此份')}
              </button>
            </div>)}
          {!busy && !info?.snapshots.length && <p>{t("暂无可用快照。可打开存档目录检查文件，修复后重试。")}</p>}
          {info?.snapshots.some(p => !p.canRestore) && <p>{t("素材不完整或当前存档无法安全替换，已停用对应的整份恢复。")}</p>}
          <div className="recovery-tools">
            <button disabled={busy} onClick={() => void run('open')}><FolderOpen size={16} />{t("打开存档目录")}</button>
            {info?.memoryUnavailable && !info.snapshots.some(p => p.memoryCount !== undefined) &&
              <button disabled={busy} onClick={() => setConfirm({ action: 'reset-memory' })}>{t("重建空记忆")}</button>}
            {info?.canClear && <button className="error" disabled={busy} onClick={() => setConfirm({ action: 'clear' })}>
              <Trash2 size={15} />{t("清理快照")}
            </button>}
          </div>
          <small>{t("重试会重新读取文件并打开工坊，未保存的编辑会丢失。")}</small>
        </>}
        <div role="status">{busy ? t('正在核对存档…') : notice}</div>
      </section>
      <footer>
        {confirm ? <>
          <button ref={cancel} disabled={busy} onClick={() => setConfirm(undefined)}>{t("取消")}</button>
          <button className="primary" disabled={busy} onClick={() => void run(confirm.action, confirm.point)}>
            {confirm.action === 'clear' ? t('确认清理') : confirm.action === 'reset-memory' ? t('确认重建') : t('确认恢复')}
          </button>
        </> : <>
          <button disabled={busy} onClick={() => void run('close')}>{blocked ? t('退出') : t('返回衣柜')}</button>
          <button className="primary" disabled={busy} onClick={() => void run('retry')}><RotateCcw size={15} />{t("重试")}</button>
        </>}
      </footer>
    </dialog>
  );
}
