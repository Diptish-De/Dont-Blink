ALTER TABLE "friendships" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "oauth_accounts" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_achievements" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "friendships" CASCADE;--> statement-breakpoint
DROP TABLE "oauth_accounts" CASCADE;--> statement-breakpoint
DROP TABLE "user_achievements" CASCADE;--> statement-breakpoint
DROP INDEX "player_stats_streak_idx";--> statement-breakpoint
DROP INDEX "users_rating_idx";--> statement-breakpoint
ALTER TABLE "match_participants" DROP COLUMN "rating_before";--> statement-breakpoint
ALTER TABLE "match_participants" DROP COLUMN "rating_after";--> statement-breakpoint
ALTER TABLE "matches" DROP COLUMN "ranked";--> statement-breakpoint
ALTER TABLE "player_stats" DROP COLUMN "ranked_matches";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "rating";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "profile_visibility";