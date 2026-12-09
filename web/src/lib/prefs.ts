// Device-local preferences (never sent to the server).
import { Store } from './store.ts';

export interface Prefs {
  /** The last name this browser played under, offered again next time. */
  playerName: string;
  soundOn: boolean;
  volume: number; // 0–1
  /** Send my camera video to my opponent (peer-to-peer). */
  shareVideo: boolean;
  cameraId: string | null;
  /** Best solo practice stare in ms (local only). */
  practiceBestMs: number;
}

const KEY = 'stareoff:prefs';
const DEFAULTS: Prefs = {
  playerName: '',
  soundOn: true,
  volume: 0.6,
  shareVideo: true,
  cameraId: null,
  practiceBestMs: 0,
};

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Prefs>) } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export const prefs = new Store<Prefs>(typeof localStorage === 'undefined' ? { ...DEFAULTS } : load());

prefs.subscribe(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs.get()));
  } catch {
    // storage full or disabled — preferences just won't persist
  }
});
