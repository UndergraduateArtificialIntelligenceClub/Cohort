import { useEffect, useSyncExternalStore } from "react";
import { BADGES, setBalance, type Badge, type BadgeKey } from "./coins";
import { supabase, supabaseConfigured } from "./supabase";
import { pinOf, refreshTheme } from "./theme";

// The shop: app themes, app fonts, avatar frames, name colors and titles, bought with coins
// (lib/coins.ts). No UI here; pages/Rewards.tsx draws it. Prices, and which badge unlocks an item, are in the
// database (shop_items in supabase/migrations/20261216130000_coins_quests_badges.sql, same ids as ITEMS); what
// each item looks like is here, in public/skins/<name>.css (a theme), pages/shop-looks.css (its shop card) and index.css
// (.frame-*, .name-*).
//
// Rarity, limited-time drops and earned-only items are in the database too (shop_items' rarity, sold_from,
// sold_until and earned_only, in 20261218100000_rarity_drops_display_names.sql); a drop's name and banner are DROPS
// here. Everything is bought with coins people earn: nothing is sold for money and nothing is random.
//
// Theme and app font are only for you. Frame, name color, title and pinned badges show to the people you share an
// active chat with (conversation_flair()), next to your first name.
//
// Every item's price comes from its rarity (public.rarity_price() in 20270103110000_price_by_rarity_trim_shop.sql):
// Common 100, Uncommon 200, Rare 400, Epic 600, Legendary 900, Mythical 1200, and earned-only items are free. That
// migration also took out name fonts, confetti and the Ring, Stitched and Double frames; the database still has
// their 'font' and 'confetti' kinds for older copies of the app, with nothing in them.

export type ItemKind = "theme" | "app_font" | "frame" | "name_color" | "title";

export const KINDS: { kind: ItemKind; label: string; blurb: string }[] = [
  { kind: "theme", label: "Themes", blurb: "Reskin the whole app. Only you see it." },
  { kind: "app_font", label: "App fonts", blurb: "Change the whole app's font. Only you see it." },
  { kind: "frame", label: "Frames", blurb: "A ring around your picture in chats." },
  { kind: "name_color", label: "Name colors", blurb: "Your name in chats and on your profile." },
  { kind: "title", label: "Titles", blurb: "A line under your name." },
];

export type Item = {
  id: string;
  kind: ItemKind;
  name: string;
  // theme: [page, surface, accent, second accent] for the swatch. app_font: the CSS font-family.
  // title: the words.
  swatch?: string[];
  // A theme with a pattern rather than flat colors (its shop card shows the pattern, .theme-mock.is-<pattern>)
  pattern?: "floral" | "snowfall" | "stardust" | "chrome" | "heavenly" | "storm" | "batflock" | "firstlove" | "westlake" | "arcane" | "readingroom" | "darkroom" | "aurora" | "moonstone" | "shirayuki" | "obsidian" | "sincerely" | "nocturne" | "peace";
  // Part of a limited-time drop (DROPS). When it's on sale is in the database.
  drop?: DropId;
  family?: string;
  // Google Fonts family to load before showing a font
  load?: string;
  // An app font whose letters are much smaller than usual at the same size (Tangerine): the
  // font-size-adjust that brings its lowercase up to a normal height, so text isn't tiny and the layout doesn't change
  adjust?: number;
  // No longer sold (its sold_until has passed): only shown to people who already own it
  retired?: boolean;
  // Comes with the secret badge: never listed in the shop to anyone who doesn't own it, and not named in the app
  // until it's earned
  secret?: boolean;
  text?: string;
};

