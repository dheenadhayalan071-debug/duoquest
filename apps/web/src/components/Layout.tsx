import { NavLink, Link, useLocation } from 'react-router-dom';
import { Gamepad2, Settings, Wand2, Home } from 'lucide-react';
import type { ReactNode } from 'react';
import { getApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Badge } from './ui';

export function Layout({ children }: { children: ReactNode }) {
  const api = getApi();
  const location = useLocation();
  const inGame = location.pathname.startsWith('/play/') || location.pathname.startsWith('/room/');

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only-focusable fixed left-4 top-4 z-[70] rounded-xl bg-ink px-4 py-2 font-bold text-surface">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-line/60 bg-surface/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4">
          <Link to="/" className="flex items-center gap-2" aria-label="DUOQUEST home">
            <img src="/logo.png" alt="" className="h-9 w-9 rounded-xl shadow-card" />
            <span className="font-display text-xl font-extrabold tracking-tight">
              DUO<span className="text-violet">QUEST</span>
            </span>
          </Link>
          {!inGame && (
            <nav className="flex items-center gap-1" aria-label="Main">
              <NavItem to="/" icon={<Home className="h-4 w-4" aria-hidden />} label="Play" end />
              <NavItem to="/studio" icon={<Wand2 className="h-4 w-4" aria-hidden />} label="Studio" />
              <NavItem to="/settings" icon={<Settings className="h-4 w-4" aria-hidden />} label="Settings" />
            </nav>
          )}
          {inGame && (
            <Badge tone={api.mode === 'demo' ? 'sunny' : 'mint'}>
              <Gamepad2 className="h-3.5 w-3.5" aria-hidden />
              {api.mode === 'demo' ? 'Demo' : 'Live'}
            </Badge>
          )}
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:py-8">
        {children}
      </main>
      <footer className="border-t border-line/60 py-5 text-center text-xs text-muted">
        <p>
          DUOQUEST · Two minds. One game. · Private rooms, playful results — never a compatibility assessment.
        </p>
        <p className="mt-1">
          <Link to="/settings" className="underline hover:text-ink">Privacy & session controls</Link>
          {' · '}
          <span>{api.mode === 'demo' ? 'Demo engine (no server configured)' : 'Supabase backend'}</span>
        </p>
      </footer>
    </div>
  );
}

function NavItem({ to, icon, label, end }: { to: string; icon: ReactNode; label: string; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => cn(
        'inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-extrabold min-h-[44px] transition-colors',
        isActive ? 'bg-violet/15 text-violet' : 'text-muted hover:text-ink hover:bg-violet/10',
      )}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </NavLink>
  );
}
