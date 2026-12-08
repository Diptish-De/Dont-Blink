// Database schema (PostgreSQL). Migrations are generated from this file with
// `pnpm db:generate` and applied automatically on server start.
import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/** Every player is a user row; guests are users without credentials. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    username: text('username').notNull(),
    usernameLower: text('username_lower').notNull(),
    /** Lower-cased. Null for guests. */
    email: text('email'),
    /** scrypt hash; null for guests. */
    passwordHash: text('password_hash'),
    isGuest: boolean('is_guest').notNull().default(true),
    avatarHue: integer('avatar_hue').notNull(),
    avatarStyle: integer('avatar_style').notNull(),
    showOnLeaderboard: boolean('show_on_leaderboard').notNull().default(true),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_username_lower_unique').on(t.usernameLower),
    uniqueIndex('users_email_unique').on(t.email),
  ],
);

/** Server-side sessions. `id` is the SHA-256 of the cookie token; the token itself is never stored. */
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** Denormalised per-player totals, updated in the same transaction as each match result. */
export const playerStats = pgTable(
  'player_stats',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    wins: integer('wins').notNull().default(0),
    losses: integer('losses').notNull().default(0),
    draws: integer('draws').notNull().default(0),
    matches: integer('matches').notNull().default(0),
    currentStreak: integer('current_streak').notNull().default(0),
    bestStreak: integer('best_streak').notNull().default(0),
    bestDurationMs: integer('best_duration_ms').notNull().default(0),
    totalStareMs: integer('total_stare_ms').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('player_stats_wins_idx').on(t.wins),
    index('player_stats_best_duration_idx').on(t.bestDurationMs),
  ],
);

/** Audit record of every room (live room state itself is held in memory by the server). */
export const rooms = pgTable(
  'rooms',
  {
    id: uuid('id').primaryKey(),
    code: text('code').notNull(),
    kind: text('kind', { enum: ['quick', 'private'] }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [index('rooms_code_idx').on(t.code)],
);

export const matches = pgTable(
  'matches',
  {
    id: uuid('id').primaryKey(),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'set null' }),
    kind: text('kind', { enum: ['quick', 'private'] }).notNull(),
    endReason: text('end_reason', {
      enum: ['blink', 'double-blink', 'tracking-lost', 'disconnect', 'forfeit', 'time-limit'],
    }).notNull(),
    winnerId: uuid('winner_id').references(() => users.id, { onDelete: 'set null' }),
    durationMs: integer('duration_ms').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('matches_ended_at_idx').on(t.endedAt)],
);

export const matchParticipants = pgTable(
  'match_participants',
  {
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    outcome: text('outcome', { enum: ['win', 'loss', 'draw'] }).notNull(),
    /** Server-estimated blink time (ms after start) if this player blinked. */
    blinkAtMs: integer('blink_at_ms'),
    /** Eyes-open time credited to this player, when the match counts as a stare. */
    stareMs: integer('stare_ms'),
    /** Detector confidence reported with the blink, if any. */
    blinkConfidence: integer('blink_confidence'),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.userId] }), index('match_participants_user_idx').on(t.userId)],
);