export const ITEMS: Item[] = [
  { id: "theme-matcha", kind: "theme", name: "Matcha", swatch: ["#f3f5ec", "#ffffff", "#4d7c0f", "#a3c45a"] },
  { id: "theme-ocean", kind: "theme", name: "Ocean", swatch: ["#eef4f8", "#ffffff", "#0b6aa2", "#5bb4e5"] },
  { id: "theme-sakura", kind: "theme", name: "Sakura", swatch: ["#fbf1f3", "#ffffff", "#be3a62", "#f4a6bd"] },
  { id: "theme-lavender", kind: "theme", name: "Lavender", swatch: ["#f4f2fb", "#ffffff", "#6d4fc2", "#b6a4f0"] },
  { id: "theme-sunset", kind: "theme", name: "Sunset", swatch: ["#fdf3ec", "#ffffff", "#c2410c", "#f6a55e"] },
  // Gilded (theme-gold) was taken out in 20270103100000_shop_rarity_tiers.sql
  { id: "theme-floral", kind: "theme", name: "Floral", swatch: ["#f3f5f7", "#ffffff", "#1b6c86", "#9aa4af"], pattern: "floral" },
  { id: "theme-snowfall", kind: "theme", name: "Snowfall", swatch: ["#f1f6fb", "#ffffff", "#1d5f99", "#8fc3ee"], pattern: "snowfall", drop: "finals-2026" },
  // Dark only, whatever the account menu says (PINNED in lib/theme.ts), and it glints as the page moves
  // (components/StardustShine.tsx)
  // Light only (PINNED in lib/theme.ts)
  { id: "theme-chrome", kind: "theme", name: "Chrome", swatch: ["#d3d7dc", "#fbfcfd", "#15181c", "#9aa2ac"], pattern: "chrome" },
  // Light only (PINNED in lib/theme.ts): a painted dawn sky, art from frontend/scripts/make-heavenly.py
  { id: "theme-heavenly", kind: "theme", name: "Heavenly", swatch: ["#ece6f2", "#fffcfd", "#43357a", "#f0a6c8"], pattern: "heavenly" },
  { id: "theme-stardust", kind: "theme", name: "Stardust", swatch: ["#05060c", "#0c0e19", "#aebcff", "#dfe4f0"], pattern: "stardust" },
  // Dark only (PINNED in lib/theme.ts): thunderclouds, and lightning that strikes now and then and onto big ticks
  // (components/StormWeather.tsx)
  { id: "theme-storm", kind: "theme", name: "Storm", swatch: ["#040a0c", "#0a1519", "#74e4f4", "#1f5d69"], pattern: "storm" },
  // Dark only (PINNED in lib/theme.ts), and every 30 to 60 seconds a flock of bats flies across behind the page
  // (components/BatFlockSky.tsx)
  { id: "theme-batflock", kind: "theme", name: "Bat Flock", swatch: ["#07050d", "#100b1a", "#cfaaff", "#7d32f2"], pattern: "batflock" },
  // The low sun breaking into gold on the sea, always moving behind the page (components/FirstLoveSky.tsx). It
  // follows the light/dark switch: golden hour in light mode, dusk in dark mode.
  { id: "theme-firstlove", kind: "theme", name: "First Love", swatch: ["#f6e8d8", "#fffaf3", "#963514", "#e7a35a"], pattern: "firstlove" },
  // Light only (PINNED in lib/theme.ts): a misty lake in the rain, painted like a Chinese ink landscape, art from
  // frontend/scripts/make-westlake.py. Still, nothing moves.
  { id: "theme-westlake", kind: "theme", name: "West Lake", swatch: ["#e6ebe7", "#fbfcf9", "#1c4a3b", "#8fc0a2"], pattern: "westlake" },
  // Dark only (PINNED in lib/theme.ts): the darkest navy, marbled with cracked veins of arcane blue that light pulses
  // through all the time, and a surge of it out from every big tick (components/ArcaneSky.tsx). No pure black or
  // white anywhere: the darkest it gets is navy, the lightest a pale lavender.
  { id: "theme-arcane", kind: "theme", name: "Arcane", swatch: ["#05060f", "#0c0d24", "#bcc1ff", "#3a3fc0"], pattern: "arcane" },
  // Dark only (PINNED in lib/theme.ts): a library after dark, shelves of old books and a green glass lamp hanging over
  // them, art from frontend/scripts/make-readingroom.py. Still, nothing moves.
  { id: "theme-readingroom", kind: "theme", name: "Reading Room", swatch: ["#0d1512", "#15201b", "#e0b96a", "#2a6147"], pattern: "readingroom" },
  // Dark only (PINNED in lib/theme.ts): a darkroom under the red safelight, prints drying on a line, art from
  // frontend/scripts/make-darkroom.py. Still, except that a ticked deadline "develops" (public/skins/darkroom.css).
  { id: "theme-darkroom", kind: "theme", name: "Darkroom", swatch: ["#140708", "#1e0d0e", "#ff8a72", "#b52e1c"], pattern: "darkroom" },
  // Dark only (PINNED in lib/theme.ts): northern lights over a snowy mountain and a frozen lake, still until you
  // scroll or tick something, which sways them or sends light along them (components/AuroraSky.tsx)
  { id: "theme-aurora", kind: "theme", name: "Aurora", swatch: ["#040c0d", "#0a1719", "#7ff3c8", "#1f6f5c"], pattern: "aurora" },
  // Dark only (PINNED in lib/theme.ts): slabs of faceted moonstone crystal set in black under a moon, still until you
  // scroll, point or tick something, which turns the stone like a gem in your hand or sends a glint across it
  // (components/MoonstoneSky.tsx). No pure black or white: the darkest is a blue-black, the lightest an icy white.
  { id: "theme-moonstone", kind: "theme", name: "Moonstone", swatch: ["#05070b", "#0b0f16", "#e9f1ff", "#4a6386"], pattern: "moonstone" },
  // Dark only (PINNED in lib/theme.ts): an ethereal winter night over fractured ice crystal, a veil of ice fabric and
  // ribbons of silk drifting through it and snow hanging in the air, still until you scroll or tick something, which
  // sets the snow falling and the veil and ribbons rippling until they come to rest again
  // (components/ShirayukiSky.tsx). No pure black or white: the darkest is a blue black.
  { id: "theme-shirayuki", kind: "theme", name: "Shirayuki", swatch: ["#050a17", "#0a1426", "#eef7ff", "#3d78c9"], pattern: "shirayuki" },
  // Dark only (PINNED in lib/theme.ts): violet-black crystal, fractured, glittering silver only where a studio light
  // falls on it, like the "Black Edition" weapon wraps. Still until you scroll, point or tick something, which sweeps
  // the light and its glitter across it (components/ObsidianSky.tsx). No pure black or white: the darkest is a violet
  // black, the lightest a silver white.
  { id: "theme-obsidian", kind: "theme", name: "Obsidian", swatch: ["#07070a", "#0e0d12", "#edecf2", "#3e3c48"], pattern: "obsidian" },
  // Light only (PINNED in lib/theme.ts): clear, shallow water on a bright day, painted like an anime background.
  // Clouds lie on it, petals float by and the sun's net of light shimmers on the pebbles, all the time; a tick sends
  // rings out from the checkmark (components/SincerelySky.tsx). Panels are letter paper, buttons the indigo of a
  // uniform jacket, today a red wax seal.
  { id: "theme-sincerely", kind: "theme", name: "Sincerely", swatch: ["#dff1f3", "#fffdf9", "#3b4691", "#7bbfd5"], pattern: "sincerely" },
  // Dark only (PINNED in lib/theme.ts): downtown at night from the pavement, looking straight up, in black and
  // white, from a photo: dark towers running to one point overhead, a few floors lit, a moon behind broken cloud.
  // A real scene with a camera in it, still until you scroll, point or tick something: scrolling walks the camera a
  // few steps and pushes the cloud along, a tick switches on a ring of windows (components/NocturneSky.tsx).
  { id: "theme-nocturne", kind: "theme", name: "Nocturne", swatch: ["#050506", "#0b0b0e", "#e9ebf0", "#3c3d45"], pattern: "nocturne" },
  // Dark only (PINNED in lib/theme.ts): someone asleep in a wide meadow under a heavy sky, in black and white like a
  // page of manga, art from frontend/scripts/make-peace.py. Everything on top is black, white and grey. Still, except
  // that a ticked deadline gets a breath of light across its row (public/skins/peace.css).
  { id: "theme-peace", kind: "theme", name: "Peace", swatch: ["#0a0a0a", "#101010", "#ffffff", "#8a8a8a"], pattern: "peace" },

  // App fonts: ones that stay easy to read in a calendar and a chat at small sizes, and each one should look
  // clearly different from Geist and from the others. Tangerine, a calligraphy script, is the one exception, by
  // choice (20261228100000_tangerine_app_font.sql); it's sized up with `adjust`.
  { id: "app-font-nunito", kind: "app_font", name: "Nunito", family: "'Nunito', system-ui, sans-serif", load: "Nunito:wght@400..800" },
  { id: "app-font-playpen", kind: "app_font", name: "Playpen Sans", family: "'Playpen Sans', system-ui, sans-serif", load: "Playpen+Sans:wght@400..700" },
  { id: "app-font-literata", kind: "app_font", name: "Literata", family: "'Literata', Georgia, serif", load: "Literata:opsz,wght@7..72,400..700" },
  { id: "app-font-grotesk", kind: "app_font", name: "Space Grotesk", family: "'Space Grotesk', system-ui, sans-serif", load: "Space+Grotesk:wght@400..700" },
  { id: "app-font-tangerine", kind: "app_font", name: "Tangerine", family: "'Tangerine', cursive", load: "Tangerine:wght@400;700", adjust: 0.46 },
  { id: "app-font-atkinson", kind: "app_font", name: "Atkinson Hyperlegible", family: "'Atkinson Hyperlegible Next', 'Atkinson Hyperlegible', system-ui, sans-serif", load: "Atkinson+Hyperlegible+Next:wght@400..700" },
  // Stopped being sold in 20261224100000_app_font_refresh.sql (they looked like Geist); owners keep them
  { id: "app-font-inter", kind: "app_font", name: "Inter", family: "'Inter', system-ui, sans-serif", load: "Inter:wght@400..700", retired: true },
  { id: "app-font-plex", kind: "app_font", name: "IBM Plex Sans", family: "'IBM Plex Sans', system-ui, sans-serif", load: "IBM+Plex+Sans:wght@400;500;600;700", retired: true },

  { id: "frame-glow", kind: "frame", name: "Glow" },
  { id: "frame-gold", kind: "frame", name: "Gold" },
  { id: "frame-flame", kind: "frame", name: "Flame" },
  { id: "frame-rainbow", kind: "frame", name: "Prism" },
  { id: "frame-orbit", kind: "frame", name: "Orbit" },
  { id: "frame-frost", kind: "frame", name: "Frost", drop: "finals-2026" },
  { id: "frame-laurel", kind: "frame", name: "Laurel" },

  { id: "name-coral", kind: "name_color", name: "Coral" },
  { id: "name-ocean", kind: "name_color", name: "Ocean" },
  { id: "name-violet", kind: "name_color", name: "Violet" },
  { id: "name-gold", kind: "name_color", name: "Gold" },
  { id: "name-mint", kind: "name_color", name: "Mint" },
  { id: "name-aurora", kind: "name_color", name: "Aurora" },
  { id: "name-holo", kind: "name_color", name: "Holo" },
  // The secret badge's reward (20261231110000_secret_glitch_name.sql): letters corrupt into green 0s and 1s
  // (components/BinaryName.tsx). It was called Aura at first; only its name changed, so the id stays.
  { id: "name-glitch", kind: "name_color", name: "Matrix", secret: true },

  { id: "title-locked-in", kind: "title", name: "Locked in", text: "Locked in" },
  { id: "title-night-owl", kind: "title", name: "Night owl", text: "Night owl" },
  { id: "title-main-character", kind: "title", name: "Main character", text: "Main character" },
  { id: "title-certified-cooked", kind: "title", name: "Certified cooked", text: "Certified cooked" },
  { id: "title-syllabus-whisperer", kind: "title", name: "Syllabus whisperer", text: "Syllabus whisperer" },
  { id: "title-group-chat-mvp", kind: "title", name: "Group chat MVP", text: "Group chat MVP" },
  { id: "title-pro-procrastinator", kind: "title", name: "Pro procrastinator", text: "Professional procrastinator" },
  { id: "title-early-bird", kind: "title", name: "Early bird", text: "Early bird" },
  { id: "title-deadline-slayer", kind: "title", name: "Deadline slayer", text: "Deadline slayer" },
  { id: "title-sticker-artist", kind: "title", name: "Sticker artist", text: "Sticker artist" },
  { id: "title-unstoppable", kind: "title", name: "Unstoppable", text: "Unstoppable" },
  { id: "title-streak-legend", kind: "title", name: "Streak legend", text: "Streak legend" },
  { id: "title-finals-szn", kind: "title", name: "Finals szn", text: "Finals szn '26", drop: "finals-2026" },
  // The Questor badge's reward (quests-10), in place of the Sparkles confetti
  { id: "title-side-quest", kind: "title", name: "Side quest enjoyer", text: "Side quest enjoyer" },
];

