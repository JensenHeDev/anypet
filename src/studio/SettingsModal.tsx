import React, { useEffect, useRef, useState } from 'react';
import { Globe2, X } from 'lucide-react';
import { languageLabel, type AppLanguage } from '../shared/i18n';
import type { GlobalSettings } from '../shared/types';
import { useI18n } from '../i18n';

interface Props {
  settings: GlobalSettings;
  onClose: () => void;
}

export default function SettingsModal({ settings, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { language, setLanguage, t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, []);

  async function choose(next: AppLanguage) {
    if (busy || next === language) return;
    setBusy(true);
    setError('');
    try {
      setLanguage(next);
      await window.anypet.updateSettings({ language: next });
    } catch {
      setLanguage(language);
      setError(t('设置保存失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(key: keyof Pick<GlobalSettings, 'soundEnabled' | 'petInteractionsEnabled' | 'bubblesEnabled' | 'autoLaunch'>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await window.anypet.updateSettings({ [key]: !(settings[key] ?? false) });
    } catch {
      setError(t('设置保存失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} onCancel={event => { event.preventDefault(); onClose(); }} className="companion app-settings" aria-label={t('设置')}>
      <section>
        <header>
          <div><small>{t('万物桌宠 AnyPet')}</small><h2>{t('设置')}</h2></div>
          <button type="button" aria-label={t('关闭')} onClick={onClose}><X size={18} /></button>
        </header>
        <div style={{ display: 'grid', gap: 18, padding: '12px 0' }}>
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px' }}>
              <Globe2 size={16} aria-hidden /> {t('语言')}
            </h3>
            <p style={{ margin: '0 0 10px', color: '#94a3b8', fontSize: 12.5 }}>
              {t('语言会立即应用到工坊、桌面舞台、托盘和通知。')}
            </p>
            <div style={{ display: 'flex', gap: 8 }} role="group" aria-label={t('语言')}>
              {(['zh-CN', 'en-US'] as const).map(option => (
                <button key={option} type="button" disabled={busy} aria-pressed={language === option}
                  onClick={() => void choose(option)} lang={option} className={language === option ? 'primary' : undefined}>
                  {languageLabel(option)}
                </button>
              ))}
            </div>
            <small style={{ display: 'block', marginTop: 8, color: '#b3bdcf' }}>{t('现有宠物名称、台词和提醒内容不会被翻译。')}</small>
          </div>
          <div className="settings-grid" style={{ display: 'grid', gap: 8 }}>
            {([
              ['soundEnabled', '互动音效'],
              ['petInteractionsEnabled', '桌宠自动互动'],
              ['bubblesEnabled', '互动对话气泡'],
              ['autoLaunch', '开机自动启动'],
            ] as const).map(([key, label]) => (
              <label key={key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span>{t(label)}</span>
                <input type="checkbox" checked={Boolean(settings[key])} disabled={busy}
                  onChange={() => void toggle(key)} />
              </label>
            ))}
          </div>
          {error && <p role="alert" style={{ color: '#fca5a5', margin: 0 }}>{error}</p>}
        </div>
        <footer><button type="button" onClick={onClose}>{t('关闭')}</button></footer>
      </section>
    </dialog>
  );
}
