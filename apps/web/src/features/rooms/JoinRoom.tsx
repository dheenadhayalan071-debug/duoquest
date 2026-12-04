import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, KeyRound, Link2 } from 'lucide-react';
import { ApiError, nicknameSchema, type AvatarKey } from '@duoquest/game-schema';
import { Badge, Button, Card, Input } from '@/components/ui';
import { IdentityFields } from '@/components/IdentityFields';
import { useToast } from '@/components/Toast';
import { getApi } from '@/lib/api';
import { usePreferences } from '@/lib/preferences';
import { track } from '@/lib/analytics';

export default function JoinRoom() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const inviteToken = params.get('invite') ?? '';
  const { prefs, update } = usePreferences();
  const { push } = useToast();
  const api = getApi();

  const [code, setCode] = useState('');
  const [nickname, setNickname] = useState(prefs.nickname);
  const [avatarKey, setAvatarKey] = useState<AvatarKey>(prefs.avatarKey);
  const [nickError, setNickError] = useState('');
  const [joining, setJoining] = useState(false);

  const join = async () => {
    const parsed = nicknameSchema.safeParse(nickname);
    if (!parsed.success) {
      setNickError(parsed.error.issues[0]?.message ?? 'Invalid nickname');
      return;
    }
    const credential = inviteToken || code.trim().toUpperCase();
    if (!credential) {
      push('Enter the room code from your friend', 'error');
      return;
    }
    setNickError('');
    setJoining(true);
    track('room_join_started', { via: inviteToken ? 'invite' : 'code' });
    try {
      update({ nickname: parsed.data, avatarKey });
      const result = await api.joinRoom(credential, parsed.data, avatarKey);
      track('room_joined');
      navigate(`/room/${result.roomId}`);
    } catch (e) {
      track('room_join_failed', { code: e instanceof ApiError ? e.code : 'UNKNOWN' });
      if (e instanceof ApiError) {
        const copy: Record<string, string> = {
          ROOM_NOT_FOUND: "We couldn't find that room. Check the code or ask for a fresh invite.",
          ROOM_FULL: 'That room already has two players.',
          ROOM_EXPIRED: 'That room has expired. Ask the host to create a new one.',
          ROOM_CLOSED: 'That room is closed. Ask the host for a new invite.',
          RATE_LIMITED: 'Too many attempts — take a short break and try again.',
        };
        push(copy[e.code] ?? e.message, 'error');
      } else {
        push('Could not join the room. Please try again.', 'error');
      }
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg">
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1 text-sm font-extrabold text-muted hover:text-ink min-h-[44px]">
        <ChevronLeft className="h-4 w-4" aria-hidden /> Back
      </button>
      <h1 className="font-display text-3xl font-extrabold mt-1">Join a room</h1>

      <Card className="mt-6">
        {inviteToken ? (
          <div className="mb-5 flex items-center gap-3 rounded-2xl bg-mint/15 px-4 py-3">
            <Link2 className="h-5 w-5 text-mint shrink-0" aria-hidden />
            <div>
              <p className="font-extrabold">You've been invited! 🎉</p>
              <p className="text-xs text-muted font-semibold">Pick a nickname and hop straight in.</p>
            </div>
          </div>
        ) : (
          <Input
            label="Room code"
            name="code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            placeholder="ABC123"
            className="mb-5 text-center"
            inputMode="text"
            autoComplete="off"
            hint="Six characters, shared by your friend."
            style={{ letterSpacing: '0.35em', fontWeight: 800, fontSize: '1.4rem', textAlign: 'center' }}
          />
        )}
        <IdentityFields nickname={nickname} avatarKey={avatarKey} onNickname={setNickname} onAvatar={setAvatarKey} error={nickError} />
        <p className="mt-4 text-xs text-muted font-semibold">
          By joining you agree to keep it friendly: no harassment, no personal info, fictional content only.
          You can report or leave at any time.
        </p>
        <Button size="lg" className="mt-5 w-full" loading={joining} onClick={join} icon={<KeyRound className="h-5 w-5" aria-hidden />}>
          Join room
        </Button>
      </Card>

      <div className="mt-4 text-center">
        <Badge tone="muted">Rooms are private and expire after a few idle hours</Badge>
      </div>
    </div>
  );
}
