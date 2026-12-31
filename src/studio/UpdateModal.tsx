import { useI18n } from '../i18n';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  HelpCircle,
  RefreshCw,
  Rocket,
  Sparkles,
  X,
} from 'lucide-react';
import { GITHUB_RELEASES_URL, GITHUB_REPO_URL } from '../shared/changelog';
import type { UpdateStatePayload } from '../shared/types';
import { compareSemver, getRecentReleases, getReleasesSince, getReleaseTagUrl } from '../shared/changelog';
import './update.css';

interface UpdateModalProps {
  prompt: boolean;
  updateState: UpdateStatePayload;
  autoDownloadUpdate: boolean;
  lastSeenVersion?: string;
  onToggleAutoDownload: (enabled: boolean) => void;
  onClose: () => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatEta(t: ReturnType<typeof useI18n>['t'], total?: number, transferred?: number, speed?: number): string {
  if (!total || !transferred || !speed || speed <= 0 || transferred >= total) return '';
  const sec = Math.max(1, Math.round((total - transferred) / speed));
  if (sec < 60) return t('剩余约 {0} 秒', sec);
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return t('剩余约 {0} 分 {1} 秒', min, rem);
}

export default function UpdateModal({
  prompt,
  updateState,
  autoDownloadUpdate,
  lastSeenVersion,
  onToggleAutoDownload,
  onClose,
}: UpdateModalProps) {
  const { t } = useI18n();
  const [useMirror, setUseMirror] = useState(Boolean(updateState.useMirror));
  const [silentInstall, setSilentInstall] = useState(true);
  const [devNotice, setDevNotice] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    if (updateState.stage === 'idle') {
      void window.anypet.checkForUpdates();
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (updateState.stage !== 'installing') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, updateState.stage]);

  const handleInstall = async () => {
    setDevNotice(null);
    const res = await window.anypet.installUpdate({ silent: silentInstall });
    if (res.devRevealed) {
      setDevNotice(t('当前为开发运行模式，已为你打开下载好的安装包所在目录（打包安装版将直接覆盖升级并自动重启）。'));
    }
  };

  const verifying = updateState.stage === 'verifying';
  const pending = updateState.stage === 'verification-pending';
  const busy = verifying || updateState.stage === 'checking' ||
    updateState.stage === 'downloading' || updateState.stage === 'installing';
  const dismissDisabled = updateState.stage === 'installing';
  const leftDisabled = prompt ? dismissDisabled : busy;
  const percent = Math.max(0, Math.min(100, updateState.percent ?? 0));
  const etaText = formatEta(t,
    updateState.totalBytes,
    updateState.transferredBytes,
    updateState.bytesPerSecond
  );

