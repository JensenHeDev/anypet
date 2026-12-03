import React, { useEffect } from 'react';
import { ExternalLink, Sparkles, X } from 'lucide-react';
import {
  GITHUB_RELEASES_URL,
  getRecentReleases,
  getReleaseTagUrl,
  getReleasesSince,
  normalizeSemver,
  type ChangelogTag,
} from '../shared/changelog';
import StarBanner from './StarBanner';

interface WhatsNewModalProps {
  currentVersion: string;
  previousVersion?: string;
  mode: 'post-update' | 'history';
  showStarBanner: boolean;
  onStarClick: () => void;
  onDismissStar: () => void;
  onClose: () => void;
}

const TAG_META: Record<
  ChangelogTag,
  { label: string; bg: string; color: string; border: string }
> = {
  feat: {
    label: '新增',
    bg: 'rgba(255, 132, 75, 0.16)',
    color: '#ffb18c',
    border: 'rgba(255, 132, 75, 0.34)',
  },
  improve: {
    label: '改进',
    bg: 'rgba(56, 189, 248, 0.14)',
    color: '#7dd3fc',
    border: 'rgba(56, 189, 248, 0.32)',
  },
  fix: {
    label: '修复',
    bg: 'rgba(74, 222, 128, 0.13)',
    color: '#86efac',
    border: 'rgba(74, 222, 128, 0.3)',
  },
};

export default function WhatsNewModal({
  currentVersion,
  previousVersion,
  mode,
  showStarBanner,
  onStarClick,
  onDismissStar,
  onClose,
}: WhatsNewModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const normCurr = normalizeSemver(currentVersion);
  const normPrev = previousVersion ? normalizeSemver(previousVersion) : undefined;
  const releases =
    mode === 'post-update'
      ? getReleasesSince(normPrev, normCurr)
      : getRecentReleases(6);

  const subtitle =
    mode === 'post-update'
      ? normPrev
        ? `自 v${normPrev} 以来的更新`
        : '本次升级带来的新功能与体验优化'
      : `当前版本 v${normCurr} · 按版本倒序展示`;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(6, 9, 16, 0.74)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(520px, 100%)',
          maxHeight: '84vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 16,
          background: '#161a24',
          border: '1px solid rgba(255,255,255,0.14)',
          boxShadow: '0 24px 64px rgba(0,0,0,0.65)',
          color: '#e2e8f0',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '18px 20px 12px',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={17} color="#ff844b" />
              <span style={{ fontSize: 16, fontWeight: 800, color: '#f8fafc' }}>
                {mode === 'post-update' ? `已更新到 v${normCurr}` : '近期更新日志'}
              </span>
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>{subtitle}</div>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(255,255,255,0.05)',
              color: '#cbd5e1',
              borderRadius: 8,
              padding: 5,
              cursor: 'pointer',
              display: 'inline-flex',
            }}
          >
            <X size={14} />
          </button>
        </div>

        {/* Release list */}
        <div
          style={{
            padding: '6px 20px 16px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {releases.map((rel) => (
            <div
              key={rel.version}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  paddingBottom: 6,
                  borderBottom: '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 800, color: '#f8fafc', userSelect: 'text', cursor: 'text' }}>
                    v{rel.version}
                  </span>
                  {rel.date && (
                    <span style={{ fontSize: 11, color: '#64748b' }}>{rel.date}</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void window.anypet.openExternalUrl(getReleaseTagUrl(rel.version))}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    padding: '2px 6px',
                    borderRadius: 6,
                    border: 'none',
                    background: 'transparent',
                    color: '#94a3b8',
                    fontSize: 11.5,
                    cursor: 'pointer',
                  }}
                >
                  详情
                  <ExternalLink size={11} />
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {rel.items.map((item, idx) => {
                  const meta = TAG_META[item.type];
                  return (
                    <div
                      key={`${rel.version}-${idx}`}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                        fontSize: 12.5,
                        lineHeight: 1.55,
                        color: '#cbd5e1',
                      }}
                    >
                      <span
                        style={{
                          flexShrink: 0,
                          marginTop: 2,
                          padding: '1px 6px',
                          borderRadius: 5,
                          fontSize: 10.5,
                          fontWeight: 700,
                          background: meta.bg,
                          color: meta.color,
                          border: `1px solid ${meta.border}`,
                        }}
                      >
                        {meta.label}
                      </span>
                      <span style={{ flex: 1, userSelect: 'text', cursor: 'text' }}>{item.text}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Dismissible Star banner */}
        {showStarBanner && (
          <StarBanner onStar={onStarClick} onDismiss={onDismissStar} compact />
        )}

        {/* Footer */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
          }}
        >
          <button
            type="button"
            onClick={() => void window.anypet.openExternalUrl(GITHUB_RELEASES_URL)}
            style={{
              padding: '7px 13px',
              borderRadius: 9,
              border: '1px solid rgba(255,255,255,0.14)',
              background: 'rgba(255,255,255,0.05)',
              color: '#cbd5e1',
              fontSize: 12.5,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            查看完整更新内容
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '7px 18px',
              borderRadius: 9,
              border: 'none',
              background: 'linear-gradient(135deg, #ff844b, #ff5e62)',
              color: '#fff',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: '0 6px 16px rgba(255, 108, 75, 0.3)',
            }}
          >
            知道了
          </button>
        </div>
      </div>
    </div>
  );
}