export const itemById = (id: string | null | undefined) => (id ? ITEMS.find((i) => i.id === id) : undefined);

// ---------- Rarity and drops ----------

// Lowest to highest. Uncommon and Mythical came in 20270103100000_shop_rarity_tiers.sql. Still only a label: it
// never changes what an item does, and the database's shop_items_rarity_check lists the same six.
export const RARITIES = ["common", "uncommon", "rare", "epic", "legendary", "mythical"] as const;
export type Rarity = (typeof RARITIES)[number];

export const RARITY_LABEL: Record<Rarity, string> = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  epic: "Epic",
  legendary: "Legendary",
  mythical: "Mythical",
};

// Limited-time drops: a name and a line for the banner (the .drop-<id> class in index.css). Which items, and until
// when, is in the database. Add the next one here and in a migration, before it starts.
export type DropId = "finals-2026";

export const DROPS: Record<DropId, { name: string; blurb: string }> = {
  "finals-2026": { name: "Finals season", blurb: "Snow for the last stretch of Fall 2026. Gone when the year ends." },
};

export type Price = {
  id: string;
  kind: ItemKind;
  price: number;
  needs_badge: string | null;
  rarity: Rarity;
  sold_from: string | null;
  sold_until: string | null;
  earned_only: boolean;
};

