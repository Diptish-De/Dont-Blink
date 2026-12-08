// An original, fully vector eye: almond sclera, gradient iris, eyelids that can
// close, and optional "strain" veins. Gaze can be driven by props or by the CSS
// custom properties --look-x / --look-y (−1…1) for cheap pointer tracking.
import { useId, type CSSProperties } from 'react';

export interface EyeProps {
  /** −1 (left) … 1 (right); omit to read --look-x from CSS. */
  lookX?: number;
  lookY?: number;
  /** 0 open … 1 closed */
  closed?: number;
  /** 0 … 1: bloodshot veins */
  strain?: number;
  irisHue?: number;
  /** Narrower almond (cat-like) or rounder eye shapes. */
  shape?: 'almond' | 'round' | 'narrow';
  className?: string;
  style?: CSSProperties;
  title?: string;
}

const SHAPES = {
  almond: 'M8 60 C 48 2, 152 2, 192 60 C 152 118, 48 118, 8 60 Z',
  round: 'M14 60 C 30 8, 170 8, 186 60 C 170 112, 30 112, 14 60 Z',
  narrow: 'M6 60 C 56 20, 144 20, 194 60 C 144 100, 56 100, 6 60 Z',
};

export function Eye({ lookX, lookY, closed = 0, strain = 0, irisHue = 0, shape = 'almond', className = '', style, title }: EyeProps) {
  const uid = useId().replace(/:/g, '');
  const gazeStyle: CSSProperties =
    lookX !== undefined || lookY !== undefined
      ? { transform: `translate(${(lookX ?? 0) * 30}px, ${(lookY ?? 0) * 14}px)` }
      : { transform: 'translate(calc(var(--look-x, 0) * 30px), calc(var(--look-y, 0) * 14px))' };
  const lid = Math.min(1, Math.max(0, closed));
  const irisColor = `hsl(${irisHue} 100% 60%)`;
  const irisDeep = `hsl(${irisHue} 90% 28%)`;

  return (
    <svg viewBox="0 0 200 120" className={className} style={style} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <defs>
        <clipPath id={`eye-${uid}`}>
          <path d={SHAPES[shape]} />
        </clipPath>
        <radialGradient id={`sclera-${uid}`} cx="50%" cy="45%" r="60%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="75%" stopColor="#e9e6e4" />
          <stop offset="100%" stopColor="#bdb4b0" />
        </radialGradient>
        <radialGradient id={`iris-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="30%" stopColor={irisColor} />
          <stop offset="78%" stopColor={irisDeep} />
          <stop offset="100%" stopColor="#120405" />
        </radialGradient>
      </defs>
      <g clipPath={`url(#eye-${uid})`}>
        <rect width="200" height="120" fill={`url(#sclera-${uid})`} />
        {strain > 0 && (
          <g stroke="#d42a2a" strokeWidth="1.3" fill="none" strokeLinecap="round" opacity={Math.min(1, strain) * 0.85}>
            <path d="M10 60 C 30 55, 40 66, 58 58 S 70 62, 76 57" />
            <path d="M14 70 C 28 74, 40 68, 52 76" />
            <path d="M190 58 C 170 54, 162 66, 144 59 S 130 63, 124 57" />
            <path d="M186 70 C 172 75, 160 69, 148 77" />
            <path d="M40 40 C 48 46, 56 44, 64 50" />
          </g>
        )}
        <g style={{ ...gazeStyle, transition: 'transform 220ms cubic-bezier(.2,.7,.2,1)' }}>
          <circle cx="100" cy="60" r="36" fill={`url(#iris-${uid})`} />
          <circle cx="100" cy="60" r="36" fill="none" stroke="#000" strokeOpacity="0.45" strokeWidth="2.5" />
          <circle cx="100" cy="60" r="15" fill="#050507" />
          <circle cx="112" cy="47" r="6.5" fill="#fff" opacity="0.92" />
          <circle cx="90" cy="72" r="2.6" fill="#fff" opacity="0.5" />
        </g>
        {/* Eyelids */}
        <rect
          x="0"
          y="0"
          width="200"
          height="61"
          fill="#15171d"
          style={{ transformBox: 'fill-box', transformOrigin: 'top', transform: `scaleY(${lid})`, transition: 'transform 90ms ease-in' }}
        />
        <rect
          x="0"
          y="59"
          width="200"
          height="61"
          fill="#15171d"
          style={{ transformBox: 'fill-box', transformOrigin: 'bottom', transform: `scaleY(${lid})`, transition: 'transform 90ms ease-in' }}
        />
      </g>
      <path d={SHAPES[shape]} fill="none" stroke="#08090c" strokeWidth="4" />
    </svg>
  );
}
