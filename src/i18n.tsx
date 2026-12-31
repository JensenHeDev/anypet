import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_LANGUAGE, formatText, isAppLanguage, type AppLanguage } from './shared/i18n';

interface I18nValue {
  language: AppLanguage;
  setLanguage: (language: AppLanguage) => void;
  t: (template: string, ...values: (string | number)[]) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  // Boot in the right language even in recovery, where normal IPC is disabled.
  // Studio and Stage each receive changes from their existing state subscription.
  const [language, setLanguage] = useState<AppLanguage>(() => {
    const initial = new URLSearchParams(window.location.search).get('lang');
    return isAppLanguage(initial) ? initial : DEFAULT_LANGUAGE;
  });

  const value = useMemo<I18nValue>(() => ({
    language,
    setLanguage,
    t: (template, ...values) => formatText(language, template, ...values),
  }), [language]);

  useEffect(() => {
    document.documentElement.lang = language;
    document.title = value.t('万物桌宠 AnyPet');
  }, [language, value]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) throw new Error('Missing I18nProvider');
  return context;
}
