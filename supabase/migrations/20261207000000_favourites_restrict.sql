-- Keep users' favourites when the map is rebuilt.
--
-- favourites.band_id used ON DELETE CASCADE, so when upload_to_supabase.py removed a
-- band that dropped out of the map, every user's star for it was silently deleted.
-- RESTRICT makes such a delete fail instead; the upload script now skips starred bands.
DO $$
DECLARE
    fk_name text;
BEGIN
    SELECT con.conname INTO fk_name
    FROM pg_constraint AS con
    WHERE con.conrelid = 'public.favourites'::regclass
      AND con.contype = 'f'
      AND con.confrelid = 'public.bands'::regclass;
    IF fk_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.favourites DROP CONSTRAINT %I', fk_name);
    END IF;
END
$$;

ALTER TABLE public.favourites
    ADD CONSTRAINT favourites_band_id_fkey
    FOREIGN KEY (band_id) REFERENCES public.bands (id) ON DELETE RESTRICT;
