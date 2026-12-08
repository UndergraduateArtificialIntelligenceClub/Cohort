-- Stickers stuck on a message, like iMessage: react with a sticker, then drag it where you want on the message,
-- make it bigger or smaller (within limits) and turn it, and everyone in the chat sees it there. Run after
-- 20261225100000_bug_reports.sql. Safe to run twice.
--
-- A stuck sticker is a sticker reaction (20261216110000_stickers.sql) with a place on the message, so everything
-- about reactions still holds: one per person per message, only while the chat is open (study_message_chat_open, in
-- the reactions table's own policies), seen by whoever can read the message, and live pings go out on any change
-- (20261221100000_live_pings.sql). A sticker reaction without a place shows as a chip under the message, as before.
--
--   sticker_x, sticker_y  The sticker's center, as a share of the message's width and height (0 to 1), so it stays
--                          on the same spot when the message is wider or narrower on another screen
--   sticker_size           How big, from 0.6 to 1.6 times the usual size
--   sticker_turn           Turned, in degrees, from -45 to 45
-- All four or none. Picking an emoji, or taking the reaction back, clears the place.

ALTER TABLE public.study_message_reactions
    ADD COLUMN IF NOT EXISTS sticker_x REAL,
    ADD COLUMN IF NOT EXISTS sticker_y REAL,
    ADD COLUMN IF NOT EXISTS sticker_size REAL,
    ADD COLUMN IF NOT EXISTS sticker_turn REAL;

ALTER TABLE public.study_message_reactions DROP CONSTRAINT IF EXISTS study_message_reactions_sticker_place;
-- num_nulls, since a NULL in a BETWEEN would pass a CHECK
ALTER TABLE public.study_message_reactions ADD CONSTRAINT study_message_reactions_sticker_place CHECK (
    num_nulls(sticker_x, sticker_y, sticker_size, sticker_turn) = 4
    OR (
        num_nulls(sticker_x, sticker_y, sticker_size, sticker_turn) = 0
        AND sticker_x BETWEEN 0 AND 1
        AND sticker_y BETWEEN 0 AND 1
        AND sticker_size BETWEEN 0.6 AND 1.6
        AND sticker_turn BETWEEN -45 AND 45
    )
);

-- Same as in 20261216110000_stickers.sql, plus: no sticker, no place
CREATE OR REPLACE FUNCTION public.study_message_reactions_sticker()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.emoji IS NOT NULL THEN
        NEW.sticker_id := NULL;
    ELSIF NEW.sticker_id IS NOT NULL
          AND (TG_OP = 'INSERT' OR NEW.sticker_id IS DISTINCT FROM OLD.sticker_id)
          AND NOT public.can_use_sticker(NEW.sticker_id) THEN
        RAISE EXCEPTION 'You can only react with your own or saved stickers.';
    END IF;
    IF NEW.sticker_id IS NULL THEN
        NEW.sticker_x := NULL;
        NEW.sticker_y := NULL;
        NEW.sticker_size := NULL;
        NEW.sticker_turn := NULL;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.study_message_reactions_sticker() FROM public, anon, authenticated;

GRANT INSERT (sticker_x, sticker_y, sticker_size, sticker_turn), UPDATE (sticker_x, sticker_y, sticker_size, sticker_turn)
    ON public.study_message_reactions TO authenticated;
