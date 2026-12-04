import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, KeyRound, Lock, Sparkles, Timer, Users, Wand2, Zap } from 'lucide-react';
import { MODE_LABELS, MODE_TAGLINES } from '@duoquest/game-schema';
import { Badge, Button, Card } from '@/components/ui';
import { getApi } from '@/lib/api';
import { track } from '@/lib/analytics';

const MODE_ICONS: Record<string, string> = {
  choice_battle: '⚔️',
  mystery_files: '🕵️',
  future_simulator: '🚀',
};

export default function Landing() {
  const navigate = useNavigate();
  const api = getApi();

  useEffect(() => { track('landing_viewed'); }, []);

  return (
    <div className="flex flex-col gap-10">
      {/* Hero */}
      <section className="relative overflow-hidden dq-card bg-gradient-to-br from-primary via-violet to-primary text-white p-7 sm:p-12">
        <div className="absolute -right-10 -top-10 h-48 w-48 rounded-full bg-cyan/25 blur-2xl" aria-hidden />
        <div className="absolute -bottom-14 -left-10 h-56 w-56 rounded-full bg-coral/25 blur-2xl" aria-hidden />
        <div className="relative">
          <Badge tone="sunny" className="mb-4">
            <Sparkles className="h-3.5 w-3.5" aria-hidden /> Two players · Two devices · One room
          </Badge>
          <h1 className="font-display text-4xl sm:text-6xl font-extrabold leading-[1.05] tracking-tight">
            Two minds.<br />One game.<br />
            <span className="text-sunny">Endless possibilities.</span>
          </h1>
          <p className="mt-4 max-w-xl text-base sm:text-lg text-white/85 font-semibold">
            Turn a quiet evening into a shared adventure. Answer privately, reveal together,
            crack a fictional case or plan an imaginary future — no accounts needed.
          </p>
          <div className="mt-7 flex flex-col sm:flex-row gap-3">
            <Button size="lg" variant="sunny" icon={<Zap className="h-5 w-5" aria-hidden />} onClick={() => { track('room_create_started'); navigate('/create'); }}>
              Create a room
            </Button>
            <Button size="lg" variant="secondary" className="bg-white/10 border-white/40 text-white hover:bg-white/20" icon={<KeyRound className="h-5 w-5" aria-hidden />} onClick={() => { track('room_join_started'); navigate('/join'); }}>
              Join with a code
            </Button>
          </div>
          {api.mode === 'demo' && (
            <p className="mt-4 text-sm font-bold text-sunny/90">
              Demo mode: open this page in a second tab to play as player two — or create a room with a practice bot.
            </p>
          )}
        </div>
      </section>

      {/* How it works */}
      <section aria-labelledby="how-title">
        <h2 id="how-title" className="font-display text-2xl font-extrabold mb-4">Playable in under a minute</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { icon: <Users className="h-6 w-6" aria-hidden />, title: '1 · Make a room', body: 'Pick a nickname and a mode. Share the short code or a private invite link.' },
            { icon: <Lock className="h-6 w-6" aria-hidden />, title: '2 · Answer privately', body: 'Both players answer on their own device. Answers stay hidden until reveal.' },
            { icon: <Sparkles className="h-6 w-6" aria-hidden />, title: '3 · Reveal together', body: 'See where you match, laugh at the differences, and keep the recap.' },
          ].map((s) => (
            <Card key={s.title} className="flex flex-col gap-2">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-violet/15 text-violet">{s.icon}</span>
              <h3 className="font-display text-lg font-extrabold">{s.title}</h3>
              <p className="text-sm text-muted font-semibold">{s.body}</p>
            </Card>
          ))}
        </div>
      </section>

      {/* Modes */}
      <section aria-labelledby="modes-title">
        <h2 id="modes-title" className="font-display text-2xl font-extrabold mb-4">Three ways to play</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {(Object.keys(MODE_LABELS) as (keyof typeof MODE_LABELS)[]).map((mode) => (
            <Card key={mode} className="flex flex-col gap-3 hover:border-violet/50 transition-colors">
              <div className="text-4xl animate-float-y" aria-hidden>{MODE_ICONS[mode]}</div>
              <h3 className="font-display text-xl font-extrabold">{MODE_LABELS[mode]}</h3>
              <p className="text-sm text-muted font-semibold flex-1">{MODE_TAGLINES[mode]}</p>
              <Link to={`/create?mode=${mode}`} className="inline-flex items-center gap-1 font-extrabold text-violet min-h-[44px]">
                Play this mode <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </Card>
          ))}
        </div>
      </section>

      {/* Creator + safety */}
      <section className="grid gap-4 sm:grid-cols-2">
        <Card className="bg-gradient-to-br from-cyan/15 to-mint/15">
          <Wand2 className="h-7 w-7 text-cyan" aria-hidden />
          <h3 className="mt-2 font-display text-xl font-extrabold">Make it yours</h3>
          <p className="mt-1 text-sm text-muted font-semibold">
            Build custom question packs, fictional cases and dream scenarios in the Studio.
            Preview, publish and replay — your content stays private unless you share it.
          </p>
          <Button variant="secondary" className="mt-4" onClick={() => navigate('/studio')}>Open the Studio</Button>
        </Card>
        <Card>
          <Lock className="h-7 w-7 text-violet" aria-hidden />
          <h3 className="mt-2 font-display text-xl font-extrabold">Private by design</h3>
          <ul className="mt-1 space-y-1.5 text-sm text-muted font-semibold">
            <li className="flex gap-2"><Timer className="h-4 w-4 mt-0.5 shrink-0 text-mint" aria-hidden /> Rooms expire; nothing is publicly listed.</li>
            <li className="flex gap-2"><Lock className="h-4 w-4 mt-0.5 shrink-0 text-mint" aria-hidden /> Answers are server-hidden until the reveal.</li>
            <li className="flex gap-2"><Users className="h-4 w-4 mt-0.5 shrink-0 text-mint" aria-hidden /> Report, block or leave at any time.</li>
          </ul>
        </Card>
      </section>
    </div>
  );
}