// Whether an item can be bought right now, by its sale window
export type Sale = "always" | "live" | "soon" | "ended";

export function saleOf(price: Price, now = Date.now()): Sale {
  if (price.sold_from && now < Date.parse(price.sold_from)) return "soon";
  if (price.sold_until && now >= Date.parse(price.sold_until)) return "ended";
  return price.sold_until || price.sold_from ? "live" : "always";
}

// "3 days left" for a live drop, or "3d left" on a shop card where there's little room
export function timeLeft(until: string, now = Date.now(), short = false): string {
  const ms = Date.parse(until) - now;
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 48) return short ? `${Math.floor(hours / 24)}d left` : `${Math.floor(hours / 24)} days left`;
  if (hours >= 1) return short ? `${hours}h left` : `${hours} hour${hours === 1 ? "" : "s"} left`;
  return "Ending soon";
}

export type Look = {
  theme: string | null;
  app_font: string | null;
  frame: string | null;
  name_color: string | null;
  title: string | null;
  pinned_badges: string[];
};

export const DEFAULT_LOOK: Look = {
  theme: null, app_font: null, frame: null, name_color: null, title: null, pinned_badges: [],
};

// ---------- My look, shared by the whole app ----------

// Keys index.html's first script reads too
const SKIN_KEY = "cohort:skin";
const PIN_KEY = "cohort:skin-pin";
let look: Look | null = null;
const listeners = new Set<() => void>();

