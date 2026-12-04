import { Component, type ErrorInfo, type ReactNode } from 'react';
import { track } from '@/lib/analytics';

interface State { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    track('client_error', { message: error.message.slice(0, 200), component: info.componentStack?.slice(0, 200) });
  }

  render() {
    if (this.state.error) {
      return (
        <div className="mx-auto max-w-md py-16 text-center">
          <div className="text-4xl" aria-hidden>🧩</div>
          <h1 className="mt-3 font-display text-2xl font-extrabold">Something went sideways</h1>
          <p className="mt-2 text-sm text-muted">
            Your room and answers are safe on the server. Reload to resync.
          </p>
          <button
            className="mt-6 min-h-[48px] rounded-2xl bg-gradient-to-br from-violet to-primary px-6 font-display font-extrabold text-white shadow-pop"
            onClick={() => window.location.reload()}
          >
            Reload & resync
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
