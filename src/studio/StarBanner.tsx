import React from 'react';
import { Github, Star, X } from 'lucide-react';

interface StarBannerProps {
  onStar: () => void;
  onDismiss: () => void;
  compact?: boolean;
}

export default function StarBanner({ onStar, onDismiss, compact = false }: StarBannerProps) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        padding: compact ? '9px 14px' : '11px 16px',
        background: 'linear-gradient(90deg, rgba(251, 191, 36, 0.11), rgba(255, 132, 75, 0.09))',
        borderTop: '1px solid rgba(251, 191, 36, 0.2)',
        color: '#fef3c7',
        flexWrap: 'wrap',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 220px' }}>
        <Star
          size={15}
          color="#fbbf24"
          fill="#fbbf24"
          style={{ flexShrink: 0 }}
        />
        <span
          style={{
            fontSize: compact ? 11.5 : 12,
            lineHeight: 1.45,
            color: '#fde68a',
          }}
        >
          如果 万物桌宠 AnyPet 帮到了你，请在 GitHub 点个 Star，这对我们意义重大
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        <button
          type="button"
          onClick={onStar}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: compact ? '5px 10px' : '6px 12px',
            borderRadius: 8,
            border: '1px solid rgba(255,255,255,0.18)',
            background: 'rgba(17, 21, 32, 0.72)',
            color: '#f8fafc',
            fontSize: 12,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          <Github size={13} />
          去点 Star
        </button>
        <button
          type="button"
          title="不再提示"
          onClick={onDismiss}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 24,
            height: 24,
            borderRadius: 6,
            border: 'none',
            background: 'transparent',
            color: '#cbd5e1',
            cursor: 'pointer',
          }}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
