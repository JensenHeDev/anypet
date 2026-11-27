import React, { useEffect, useState } from 'react';
import { Bell, Check, Clock, MessageCircle, Play, Plus, Timer, Trash2, X } from 'lucide-react';
import type { PetReminderKind, PetReminderRule } from '../shared/types';

interface RemindersModalProps {
  bubblesEnabled: boolean;
  reminders: PetReminderRule[];
  hasActivePets: boolean;
  onToggleBubbles: (enabled: boolean) => void;
  onSaveReminders: (next: PetReminderRule[]) => Promise<void>;
  onTestBubble: (text: string) => void;
  onClose: () => void;
}

export default function RemindersModal({
  bubblesEnabled,
  reminders,
  hasActivePets,
  onToggleBubbles,
  onSaveReminders,
  onTestBubble,
  onClose,
}: RemindersModalProps) {
  const [draft, setDraft] = useState<PetReminderRule[]>(() =>
    reminders.map((r) => ({ ...r }))
  );
  const [dirty, setDirty] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [testNotice, setTestNotice] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const updateRule = (id: string, patch: Partial<PetReminderRule>) => {
    setDraft((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setDirty(true);
  };

  const addRule = (kind: PetReminderKind) => {
    const next: PetReminderRule =
      kind === 'daily'
        ? {
            id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            enabled: true,
            kind: 'daily',
            time: '15:00',
            weekdaysOnly: false,
            message: '☕ 休息一下，喝杯下午茶吧~',
          }
        : {
            id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            enabled: true,
            kind: 'interval',
            intervalMinutes: 60,
            message: '👀 眺望远处 20 秒，保护眼睛哦~',
          };
    setDraft((prev) => [...prev, next]);
    setDirty(true);
  };

  const removeRule = (id: string) => {
    setDraft((prev) => prev.filter((r) => r.id !== id));
    setDirty(true);
  };

  const handleSave = async () => {
    const cleaned = draft.map((r) => ({
      ...r,
      message: r.message.trim() || '🐾 主人，别忘了休息一下哦~',
      time: r.kind === 'daily' ? r.time || '12:00' : undefined,
      intervalMinutes:
        r.kind === 'interval'
          ? Math.max(1, Math.min(480, Math.round(Number(r.intervalMinutes) || 45)))
          : undefined,
    }));
    await onSaveReminders(cleaned);
    setDraft(cleaned);
    setDirty(false);
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 1800);
  };

  const handleTest = (msg: string) => {
    if (!hasActivePets) {
      setTestNotice('当前桌面没有活跃桌宠，请先放一只上桌面再测试气泡效果');
      window.setTimeout(() => setTestNotice(null), 2600);
      return;
    }
    setTestNotice(null);
    onTestBubble(msg.trim() || '🐾 主人，提醒时间到啦~');
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        background: 'rgba(6, 9, 16, 0.72)',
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
          width: 'min(680px, 100%)',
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
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={17} color="#ff844b" />
            <span style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>
              桌宠对话气泡与自定义提醒
            </span>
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
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: '14px 18px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {/* Spontaneous interaction bubbles switch */}
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '10px 13px',
              borderRadius: 12,
              background: 'rgba(255, 132, 75, 0.08)',
              border: '1px solid rgba(255, 132, 75, 0.24)',
              cursor: 'pointer',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <MessageCircle size={16} color="#ffb18c" />
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#ffd3bd' }}>
                  日常互动趣味对话气泡
                </div>
                <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                  摸头、戳一戳、拎起抛甩、多宠打闹时随机冒出一句俏皮短句（纯本地零消耗）
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={bubblesEnabled}
              onChange={(e) => onToggleBubbles(e.target.checked)}
              style={{ width: 17, height: 17, accentColor: '#ff844b', cursor: 'pointer' }}
            />
          </label>

          {/* Reminder section header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              marginTop: 2,
            }}
          >
            <div style={{ fontSize: 12.5, color: '#94a3b8' }}>
              到点时桌宠会准点冒暖色气泡并发送系统通知提醒你（一键收纳时不会强行打扰）
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                onClick={() => addRule('daily')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '5px 10px',
                  borderRadius: 8,
                  border: '1px solid rgba(255, 132, 75, 0.35)',
                  background: 'rgba(255, 132, 75, 0.14)',
                  color: '#ffd3bd',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                <Plus size={13} />
                添加定点提醒
              </button>
              <button
                type="button"
                onClick={() => addRule('interval')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '5px 10px',
                  borderRadius: 8,
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  background: 'rgba(56, 189, 248, 0.12)',
                  color: '#7dd3fc',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                <Plus size={13} />
                添加间隔提醒
              </button>
            </div>
          </div>

          {testNotice && (
            <div
              style={{
                padding: '8px 11px',
                borderRadius: 9,
                background: 'rgba(245, 158, 11, 0.14)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                color: '#fcd34d',
                fontSize: 12,
              }}
            >
              {testNotice}
            </div>
          )}

          {/* Reminder rows */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {draft.length === 0 ? (
              <div
                style={{
                  padding: '22px 16px',
                  textAlign: 'center',
                  borderRadius: 12,
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px dashed rgba(255,255,255,0.12)',
                  color: '#94a3b8',
                  fontSize: 12.5,
                }}
              >
                暂无提醒规则，点击上方按钮添加「几点吃饭 / 下班 / 喝水」提醒吧！
              </div>
            ) : (
              draft.map((rule) => (
                <div
                  key={rule.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 11,
                    background: rule.enabled
                      ? 'rgba(255,255,255,0.055)'
                      : 'rgba(255,255,255,0.025)',
                    border: rule.enabled
                      ? '1px solid rgba(255, 132, 75, 0.32)'
                      : '1px solid rgba(255,255,255,0.08)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                        style={{ width: 15, height: 15, accentColor: '#ff844b', cursor: 'pointer' }}
                      />
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: 99,
                          background:
                            rule.kind === 'daily'
                              ? 'rgba(255, 132, 75, 0.18)'
                              : 'rgba(56, 189, 248, 0.18)',
                          color: rule.kind === 'daily' ? '#ffb18c' : '#7dd3fc',
                        }}
                      >
                        {rule.kind === 'daily' ? <Clock size={11} /> : <Timer size={11} />}
                        {rule.kind === 'daily' ? '每日定点' : '间隔循环'}
                      </span>

                      {rule.kind === 'daily' ? (
                        <>
                          <input
                            type="time"
                            value={rule.time || '12:00'}
                            onChange={(e) => updateRule(rule.id, { time: e.target.value })}
                            style={{
                              padding: '3px 7px',
                              borderRadius: 7,
                              border: '1px solid rgba(255,255,255,0.16)',
                              background: 'rgba(0,0,0,0.32)',
                              color: '#f8fafc',
                              fontSize: 12.5,
                              colorScheme: 'dark',
                            }}
                          />
                          <label
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontSize: 11.5,
                              color: '#cbd5e1',
                              cursor: 'pointer',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={!!rule.weekdaysOnly}
                              onChange={(e) =>
                                updateRule(rule.id, { weekdaysOnly: e.target.checked })
                              }
                              style={{ accentColor: '#ff844b' }}
                            />
                            仅工作日
                          </label>
                        </>
                      ) : (
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: 12,
                            color: '#cbd5e1',
                          }}
                        >
                          <span>每隔</span>
                          <input
                            type="number"
                            min={1}
                            max={480}
                            value={rule.intervalMinutes ?? 45}
                            onChange={(e) =>
                              updateRule(rule.id, {
                                intervalMinutes: Number.parseInt(e.target.value, 10) || 45,
                              })
                            }
                            style={{
                              width: 58,
                              padding: '3px 6px',
                              borderRadius: 7,
                              border: '1px solid rgba(255,255,255,0.16)',
                              background: 'rgba(0,0,0,0.32)',
                              color: '#f8fafc',
                              fontSize: 12.5,
                              textAlign: 'center',
                            }}
                          />
                          <span>分钟</span>
                        </label>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <button
                        type="button"
                        title="立刻让桌面上的桌宠冒出这条提醒气泡"
                        onClick={() => handleTest(rule.message)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          padding: '3px 8px',
                          borderRadius: 7,
                          border: '1px solid rgba(255,255,255,0.14)',
                          background: 'rgba(255,255,255,0.06)',
                          color: '#e2e8f0',
                          fontSize: 11.5,
                          cursor: 'pointer',
                        }}
                      >
                        <Play size={11} />
                        试看
                      </button>
                      <button
                        type="button"
                        title="删除此提醒"
                        onClick={() => removeRule(rule.id)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '4px 6px',
                          borderRadius: 7,
                          border: '1px solid rgba(248, 113, 113, 0.28)',
                          background: 'rgba(239, 68, 68, 0.1)',
                          color: '#fca5a5',
                          cursor: 'pointer',
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    maxLength={60}
                    value={rule.message}
                    placeholder="输入桌宠要提醒你的话，例如：🍚 该吃午饭啦！"
                    onChange={(e) => updateRule(rule.id, { message: e.target.value })}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      padding: '7px 10px',
                      borderRadius: 8,
                      border: '1px solid rgba(255,255,255,0.12)',
                      background: 'rgba(0,0,0,0.28)',
                      color: '#f8fafc',
                      fontSize: 12.5,
                      outline: 'none',
                    }}
                  />
                </div>
              ))
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <span style={{ fontSize: 12, color: savedToast ? '#86efac' : '#94a3b8' }}>
            {savedToast ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Check size={14} /> 提醒配置已保存并立即生效！
              </span>
            ) : dirty ? (
              '有未保存的修改，请点击右侧保存生效'
            ) : (
              `当前已启用 ${draft.filter((r) => r.enabled).length} 条自定义提醒`
            )}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '7px 14px',
                borderRadius: 9,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'transparent',
                color: '#cbd5e1',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              关闭
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              style={{
                padding: '7px 16px',
                borderRadius: 9,
                border: 'none',
                background: 'linear-gradient(135deg, #ff844b, #ff5e62)',
                color: '#fff',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              保存提醒设置
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
