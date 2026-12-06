// GIFs for the study buddy chat, from GIPHY's REST API (v1). The browser calls GIPHY directly with a
// public "SDK" key, the same way GIPHY's own web SDK does, so there's no backend involved.
// A sent GIF is stored as its GIPHY id only, never a URL, so a message can't point at any other site.
// Only GIFs GIPHY rates G, with no blocked word in the search or title, are shown (lib/gifFilter.ts).

import { isBlockedText, isSafeRating, SAFE_RATING } from "./gifFilter";

const KEY: string = import.meta.env.VITE_GIPHY_API_KEY ?? "";
const API = "https://api.giphy.com/v1/gifs";

// With no key (local dev, forks) the composer hides its GIF button instead of showing a broken picker
export const gifsEnabled = KEY.trim() !== "";

export type Gif = { id: string; title: string; width: number; height: number; preview: string };

// The database only accepts ids like this, so anything else would fail to send
const GIF_ID = /^[A-Za-z0-9]{1,64}$/;

// GIPHY caps search terms at 50 characters
const MAX_QUERY = 50;

// What a sent GIF message shows: GIPHY's 200px-tall rendition, as webp (smaller than the .gif)
export function gifUrl(id: string): string {
  return `https://media.giphy.com/media/${id}/200.webp`;
}

export function trendingGifs(signal?: AbortSignal): Promise<Gif[]> {
  return get("trending", {}, signal);
}

// What the picker shows before anything is typed: the GIFs I sent most recently (recentIds, newest first, from
// lib/chatMessages.ts), then what's trending, without repeats
export async function openingGifs(recentIds: string[], signal?: AbortSignal): Promise<Gif[]> {
  const ids = recentIds.filter((id) => GIF_ID.test(id));
  const [recent, trending] = await Promise.all([
    ids.length ? get("", { ids: ids.join(",") }, signal) : Promise.resolve([]),
    trendingGifs(signal),
  ]);
  // GIPHY doesn't promise to keep the order the ids were asked in
  recent.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  const seen = new Set(recent.map((g) => g.id));
  return [...recent, ...trending.filter((g) => !seen.has(g.id))];
}

// A search with a blocked word in it gets no GIFs at all, rather than whatever GIPHY finds for it
export async function searchGifs(query: string, signal?: AbortSignal): Promise<Gif[]> {
  const q = query.trim().slice(0, MAX_QUERY);
  if (!q) return trendingGifs(signal);
  if (isBlockedText(q)) return [];
  return get("search", { q }, signal);
}

// Whether a GIF in a chat can be shown. The picker only offers safe GIFs, but a message's GIF id could have
// been sent some other way, or sent before this check existed, so each one is looked up once before it's
// shown. GIPHY also drops GIFs its moderators remove, so a GIF that's gone is hidden too.
// Lookups are cached for the session and batched: a chat full of GIFs is one request.
export type GifVerdict = "show" | "hide";
// A settled answer, or the lookup still running
const verdicts = new Map<string, GifVerdict | Promise<GifVerdict>>();
let queued = new Map<string, (v: GifVerdict) => void>();
// GIPHY's "GIFs by id" takes up to 100 ids at a time
const MAX_IDS = 100;

// The answer if it's already known, so a GIF that's been checked shows straight away
export function knownGifVerdict(id: string): GifVerdict | undefined {
  if (!GIF_ID.test(id)) return "hide";
  // Without a key (local dev) there's nothing to ask
  if (!gifsEnabled) return "show";
  const v = verdicts.get(id);
  return typeof v === "string" ? v : undefined;
}

export function checkGif(id: string): Promise<GifVerdict> {
  const known = knownGifVerdict(id);
  if (known) return Promise.resolve(known);
  let pending = verdicts.get(id) as Promise<GifVerdict> | undefined;
  if (!pending) {
    pending = new Promise((resolve) => {
      if (queued.size === 0) setTimeout(lookUpQueued, 0);
      queued.set(id, resolve);
    });
    verdicts.set(id, pending);
  }
  return pending;
}