  return (
    <dialog
      ref={dialog}
      className="update-modal"
      aria-label={prompt ? t('新版本提醒') : t('关于与更新')}
      onCancel={(e) => {
        e.preventDefault();
        if (!dismissDisabled) onClose();
      }}
      onClick={() => {
        if (!dismissDisabled) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 16,
          background: '#151924',
          border: '1px solid rgba(255,255,255,0.14)',
          boxShadow: '0 24px 60px rgba(0,0,0,0.6)',
          color: '#e2e8f0',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '15px 18px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Download size={17} color="#ff844b" aria-hidden="true" />
            <span style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>
              {prompt ? t('万物桌宠更新') : t('关于与检查更新')}
            </span>
          </div>
          <button
            type="button"
            aria-label={t("关闭更新窗口")}
            disabled={dismissDisabled}
            onClick={onClose}
            style={{
              border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(255,255,255,0.05)',
              color: '#cbd5e1',
              borderRadius: 8,
              padding: 5,
              cursor: updateState.stage === 'installing' ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
            }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: '16px 18px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 13,
          }}
        >
          {/* App Identity & Quick Links Card */}
          {!prompt && <div
            style={{
              padding: '13px 14px',
              borderRadius: 12,
              background: 'rgba(255,255,255,0.035)',
              border: '1px solid rgba(255,255,255,0.09)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                <div
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 11,
                    background: 'linear-gradient(135deg, #ff844b, #ff5e62)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 20,
                    boxShadow: '0 6px 14px rgba(255, 108, 75, 0.32)',
                    flexShrink: 0,
                  }}
                >
                  🐾
                </div>
                <div>
                  <div style={{ fontSize: 14.5, fontWeight: 800, color: '#f8fafc' }}>
                    {t("万物桌宠 AnyPet")}
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2, userSelect: 'text', cursor: 'text' }}>
                    {t("版本 v")}{updateState.currentVersion}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void window.anypet.checkForUpdates()}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '7px 13px',
                  borderRadius: 9,
                  border: '1px solid rgba(255,255,255,0.14)',
                  background: 'rgba(255,255,255,0.05)',
                  color: '#e2e8f0',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: busy ? 'not-allowed' : 'pointer',
                  opacity: busy ? 0.55 : 1,
                }}
              >
                <RefreshCw size={13} />
                {t("检查更新")}
              </button>
            </div>

            {/* Auto-download updates toggle row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                paddingTop: 10,
                borderTop: '1px solid rgba(255,255,255,0.07)',
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12.5, color: '#e2e8f0', fontWeight: 500 }}>
                  {t("自动下载更新")}
                </span>
                <span
                  title={t("开启后会在后台下载新版本，下载完成后通知你。点击「立即安装并重启」才会开始安装")}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    color: '#94a3b8',
                    cursor: 'help',
                  }}
                >
                  <HelpCircle size={13} />
                </span>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={autoDownloadUpdate}
                aria-label={t("自动下载更新")}
                onClick={() => onToggleAutoDownload(!autoDownloadUpdate)}
                style={{
                  position: 'relative',
                  width: 38,
                  height: 21,
                  borderRadius: 99,
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  background: autoDownloadUpdate
                    ? 'linear-gradient(135deg, #ff844b, #ff5e62)'
                    : 'rgba(255,255,255,0.18)',
                  transition: 'background 0.18s ease',
                  flexShrink: 0,
                }}
              >
                <span
                  style={{
                    position: 'absolute',
                    top: 2.5,
                    left: autoDownloadUpdate ? 19.5 : 2.5,
                    width: 16,
                    height: 16,
                    borderRadius: '50%',
                    background: '#fff',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.35)',
                    transition: 'left 0.18s ease',
                  }}
                />
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                paddingTop: 10,
                borderTop: '1px solid rgba(255,255,255,0.07)',
              }}
            >
              <button
                type="button"
                onClick={() => void window.anypet.openExternalUrl(GITHUB_REPO_URL)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '6px 11px',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.12)',
                  background: 'rgba(255,255,255,0.04)',
                  color: '#cbd5e1',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                <Globe size={13} />
                {t("项目主页")}
              </button>
              <button
                type="button"
                onClick={() => void window.anypet.openExternalUrl(GITHUB_RELEASES_URL)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '6px 11px',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.12)',
                  background: 'rgba(255,255,255,0.04)',
                  color: '#cbd5e1',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                <ExternalLink size={13} />
                {t("GitHub 发布页")}
              </button>
            </div>
          </div>}
          {!prompt && <ReleaseHistory current={updateState.currentVersion} previous={lastSeenVersion} />}
          {updateState.stage === 'checking' && (
            <div
              style={{
                padding: '24px 12px',
                textAlign: 'center',
                color: '#cbd5e1',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <RefreshCw size={24} color="#ff844b" />
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                {t("正在连接 GitHub 检查最新版本...")}
              </div>
              <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                {t("仓库：github.com/JensenHeDev/anypet")}
              </div>
            </div>
          )}

          {updateState.stage === 'up-to-date' && (
            <div
              style={{
                padding: '20px 14px',
                borderRadius: 12,
                background: 'rgba(34, 197, 94, 0.09)',
                border: '1px solid rgba(34, 197, 94, 0.28)',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <CheckCircle2 size={24} color="#86efac" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#dcfce7' }}>
                  {t('当前已是最新版本（v{0}）', updateState.currentVersion)}
                </div>
                {updateState.releaseNotes && (
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4, maxHeight: 150, overflowY: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {updateState.releaseNotes}
                  </div>
                )}
              </div>
            </div>
          )}

          {(updateState.stage === 'available' || verifying || pending ||
            (updateState.stage === 'error' && updateState.assetName) ||
            updateState.stage === 'downloading' ||
            updateState.stage === 'downloaded' ||
            updateState.stage === 'installing') && (
            <>
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'rgba(255, 132, 75, 0.1)',
                  border: '1px solid rgba(255, 132, 75, 0.3)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <div>
                  <div style={{ fontSize: 14.5, fontWeight: 800, color: '#ffd3bd' }}>
                    {updateState.stage === 'downloaded' ? t('新版本已就绪') : t('发现新版本')} v{updateState.latestVersion}
                  </div>
                  <div style={{ fontSize: 11.5, color: '#cbd5e1', marginTop: 3 }}>
                    v{updateState.currentVersion} → v{updateState.latestVersion}
                    {updateState.totalBytes ? t(" · 安装包约 {0}", formatBytes(updateState.totalBytes)) : ''}
                  </div>
                </div>
                {updateState.releaseUrl && (
                  <button
                    type="button"
                    onClick={() => void window.anypet.openExternalUrl(updateState.releaseUrl!)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '5px 9px',
                      borderRadius: 8,
                      border: '1px solid rgba(255,255,255,0.15)',
                      background: 'rgba(0,0,0,0.22)',
                      color: '#cbd5e1',
                      fontSize: 11.5,
                      cursor: 'pointer',
                    }}
                  >
                    <ExternalLink size={12} />
                    {t("GitHub 官方发布页")}
                  </button>
                )}
              </div>

              {updateState.releaseNotes && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(0,0,0,0.25)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    maxHeight: 150,
                    overflowY: 'auto',
                    fontSize: 12,
                    lineHeight: 1.6,
                    color: '#cbd5e1',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    userSelect: 'text',
                    cursor: 'text',
                  }}
                >
                  {updateState.releaseNotes}
                </div>
              )}
            </>
          )}

          {/* Download Progress Bar */}
          {(verifying || updateState.stage === 'downloading' || updateState.stage === 'downloaded') && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.1)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                <span role="status" style={{ fontWeight: 700, color: '#f8fafc' }}>
                  {verifying ? t('正在校验安装包 SHA-256…')
                    : updateState.stage === 'downloaded'
                    ? t('安装包 SHA-256 校验通过')
                    : t("正在下载 {0}...", updateState.assetName || t('安装包'))}
                </span>
                <span style={{ fontWeight: 700, color: '#ffb18c' }}>
                  {percent.toFixed(1)}%
                </span>
              </div>

              <div
                style={{
                  width: '100%',
                  height: 10,
                  borderRadius: 99,
                  background: 'rgba(255,255,255,0.1)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.max(2, percent)}%`,
                    height: '100%',
                    borderRadius: 99,
                    background:
                      updateState.stage === 'downloaded'
                        ? 'linear-gradient(90deg, #22c55e, #4ade80)'
                        : 'linear-gradient(90deg, #ff844b, #fbbf24)',
                    transition: 'width 0.16s ease',
                  }}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 6,
                  fontSize: 11.5,
                  color: '#94a3b8',
                }}
              >
                <span>
                  {verifying ? t('正在与 GitHub 官方清单比对') :
                    formatBytes(updateState.transferredBytes) + ' / ' + formatBytes(updateState.totalBytes)}
                </span>
                <span>
                  {verifying ? '' : updateState.stage === 'downloading' && updateState.bytesPerSecond
                    ? `${formatBytes(updateState.bytesPerSecond)}/s${etaText ? ` · ${etaText}` : ''}`
                    : updateState.stage === 'downloaded'
                    ? t('安装前会再次校验')
                    : t('正在连接下载节点...')}
                </span>
              </div>
            </div>
          )}

          {updateState.stage === 'installing' && (
            <div
              style={{
                padding: '14px',
                borderRadius: 11,
                background: 'rgba(34, 197, 94, 0.1)',
                border: '1px solid rgba(34, 197, 94, 0.3)',
                color: '#86efac',
                fontSize: 13,
                fontWeight: 600,
                textAlign: 'center',
              }}
            >
              {t("正在启动更新程序并重启万物桌宠，请稍候...")}
            </div>
          )}

          {updateState.error && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(248, 113, 113, 0.35)',
                color: '#fca5a5',
                fontSize: 12,
                lineHeight: 1.5,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
              }}
            >
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span role="alert" style={{ userSelect: 'text', cursor: 'text' }}>{t(updateState.error)}</span>
            </div>
          )}

          {devNotice && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'rgba(56, 189, 248, 0.12)',
                border: '1px solid rgba(56, 189, 248, 0.32)',
                color: '#7dd3fc',
                fontSize: 12,
                lineHeight: 1.5,
              }}
            >
              {devNotice}
            </div>
          )}

          {/* Options row */}
          {(updateState.stage === 'available' || updateState.stage === 'error') && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 12,
                color: '#cbd5e1',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={useMirror}
                onChange={(e) => setUseMirror(e.target.checked)}
                style={{ accentColor: '#ff844b' }}
              />
              {t("使用国内加速镜像下载（直连 GitHub 较慢时建议勾选）")}
            </label>
          )}

          {updateState.stage === 'downloaded' && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 12,
                color: '#cbd5e1',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={silentInstall}
                onChange={(e) => setSilentInstall(e.target.checked)}
                style={{ accentColor: '#ff844b' }}
              />
              {t("静默覆盖安装并自动重启（保留衣柜、原照、成长记录和 API 配置）")}
            </label>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            disabled={leftDisabled}
            onClick={prompt ? onClose : () => void window.anypet.checkForUpdates()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '7px 12px',
              borderRadius: 9,
              border: '1px solid rgba(255,255,255,0.14)',
              background: 'rgba(255,255,255,0.05)',
              color: '#cbd5e1',
              fontSize: 12,
              cursor: leftDisabled ? 'not-allowed' : 'pointer',
              opacity: leftDisabled ? 0.5 : 1,
            }}
          >
            {prompt ? (updateState.stage === 'downloading' ? t('后台下载') : t('稍后再说')) :
              <><RefreshCw size={13} />{t("重新检查")}</>}
          </button>

          <div style={{ display: 'flex', gap: 8 }}>
            {updateState.stage === 'downloading' && (
              <button
                type="button"
                onClick={() => void window.anypet.cancelUpdateDownload()}
                style={{
                  padding: '8px 14px',
                  borderRadius: 9,
                  border: '1px solid rgba(248, 113, 113, 0.35)',
                  background: 'rgba(239, 68, 68, 0.14)',
                  color: '#fca5a5',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t("取消下载")}
              </button>
            )}

            {updateState.stage === 'available' && updateState.assetName && (
              <button
                type="button"
                onClick={() => void window.anypet.downloadUpdate({ useMirror })}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '8px 16px',
                  borderRadius: 9,
                  border: 'none',
                  background: '#ff915c',
                  color: '#171922',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <Download size={14} />
                {t("立即下载更新")}
              </button>
            )}

            {(pending || updateState.stage === 'error') && updateState.latestVersion && updateState.assetName && (
              <button
                type="button"
                onClick={() => void window.anypet.downloadUpdate({ useMirror })}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '8px 14px',
                  borderRadius: 9,
                  border: 'none',
                  background: '#ff915c',
                  color: '#171922',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {pending ? <RefreshCw size={14} /> : <Download size={14} />}
                {pending ? t('重试校验') : t('重试下载')}
              </button>
            )}

            {updateState.stage === 'downloaded' && (
              <button
                type="button"
                onClick={() => void handleInstall()}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '8px 18px',
                  borderRadius: 9,
                  border: 'none',
                  background: '#4ade80',
                  color: '#171922',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                  boxShadow: '0 8px 20px rgba(34, 197, 94, 0.3)',
                }}
              >
                <Rocket size={14} />
                {t("立即安装并重启")}
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}

