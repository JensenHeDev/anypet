import React, { Suspense } from 'react';
import { I18nProvider, useI18n } from './i18n';

const StageApp = React.lazy(() => import('./stage/StageApp'));
const StudioApp = React.lazy(() => import('./studio/StudioApp'));
const RecoveryDialog = React.lazy(() => import('./studio/RecoveryDialog'));

export default function App() {
  return <I18nProvider><AppView /></I18nProvider>;
}

function AppView() {
  const { t } = useI18n();
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view');

  return (
    <>
      {view === 'recovery' ? (
        <Suspense fallback={null}><RecoveryDialog /></Suspense>
      ) : view === 'stage' ? (
        <Suspense fallback={null}><StageApp /></Suspense>
      ) : (
        <Suspense
          fallback={
            <div
              style={{
                height: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#111319',
                color: '#94a3b8',
                fontSize: 14,
              }}
            >
              {t('正在唤醒万物桌宠工坊...')}
            </div>
          }
        >
          <StudioApp />
        </Suspense>
      )}
    </>
  );
}
