-- Removes the Tier 2 map lookup, which the site no longer uses (the map now holds
-- only well-tagged artists; see README, "Monthly artist sync"). Run once in the
-- Supabase SQL Editor after the site without Tier 2 is deployed. Safe to run more
-- than once. The Tier 2 rows themselves are removed by the next sync's upload.

DROP FUNCTION IF EXISTS public.get_tier2_in_box(float, float, float, float, int);
DROP INDEX IF EXISTS public.idx_bands_tier2_point;
DROP INDEX IF EXISTS public.idx_bands_tier_xy;
