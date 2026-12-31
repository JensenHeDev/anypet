import { useI18n } from '../i18n';
import React, { useEffect, useState } from 'react';
import { Bell, Check, Clock, MessageCircle, Play, Plus, Timer, Trash2, X } from 'lucide-react';
import Pomodoro from './Pomodoro';
import type { PetReminderRule, WardrobePet } from '../shared/types';
import { reminderTemplates, validReminderSchedule, type ReminderPreset } from '../shared/reminderTemplates';
import './desktopControls.css';

interface RemindersModalProps {
  bubblesEnabled: boolean;
  reminders: PetReminderRule[];
  hasActivePets: boolean;
  onToggleBubbles: (enabled: boolean) => void;
  onSaveReminders: (next: PetReminderRule[]) => Promise<void>;
  pets: WardrobePet[];
  onTestBubble: (text: string, petId?: string) => void;
  onClose: () => void;
}

export default function RemindersModal({
  bubblesEnabled,
  reminders,
  pets,
  hasActivePets,
  onToggleBubbles,
  onSaveReminders,
  onTestBubble,
  onClose,
}: RemindersModalProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<PetReminderRule[]>(() => {
    // Older indexes may have incomplete fields or duplicate IDs. Keep every
    // row independently editable and leave the stored rules alone until Save.
    const ids = new Set<string>();
    return reminders.map(rule => {
      const id = typeof rule.id === 'string' && rule.id.trim() && !ids.has(rule.id)
        ? rule.id : 'rem-' + crypto.randomUUID();
      ids.add(id);
      const daily = rule.kind === 'daily';
      return { ...rule, id, enabled: rule.enabled === true && (daily || rule.kind === 'interval'),
        kind: daily ? 'daily' : 'interval',
        message: typeof rule.message === 'string' ? rule.message : '',
        weekdaysOnly: daily ? rule.weekdaysOnly === true : undefined,
        intervalMinutes: daily ? undefined : rule.intervalMinutes ?? 45 };
    });
  });
  const [saved, setSaved] = useState(draft);
  const dirty = draft !== saved;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [addedId, setAddedId] = useState<string>();
  const [savedToast, setSavedToast] = useState(false);
  const [testNotice, setTestNotice] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!savedToast) return;
    const timer = window.setTimeout(() => setSavedToast(false), 1800);
    return () => window.clearTimeout(timer);
  }, [savedToast]);

  useEffect(() => {
    if (!testNotice) return;
    const timer = window.setTimeout(() => setTestNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [testNotice]);

  const updateRule = (id: string, patch: Partial<PetReminderRule>) => {
    setDraft((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setSaveError('');
  };

  const addRule = (preset: ReminderPreset) => {
    const next = { ...preset, id: `rem-${crypto.randomUUID()}`, enabled: true };
    setDraft(prev => [...prev, next]);
    setAddedId(next.id);
    setSaveError('');
  };

  const removeRule = (id: string) => {
    setDraft((prev) => prev.filter((r) => r.id !== id));
    setSaveError('');
  };

  const handleSave = async () => {
    if (saving) return;
    if (!draft.every(validReminderSchedule)) {
      setSaveError(t('请填写提醒时间，间隔需为 1–480 整分钟。'));
      return;
    }
    setSaving(true);
    setSaveError('');
    setSavedToast(false);
    const cleaned = draft.map((r) => ({
      ...r,
      message: r.message.trim() || t('🐾 主人，别忘了休息一下哦~'),
      time: r.kind === 'daily' ? r.time : undefined,
      petId: pets.some(p => p.id === r.petId) ? r.petId : undefined,
    }));
    try {
      await onSaveReminders(cleaned);
      setSaved(cleaned);
      // A slow disk write must not overwrite edits made since the click.
      setDraft(current => current === draft ? cleaned : current);
      setSavedToast(true);
    } catch {
      setSaveError(t('提醒保存失败，修改已保留，请检查存档后重试。'));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = (msg: string, petId?: string) => {
    if (!hasActivePets) {
      setTestNotice(t('当前桌面没有活跃桌宠，请先放一只上桌面再测试气泡效果'));
      return;
    }
    setTestNotice(null);
    onTestBubble(msg.trim() || t('🐾 主人，提醒时间到啦~'), petId);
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
        role="dialog"
        aria-modal="true"
        aria-label={t("番茄钟与桌宠提醒")}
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
              {t("番茄钟与桌宠提醒")}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("关闭提醒")}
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
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <Pomodoro active={hasActivePets} />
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
                  {t("日常互动趣味对话气泡")}
                </div>
                <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                  {t("摸头、戳一戳、拎起抛甩、多宠打闹时随机冒出一句俏皮短句（纯本地零消耗）")}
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

          <div className="reminder-actions">
            <strong>{t("桌宠提醒")}</strong>
            <select aria-label={t("从模板添加提醒")} value="" onChange={event => {
              const template = reminderTemplates.find(t => t.legacyId === event.target.value);
              if (template) addRule({ ...template.preset, message: t(template.preset.message) });
            }}>
              <option value="" disabled>{t("从模板添加")}</option>
              {reminderTemplates.map(item => <option key={item.legacyId} value={item.legacyId}>{t(item.label)}</option>)}
            </select>
            <button type="button" onClick={() => addRule({
              kind: 'daily', time: '15:00', weekdaysOnly: false, message: t('☕ 休息一下，喝杯下午茶吧~'),
            })}>
              <Plus size={14} aria-hidden="true" />{t("添加定点提醒")}
            </button>
            <button type="button" onClick={() => addRule({
              kind: 'interval', intervalMinutes: 60, message: t('👀 眺望远处 20 秒，保护眼睛哦~'),
            })}>
              <Plus size={14} aria-hidden="true" />{t("添加间隔提醒")}
            </button>
          </div>
          <div style={{ fontSize: 12.5, color: '#94a3b8' }}>
            {t("保存后，桌宠会用气泡和系统通知提醒你。锁屏或全部收纳时静默，恢复后不补发。")}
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
          {draft.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {draft.map((rule) => (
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
                        aria-label={t("启用这条提醒")}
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
                        {rule.kind === 'daily' ? t('每日定点') : t('间隔循环')}
                      </span>

                      {rule.kind === 'daily' ? (
                        <>
                          <input
                            type="time"
                            aria-label={t("提醒时间")}
                            autoFocus={rule.id === addedId}
                            value={rule.time ?? ''}
                            aria-invalid={!validReminderSchedule(rule)}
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
                            {t("仅工作日")}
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
                          <span>{t("每隔")}</span>
                          <input
                            type="number"
                            autoFocus={rule.id === addedId}
                            min={1}
                            max={480}
                            aria-label={t("间隔分钟")}
                            aria-invalid={!validReminderSchedule(rule)}
                            value={rule.intervalMinutes ?? ''}
                            onChange={(e) =>
                              updateRule(rule.id, {
                                intervalMinutes: e.target.value === '' ? undefined : Number(e.target.value),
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
                          <span>{t("分钟")}</span>
                        </label>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <button
                        type="button"
                        title={t("立刻让桌面上的桌宠冒出这条提醒气泡")}
                        onClick={() => handleTest(rule.message, rule.petId)}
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
                        {t("试看")}
                      </button>
                      <button
                        type="button"
                        title={t("删除此提醒")}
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

                  <label className="reminder-target">{t("传话桌宠")}
                    <select value={pets.some(p => p.id === rule.petId) ? rule.petId : ''}
                      onChange={event => updateRule(rule.id, { petId: event.target.value || undefined })}>
                      <option value="">{t("自动选择")}</option>
                      {pets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    {t("指定桌宠不在时由其他桌宠代班")}
                  </label>
                  <input
                    type="text"
                    aria-label={t("提醒内容")}
                    maxLength={60}
                    value={rule.message}
                    placeholder={t("输入桌宠要提醒你的话，例如：🍚 该吃午饭啦！")}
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
              ))}
            </div>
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
            gap: 10,
          }}
        >
          <span style={{ fontSize: 12, color: savedToast && !dirty ? '#86efac' : '#94a3b8' }}>
            {saveError ? <span role="alert" style={{ color: '#ffabab' }}>{saveError}</span>
              : saving ? t('正在保存…') : savedToast && !dirty ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Check size={14} /> {t("提醒配置已保存并立即生效！")}
              </span>
            ) : dirty ? (
              t('修改尚未保存')
            ) : (
              t("已启用 {0} 条提醒", draft.filter((r) => r.enabled).length)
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
              {t("关闭")}
            </button>
            <button
              type="button"
              disabled={saving}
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
              {t("保存提醒设置")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
