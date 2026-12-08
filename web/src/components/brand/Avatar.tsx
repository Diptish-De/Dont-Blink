// Generative player avatars: an eye glyph on a coloured disc. No uploads, so
// no images of people are ever stored.
import type { Avatar as AvatarData } from '#shared/game.ts';
import { Eye } from './Eye.tsx';

const STYLES: { shape: 'almond' | 'round' | 'narrow'; lookX: number; lookY: number; closed: number }[] = [
  { shape: 'almond', lookX: 0, lookY: 0, closed: 0 },
  { shape: 'round', lookX: 0.5, lookY: -0.3, closed: 0 },
  { shape: 'narrow', lookX: -0.4, lookY: 0, closed: 0.18 },
  { shape: 'almond', lookX: 0.6, lookY: 0.4, closed: 0.1 },
  { shape: 'round', lookX: -0.6, lookY: 0.2, closed: 0 },
  { shape: 'narrow', lookX: 0.3, lookY: -0.5, closed: 0 },
];

export function Avatar({ avatar, size = 40, className = '', ring = false }: { avatar: AvatarData; size?: number; className?: string; ring?: boolean }) {
  const s = STYLES[avatar.style % STYLES.length] ?? STYLES[0]!;
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ${ring ? 'ring-2 ring-blood-500 ring-offset-2 ring-offset-ink-950' : 'ring-1 ring-white/10'} ${className}`}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 30% 25%, hsl(${avatar.hue} 70% 32%), hsl(${avatar.hue} 60% 12%))`,
      }}
      aria-hidden
    >
      <Eye shape={s.shape} lookX={s.lookX} lookY={s.lookY} closed={s.closed} irisHue={avatar.hue} className="w-[78%]" />
    </span>
  );
}
