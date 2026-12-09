-- Tangerine, a calligraphy script, as an app font. Run after 20261227100000_chat_typing_unread_line.sql. Safe to
-- run twice. (It was 20261227100000_tangerine_app_font.sql, which clashed with that file's timestamp.)
--
-- App fonts are meant to stay easy to read at small sizes (20261217100000_app_fonts_floral.sql). Tangerine is the
-- one exception, asked for on purpose: whoever buys it chooses to see the whole app in a script. Only they see it,
-- like every app font. Its letters are about half as tall as other fonts' at the same size, so the app sizes it up
-- with font-size-adjust (`adjust` on its item in frontend/src/lib/shop.ts, same id), keeping the layout the same.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('app-font-tangerine', 'app_font', 300, NULL, 'rare', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