// Another login on this tab: forget the last person's look and theme
let lookUser: string | undefined;
if (supabaseConfigured) {
  supabase.auth.onAuthStateChange((_event, session) => {
    const id = session?.user.id;
    if (id === lookUser) return;
    const changed = lookUser !== undefined;
    lookUser = id;
    if (!changed) return;
    setTimeout(() => {
      look = null;
      applySkin(null);
      applyAppFont(null);
      listeners.forEach((l) => l());
      if (id) loadLook().catch(() => {});
    }, 0);
  });
}

function setLook(next: Look) {
  look = next;
  // Something being tried on in the shop stays on until it's taken off (endTryOn)
  applySkin(trying?.kind === "theme" ? trying.id : next.theme, trying?.kind !== "theme");
  applyAppFont(trying?.kind === "app_font" ? trying.id : next.app_font, trying?.kind !== "app_font");
  listeners.forEach((l) => l());
}

// The theme goes on <html data-skin>, and its rules are its own stylesheet, public/skins/<name>.css, fetched only
// when someone puts it on or tries it, so the shop can sell any number of themes without the app getting heavier for
// anyone. The new one's stylesheet loads first and only then does the page switch to it, so it never shows half-done:
// the old theme stays on until then. Remembered on this device (with its mode, if it's pinned to one) so index.html's
// script paints the next load in it straight away.
export function applySkin(theme: string | null, remember = true) {
  const skin = theme?.replace(/^theme-/, "") ?? "";
  showSkin(skin);
  if (!remember) return;
  try {
    if (skin) localStorage.setItem(SKIN_KEY, skin);
    else localStorage.removeItem(SKIN_KEY);
    const pin = skin ? pinOf(skin) : null;
    if (pin) localStorage.setItem(PIN_KEY, pin);
    else localStorage.removeItem(PIN_KEY);
  } catch {
    // Storage blocked: the theme still applies once the look loads
  }
}