async function lookUpQueued() {
  const batch = queued;
  queued = new Map();
  const ids = [...batch.keys()];
  for (let i = 0; i < ids.length; i += MAX_IDS) {
    const chunk = ids.slice(i, i + MAX_IDS);
    try {
      const found = new Set((await fetchGifs("", { ids: chunk.join(",") })).filter(isSafe).map((g) => g.id));
      for (const id of chunk) {
        const verdict = found.has(id) ? "show" : "hide";
        verdicts.set(id, verdict);
        batch.get(id)!(verdict);
      }
    } catch {
      // GIPHY couldn't be reached or is over its rate limit. Hiding every GIF then would make the chat look
      // broken, so they show this time and are checked again the next time the chat opens.
      for (const id of chunk) {
        verdicts.delete(id);
        batch.get(id)!("show");
      }
    }
  }
}

// The parts of GIPHY's response we read. Sizes come back as strings ("200").
type Rendition = { url?: string; webp?: string; width?: string; height?: string };
type GiphyGif = {
  id?: unknown;
  title?: unknown;
  rating?: unknown;
  images?: { fixed_width?: Rendition; fixed_width_small?: Rendition; fixed_height?: Rendition };
};
type GiphyResponse = { data?: GiphyGif[]; meta?: { status?: number; msg?: string } };

// What the picker shows: only safe GIFs, and each one is remembered as safe so the chat doesn't look it up
// again after it's sent
async function get(endpoint: "trending" | "search" | "", extra: Record<string, string>, signal?: AbortSignal) {
  const gifs = (await fetchGifs(endpoint, extra, signal)).filter(isSafe).flatMap(toGif);
  for (const gif of gifs) if (!verdicts.has(gif.id)) verdicts.set(gif.id, "show");
  return gifs;
}

// G or Y rated by GIPHY, and no blocked word in the title (GIPHY's ratings miss some, like a "sexy dance")
function isSafe(g: GiphyGif): g is GiphyGif & { id: string } {
  return (
    typeof g.id === "string" &&
    isSafeRating(g.rating) &&
    !(typeof g.title === "string" && isBlockedText(g.title))
  );
}

// endpoint "" is GIPHY's "GIFs by id" (?ids=a,b,c)
async function fetchGifs(endpoint: "trending" | "search" | "", extra: Record<string, string>, signal?: AbortSignal) {
  if (!gifsEnabled) throw new Error("GIFs aren't set up.");

  const params = new URLSearchParams({
    api_key: KEY,
    // GIPHY's strictest rating. pg and pg-13 allow suggestive GIFs, which don't belong in a study app.
    rating: SAFE_RATING,
    limit: "24",
    // Only the renditions a messaging app needs, and no clips (GIFs with sound)
    bundle: "messaging_non_clips",
    ...extra,
  });

  let res: Response;
  try {
    res = await fetch(`${API}${endpoint ? `/${endpoint}` : ""}?${params}`, { signal });
  } catch (e) {
    // Let the picker tell a cancelled request (the person kept typing) from a real failure
    if (signal?.aborted) throw e;
    throw new Error("Couldn't reach GIPHY. Check your connection.", { cause: e });
  }

  if (res.status === 429) throw new Error("Too many GIF searches. Try again in a minute.");
  if (!res.ok) throw new Error("GIPHY isn't working right now. Try again later.");

  const body = (await res.json()) as GiphyResponse;
  return body.data ?? [];
}

function toGif(g: GiphyGif): Gif[] {
  if (typeof g.id !== "string" || !GIF_ID.test(g.id)) return [];
  // fixed_width is 200px wide, about the width of one grid column; the others are fallbacks
  const r = g.images?.fixed_width ?? g.images?.fixed_width_small ?? g.images?.fixed_height;
  const preview = r?.webp || r?.url;
  const width = Number(r?.width);
  const height = Number(r?.height);
  if (!preview || !(width > 0) || !(height > 0)) return [];
  const title = typeof g.title === "string" && g.title.trim() ? g.title.trim() : "GIF";
  return [{ id: g.id, title, width, height, preview }];
}
