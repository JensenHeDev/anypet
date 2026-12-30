import React, { Suspense } from 'react';

const StageApp = React.lazy(() => import('./stage/StageApp'));
const StudioApp = React.lazy(() => import('./studio/StudioApp'));
const RecoveryDialog = React.lazy(() => import('./studio/RecoveryDialog'));

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view');

  if (view === 'recovery') {
    return <Suspense fallback={null}><RecoveryDialog /></Suspense>;
  }

  if (view === 'stage') {
    return (
      <Suspense fallback={null}>
        <StageApp />
      </Suspense>
    );
  }

  return (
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
          正在唤醒万物桌宠工坊...
        </div>
      }
    >
      <StudioApp />
    </Suspense>
  );
}