const SKIN_LINK = "skin-css";
const skinHref = (skin: string) => `/skins/${skin}.css`;
// Bumped by every switch, so a slow stylesheet that's been switched away from is dropped when it arrives
let skinSwitch = 0;

function showSkin(skin: string) {
  const current = ++skinSwitch;
  const root = document.documentElement;
  const old = document.getElementById(SKIN_LINK) as HTMLLinkElement | null;
  const put = () => {
    if (skin) root.dataset.skin = skin;
    else delete root.dataset.skin;
    // Stardust is dark only and Chrome light only (PINNED in lib/theme.ts)
    refreshTheme();
  };
  if (!skin) {
    old?.remove();
    put();
    return;
  }
  // Already on (index.html's script put the saved one on)
  if (old?.dataset.skin === skin) {
    put();
    return;
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = skinHref(skin);
  link.dataset.skin = skin;
  const loaded = () => {
    if (current !== skinSwitch) {
      link.remove();
      return;
    }
    old?.remove();
    link.id = SKIN_LINK;
    put();
  };
  link.addEventListener("load", loaded);
  // A theme whose file is missing just shows the plain look, like before it had one
  link.addEventListener("error", loaded);
  // Where index.html's script puts it: after the app's stylesheet, so a theme wins its ties with it, and before the
  // pages' own (loaded later), as it always has
  const anchor = old ?? document.getElementById("boot");
  if (anchor) anchor.after(link);
  else document.head.append(link);
}

// Fetch a theme's stylesheet ahead of time (pointing at it in the shop), so Try puts it on at once
const preloaded = new Set<string>();
export function preloadSkin(theme: string) {
  const href = skinHref(theme.replace(/^theme-/, ""));
  if (preloaded.has(href)) return;
  preloaded.add(href);
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "style";
  link.href = href;
  document.head.append(link);
}

export function applySavedSkin() {
  try {
    // index.html's script already put it on, stylesheet and all; this catches up the mode and the saved pin
    const skin = localStorage.getItem(SKIN_KEY);
    if (skin) applySkin(skin);
    else refreshTheme();
    applyAppFont(localStorage.getItem(APP_FONT_KEY), false);
  } catch {
    // Storage blocked
  }
}

// The app font goes in place of Geist for headings and text (the --font-body and --font-heading tokens), set on
// <html> so it wins over index.css.
const APP_FONT_KEY = "cohort:app-font";

export function applyAppFont(id: string | null, remember = true) {
  const item = itemById(id);
  const root = document.documentElement.style;
  if (item?.kind === "app_font" && item.family) {
    loadFont(item);
    root.setProperty("--font-body", item.family);
    root.setProperty("--font-heading", item.family);
    if (item.adjust) root.setProperty("font-size-adjust", String(item.adjust));
    else root.removeProperty("font-size-adjust");
  } else {
    root.removeProperty("--font-body");
    root.removeProperty("--font-heading");
    root.removeProperty("font-size-adjust");
  }
  if (!remember) return;
  try {
    if (item) localStorage.setItem(APP_FONT_KEY, item.id);
    else localStorage.removeItem(APP_FONT_KEY);
  } catch {
    // Storage blocked: it still applies once the look loads
  }
}

export async function loadLook(): Promise<Look> {
  if (!supabaseConfigured) return DEFAULT_LOOK;
  let { data, error } = await supabase
    .from("equipped_items")
    .select("theme, app_font, frame, name_color, title, pinned_badges")
    .maybeSingle();
  // Before 20261217100000_app_fonts_floral.sql has run there's no app_font column: load the rest
  if (error?.code === "42703") {
    ({ data, error } = await supabase
      .from("equipped_items")
      .select("theme, frame, name_color, title, pinned_badges")
      .maybeSingle());
  }
  if (error) throw new Error(`Couldn't load your look: ${error.message}`);
  const loaded = { ...DEFAULT_LOOK, ...(data ?? {}) } as Look;
  setLook(loaded);
  return loaded;
}

export function useLook(): Look | null {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => look,
  );
  useEffect(() => {
    if (look === null) loadLook().catch(() => {});
  }, []);
  return value;
}

