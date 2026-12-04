import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { getApi } from '@/lib/api';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/components/Toast';
import { PageLoader } from '@/components/ui';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 2_000,
      refetchOnWindowFocus: true,
    },
  },
});

function SessionGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    getApi().init()
      .then(() => { if (!cancelled) setState('ready'); })
      .catch((e: unknown) => {
        if (!cancelled) {
          setState('error');
          setMessage(e instanceof Error ? e.message : 'Could not start a guest session.');
        }
      });
    return () => { cancelled = true; };
  }, []);

  if (state === 'loading') return <PageLoader label="Starting your guest session…" />;
  if (state === 'error') {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <div className="text-4xl" aria-hidden>🛰️</div>
        <h1 className="mt-3 font-display text-2xl font-extrabold">Couldn't reach the game server</h1>
        <p className="mt-2 text-sm text-muted">{message}</p>
        <div className="mt-6 flex flex-col gap-3">
          <button
            className="min-h-[48px] rounded-2xl bg-gradient-to-br from-violet to-primary px-5 font-display font-extrabold text-white shadow-pop"
            onClick={() => { localStorage.setItem('duoquest.backend', 'demo'); window.location.reload(); }}
          >
            Play in demo mode instead
          </button>
          <button
            className="min-h-[48px] rounded-2xl border-2 border-line bg-card px-5 font-display font-extrabold"
            onClick={() => window.location.reload()}
          >
            Retry connection
          </button>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <PreferencesProvider>
        <ToastProvider>
          <SessionGate>{children}</SessionGate>
        </ToastProvider>
      </PreferencesProvider>
    </QueryClientProvider>
  );
}