function ReleaseHistory({ current, previous }: { current: string; previous?: string }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [since] = useState(previous);
  const unread = since && compareSemver(current, since) > 0 ? getReleasesSince(since, current) : [];
  const releases = getRecentReleases(Math.max(6, unread.length));
  return (
    <section className="release-history">
      <button type="button" aria-expanded={expanded} aria-controls="release-list" onClick={() => {
        if (!expanded && (!previous || compareSemver(current, previous) > 0)) {
          void window.anypet.updateSettings({ lastSeenVersion: current }).catch(() => {});
        }
        setExpanded(!expanded);
      }}>
        <Sparkles size={14} aria-hidden /> {t("更新日志")}
        {unread.length > 0 && <span>{t("自 v")}{since} {t("以来 ·")} {unread.length} {t("个版本")}</span>}
        <span>{expanded ? t('收起') : t('展开')}</span>
      </button>
      <div id="release-list" hidden={!expanded}>
        {expanded && releases.map(release => <article key={release.version}>
          <header>
            <strong>v{release.version}</strong>
            <time>{release.date}</time>
            <button type="button" aria-label={t('打开 v') + release.version + t(' 发布页')}
              onClick={() => void window.anypet.openExternalUrl(getReleaseTagUrl(release.version))}>
              {t("详情")} <ExternalLink size={12} aria-hidden />
            </button>
          </header>
          <ul>{release.items.map((item, index) =>
            <li key={index}><span>{({ feat: t('新增'), improve: t('改进'), fix: t('修复') })[item.type]}</span>{t(item.text)}</li>)}</ul>
        </article>)}
      </div>
    </section>
  );
}
