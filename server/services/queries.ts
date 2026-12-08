// Read-side queries: leaderboards and match history. Everything here is
// computed from stored data — nothing is synthesised.
import { sql, type SQL } from 'drizzle-orm';
import type { EndReason, Outcome, RoomKind } from '#shared/game.ts';
import type { LeaderboardBoard, LeaderboardEntry, LeaderboardResponse, MatchSummary } from '#shared/api.ts';
import type { DB } from '../db/client.ts';

async function rows<T>(db: DB, query: SQL): Promise<T[]> {
  const res = (await db.execute(query)) as unknown as { rows: T[] };
  return res.rows;
}

interface BoardRow {
  id: string;
  username: string;
  avatar_hue: number;
  avatar_style: number;
  value: number;
  position: number;
}

export async function leaderboard(
  db: DB,
  opts: { board: LeaderboardBoard; viewerId: string | null; limit: number },
): Promise<LeaderboardResponse> {
  // Ties on the main value are broken by the other stat.
  const board =
    opts.board === 'wins'
      ? sql`SELECT u.id, u.username, u.avatar_hue, u.avatar_style, ps.wins AS value, ps.best_duration_ms AS tb
          FROM player_stats ps JOIN users u ON u.id = ps.user_id
          WHERE u.show_on_leaderboard AND ps.wins > 0`
      : sql`SELECT u.id, u.username, u.avatar_hue, u.avatar_style, ps.best_duration_ms AS value, ps.wins AS tb
          FROM player_stats ps JOIN users u ON u.id = ps.user_id
          WHERE u.show_on_leaderboard AND ps.best_duration_ms > 0`;

  const ranked = sql`WITH board AS (${board}),
    ranked AS (SELECT *, RANK() OVER (ORDER BY value DESC)::int AS position FROM board)`;
  const top = await rows<BoardRow>(
    db,
    sql`${ranked} SELECT * FROM ranked ORDER BY position ASC, tb DESC, username ASC LIMIT ${opts.limit}`,
  );
  const toEntry = (r: BoardRow): LeaderboardEntry => ({
    position: Number(r.position),
    username: r.username,
    avatar: { hue: r.avatar_hue, style: r.avatar_style },
    value: Number(r.value),
    isSelf: r.id === opts.viewerId,
  });
  const entries = top.map(toEntry);

  let self: LeaderboardEntry | null = null;
  if (opts.viewerId && !entries.some((e) => e.isSelf)) {
    const [mine] = await rows<BoardRow>(db, sql`${ranked} SELECT * FROM ranked WHERE id = ${opts.viewerId}`);
    if (mine) self = toEntry(mine);
  }
  return { board: opts.board, entries, self };
}

interface HistoryRow {
  id: string;
  kind: RoomKind;
  ended_at: string | Date;
  duration_ms: number;
  end_reason: EndReason;
  outcome: Outcome;
  opp_username: string | null;
  opp_hue: number | null;
  opp_style: number | null;
}

export async function recentMatches(db: DB, userId: string, limit = 10): Promise<MatchSummary[]> {
  const list = await rows<HistoryRow>(
    db,
    sql`SELECT m.id, m.kind, m.ended_at, m.duration_ms, m.end_reason, mp.outcome,
        ou.username AS opp_username, ou.avatar_hue AS opp_hue, ou.avatar_style AS opp_style
      FROM match_participants mp
      JOIN matches m ON m.id = mp.match_id
      LEFT JOIN match_participants op ON op.match_id = mp.match_id AND op.user_id <> mp.user_id
      LEFT JOIN users ou ON ou.id = op.user_id
      WHERE mp.user_id = ${userId}
      ORDER BY m.ended_at DESC
      LIMIT ${limit}`,
  );
  return list.map((r) => ({
    matchId: r.id,
    kind: r.kind,
    endedAt: new Date(r.ended_at).toISOString(),
    durationMs: r.duration_ms,
    endReason: r.end_reason,
    outcome: r.outcome,
    opponent: r.opp_username !== null ? { username: r.opp_username, avatar: { hue: r.opp_hue ?? 0, style: r.opp_style ?? 0 } } : null,
  }));
}
