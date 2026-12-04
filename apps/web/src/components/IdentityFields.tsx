import { AVATAR_EMOJI, AVATAR_KEYS, LIMITS, type AvatarKey } from '@duoquest/game-schema';
import { cn } from '@/lib/utils';
import { Input } from './ui';

export function IdentityFields({ nickname, avatarKey, onNickname, onAvatar, error }: {
  nickname: string;
  avatarKey: AvatarKey;
  onNickname: (v: string) => void;
  onAvatar: (v: AvatarKey) => void;
  error?: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Input
        label="Your nickname"
        name="nickname"
        value={nickname}
        onChange={(e) => onNickname(e.target.value)}
        placeholder="e.g. CosmicFox"
        maxLength={LIMITS.nicknameMax}
        autoComplete="nickname"
        hint={`${LIMITS.nicknameMin}–${LIMITS.nicknameMax} characters. No account needed.`}
        error={error}
      />
      <fieldset>
        <legend className="dq-label">Pick your avatar</legend>
        <div className="grid grid-cols-6 gap-2" role="radiogroup" aria-label="Avatar">
          {AVATAR_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={avatarKey === key}
              aria-label={`Avatar ${key}`}
              onClick={() => onAvatar(key)}
              className={cn(
                'flex h-12 w-12 items-center justify-center rounded-2xl text-2xl transition-all min-h-[44px] min-w-[44px]',
                avatarKey === key
                  ? 'bg-violet/20 ring-4 ring-violet scale-105'
                  : 'bg-surface ring-2 ring-line hover:ring-violet/50',
              )}
            >
              <span aria-hidden>{AVATAR_EMOJI[key]}</span>
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
