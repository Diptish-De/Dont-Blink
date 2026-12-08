// Synthesised sound effects (Web Audio) — no audio files to download.
import { prefs } from './prefs.ts';

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (!prefs.get().soundOn) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Call from a user gesture so later sounds are allowed to play. */
export function unlockAudio(): void {
  audio();
}

function tone(freq: number, opts: { at?: number; dur?: number; type?: OscillatorType; gain?: number; slideTo?: number } = {}) {
  const ac = audio();
  if (!ac) return;
  const start = ac.currentTime + (opts.at ?? 0);
  const dur = opts.dur ?? 0.15;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, start);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, start + dur);
  const peak = (opts.gain ?? 0.25) * prefs.get().volume;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

function noiseBurst(dur = 0.25, gain = 0.2) {
  const ac = audio();
  if (!ac) return;
  const buffer = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 1800;
  const g = ac.createGain();
  g.gain.value = gain * prefs.get().volume;
  src.connect(filter).connect(g).connect(ac.destination);
  src.start();
}

export const sfx = {
  tick: () => tone(660, { dur: 0.09, type: 'square', gain: 0.12 }),
  go: () => {
    tone(880, { dur: 0.35, type: 'sawtooth', gain: 0.14 });
    tone(1320, { dur: 0.35, type: 'sine', gain: 0.1 });
  },
  heartbeat: () => {
    tone(60, { dur: 0.12, gain: 0.35, slideTo: 40 });
    tone(55, { at: 0.16, dur: 0.12, gain: 0.25, slideTo: 38 });
  },
  blink: () => {
    noiseBurst(0.3, 0.25);
    tone(300, { dur: 0.4, type: 'sawtooth', gain: 0.12, slideTo: 80 });
  },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, { at: i * 0.09, dur: 0.3, type: 'triangle', gain: 0.18 })),
  lose: () => {
    tone(220, { dur: 0.5, type: 'sawtooth', gain: 0.1, slideTo: 110 });
    tone(165, { at: 0.12, dur: 0.6, type: 'sine', gain: 0.15, slideTo: 82 });
  },
  found: () => [440, 660, 880].forEach((f, i) => tone(f, { at: i * 0.07, dur: 0.18, type: 'triangle', gain: 0.16 })),
  click: () => tone(1200, { dur: 0.03, type: 'square', gain: 0.05 }),
};