// ---------- Trying something on in the shop ----------
// Try puts an item on for a look before buying, on this screen only: a theme or app font changes the whole app
// (nothing is saved, so a reload or leaving the shop puts yours back), and a frame, name color or title
// shows in the shop's "How classmates see you" card. Nobody else ever sees something being tried. pages/Rewards.tsx
// takes it off when the Shop tab is left.

let trying: Item | null = null;
const tryListeners = new Set<() => void>();

export function tryOn(item: Item | null) {
  trying = item;
  if (item?.kind === "theme") applySkin(item.id, false);
  else applySkin(look ? look.theme : savedSkin(), false);
  if (item?.kind === "app_font") applyAppFont(item.id, false);
  else applyAppFont(look ? look.app_font : savedAppFont(), false);
  tryListeners.forEach((l) => l());
}

export const endTryOn = () => {
  if (trying) tryOn(null);
};

export function useTrying(): Item | null {
  return useSyncExternalStore(
    (l) => {
      tryListeners.add(l);
      return () => tryListeners.delete(l);
    },
    () => trying,
  );
}

function savedSkin(): string | null {
  try {
    const skin = localStorage.getItem(SKIN_KEY);
    return skin ? `theme-${skin}` : null;
  } catch {
    return null;
  }
}

function savedAppFont(): string | null {
  try {
    return localStorage.getItem(APP_FONT_KEY);
  } catch {
    return null;
  }
}

// ---------- The shop ----------

// The ids of everything I own
export async function loadOwned(): Promise<Set<string>> {
  const { data, error } = await supabase.from("owned_items").select("item_id");
  if (error) throw new Error(`Couldn't load your items: ${error.message}`);
  return new Set((data as { item_id: string }[]).map((o) => o.item_id));
}

export async function loadShop(): Promise<{ prices: Price[]; owned: Set<string> }> {
  const ownedQuery = loadOwned();
  // Awaited below; this only keeps a failure from being reported twice if the prices fail first
  ownedQuery.catch(() => {});
  let prices = await supabase.from("shop_items").select("id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only");
  // Before 20261218100000_rarity_drops_display_names.sql has run: everything is common and always for sale
  if (prices.error?.code === "42703") {
    prices = await supabase.from("shop_items").select("id, kind, price, needs_badge");
    if (prices.data) {
      prices.data = (prices.data as Price[]).map((p) => ({ ...p, rarity: "common", sold_from: null, sold_until: null, earned_only: false }));
    }
  }
  if (prices.error) throw new Error(`Couldn't load the shop: ${prices.error.message}`);
  return { prices: prices.data as Price[], owned: await ownedQuery };
}

