import type { MatchResult } from '#shared/game.ts';

const WIN_LINES = ['Eyes of steel.', 'Unblinking.', 'Ice-cold stare.', 'They flinched. You didn’t.', 'Certified statue.', 'Built different. Blinks never.'];
const LOSS_LINES = [
  'Your eyelids betrayed you.',
  'Bro forgot how to blink… then remembered.',
  'Blink and you lose. You blinked.',
  'The eyes have it. Not yours. This time.',
  'Hydrate. Then rematch.',
  'So close. Eyelids: 1, you: 0.',
];

function pick(lines: string[], seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return lines[h % lines.length]!;
}

export interface ResultCopy {
  outcome: 'win' | 'loss' | 'draw';
  badge: string;
  headline: string;
  detail: string;
}

export function resultCopy(result: MatchResult, myId: string): ResultCopy {
  const me = result.players.find((p) => p.userId === myId);
  const opp = result.players.find((p) => p.userId !== myId);
  const oppName = opp?.username ?? 'Your opponent';
  const outcome = me?.outcome ?? 'draw';

  if (outcome === 'draw') {
    return result.endReason === 'time-limit'
      ? { outcome, badge: 'Draw', headline: 'Nobody flinched.', detail: 'You both reached the time limit without blinking. Respect.' }
      : { outcome, badge: 'Draw', headline: 'Double blink.', detail: `You and ${oppName} blinked at the same instant. Nobody wins.` };
  }

  if (outcome === 'win') {
    const detail =
      result.endReason === 'forfeit'
        ? `${oppName} left the arena.`
        : result.endReason === 'disconnect'
          ? `${oppName}’s connection dropped.`
          : result.endReason === 'tracking-lost'
            ? `We lost track of ${oppName}’s face.`
            : `${oppName} blinked first.`;
    const headline = result.endReason === 'blink' ? pick(WIN_LINES, result.matchId) : 'Win by forfeit.';
    return { outcome, badge: 'Winner', headline, detail };
  }

  switch (result.endReason) {
    case 'tracking-lost':
      return { outcome, badge: 'Lost', headline: 'We lost your face.', detail: 'Your face left the frame for too long. Good light and a steady position help.' };
    case 'disconnect':
      return { outcome, badge: 'Lost', headline: 'Connection blinked.', detail: 'Your connection or camera dropped during the match.' };
    case 'forfeit':
      return { outcome, badge: 'Lost', headline: 'You left the arena.', detail: 'Leaving mid-match counts as a loss.' };
    default:
      return { outcome, badge: 'Lost', headline: pick(LOSS_LINES, result.matchId), detail: `${oppName} out-stared you.` };
  }
}
