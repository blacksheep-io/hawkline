# Published squadron standings

XP, credits, unlocks and sortie history belong to the local pilot save on each device. The **Profile → Leaderboard** screen optionally reads a hosted table. The WebSocket server tracks match state in memory. Publishing verified scores is an operator action in this edition.

Apply the migrations in `supabase/migrations` in order. On an installation already using migration 001, apply 002. It preserves existing rows for review and adds `verified_at`. An operator can populate this timestamp for scores verified against a trusted match record. Unreviewed rows stay out of the public rankings. Browsers receive the public columns of published standings and have read-only permissions on the table.

To enable the feed, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the project's Data API URL and publishable key (or legacy anon key) before building the web edition. The standalone file embeds empty configuration and operates offline. Vite checks the key type before development or release builds. Keep all privileged keys exclusively in backend infrastructure. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

For database verification, run `supabase/tests/standing_permissions.sql` on a temporary migrated database. The checks cover table privileges, column read access and visibility of both published and unpublished fixtures. The transaction rolls back its fixtures.