export async function buyItem(id: string): Promise<void> {
  const { data, error } = await supabase.rpc("buy_item", { p_item: id });
  if (error) throw new Error(error.message);
  setBalance(data as number);
}

export async function equipItem(kind: ItemKind, id: string | null): Promise<void> {
  const before = look ?? DEFAULT_LOOK;
  // Wearing (or taking off) something of the kind being tried on beats the try: what you wear is what you see,
  // instead of the tried item staying on top until Take off. A try of another kind stays on.
  if (trying?.kind === kind) {
    trying = null;
    tryListeners.forEach((l) => l());
  }
  // Shown at once; put back if saving fails
  setLook({ ...before, [kind]: id });
  const { error } = await supabase.rpc("equip_item", { p_kind: kind, p_item: id });
  if (error) {
    setLook(before);
    throw new Error(error.message);
  }
}

export async function pinBadges(badges: string[]): Promise<void> {
  const before = look ?? DEFAULT_LOOK;
  setLook({ ...before, pinned_badges: badges });
  const { error } = await supabase.rpc("pin_badges", { p_badges: badges });
  if (error) {
    setLook(before);
    throw new Error(error.message);
  }
}

// ---------- Fonts ----------

const loadedFonts = new Set<string>();

// Add a Google Fonts stylesheet for an app font the first time it's shown (the security policy already allows
// fonts.googleapis.com and fonts.gstatic.com, for the app's own font)
export function loadFont(item: Item | undefined) {
  if (!item?.load || loadedFonts.has(item.load)) return;
  loadedFonts.add(item.load);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?family=${item.load}&display=swap`;
  document.head.appendChild(link);
}

// ---------- Other people's looks, in a chat ----------

export type Flair = {
  user_id: string;
  frame: string | null;
  name_color: string | null;
  title: string | null;
  badges: string[];
  // Their member number, only while First 100 is pinned (conversation_flair(), 20261231100000_flair_founder_number.sql)
  founder_number?: number | null;
};

export async function loadChatFlair(conversationId: number): Promise<Record<string, Flair>> {
  const { data, error } = await supabase.rpc("conversation_flair", { p_conversation: conversationId });
  // Before the migration runs, chats just show the default look
  if (error) return {};
  const out: Record<string, Flair> = {};
  for (const row of data as Flair[]) {
    out[row.user_id] = row;
  }
  return out;
}

// My own flair, in the same shape, for previews of how others see me
export function flairOf(l: Look | null, userId = "me"): Flair {
  return {
    user_id: userId,
    frame: l?.frame ?? null,
    name_color: l?.name_color ?? null,
    title: l?.title ?? null,
    badges: l?.pinned_badges ?? [],
  };
}

// ---------- Items a badge unlocks ----------

export type BadgeNote = { have: boolean; head: string; how: string | null; progress: string | null };

// How to get an item a badge unlocks, said on its card and in the Try bar rather than only in a tooltip, which phones
// never show: which badge, what earns it, and how close I am
export function badgeNote(price: Price | undefined, badges: Badge[] | null): BadgeNote | null {
  const needs = price?.needs_badge as BadgeKey | null | undefined;
  if (!price || !needs || !BADGES[needs]) return null;
  const mine = badges?.find((b) => b.badge === needs);
  const have = !!mine?.earned_at;
  const meta = BADGES[needs];
  return {
    have,
    head: price.earned_only
      ? `Free with the ${meta.name} badge`
      : have
        ? `Unlocked by your ${meta.name} badge`
        : `Needs the ${meta.name} badge`,
    how: have ? null : meta.how,
    progress: !have && mine && mine.goal > 0 ? `${Math.min(mine.progress, mine.goal)}/${mine.goal}` : null,
  };
}
