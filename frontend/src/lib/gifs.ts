// GIFs for the study buddy chat. The picker uses KLIPY's API (api.klipy.com), called straight from the browser with
// its public key, the way KLIPY's own apps do. There's no backend involved, and no user or device id is sent:
// KLIPY only sees the search and the device's address. GIFs sent before the switch to KLIPY are GIPHY's, and still
// show (lib/giphy.ts).
//
// A sent GIF is stored as an id, never a URL, so a message can't point at any other site: a KLIPY GIF as "k" and
// its number ("k5544765380983011"), a GIPHY one as GIPHY's id, both within the database's rule for gif_id
// (20261208143000_chat_gifs.sql). KLIPY's media addresses can't be worked out from the id, so every GIF in a chat is
// looked up before it shows (in batches, and remembered for the session), and that's also where it's checked.
//
// Only clean GIFs are shown (#238): KLIPY is asked for its strictest content filter, a search with a blocked word
// gets nothing, and a GIF whose title has one is dropped (lib/gifFilter.ts). KLIPY gives no rating per GIF, and its
// lookup by id ignores the filter, so a GIF sent around the picker is only checked by its title; the content level
// and blocked words set for the key in KLIPY's Partner Panel apply too. Ads aren't shown, and should be off for the key.

import { isBlockedText } from "./gifFilter";
import { cleanGiphyIds, giphyChecks, giphyUrl } from "./giphy";

const KEY: string = (import.meta.env.VITE_KLIPY_API_KEY ?? "").trim();
const API = `https://api.klipy.com/api/v1/${encodeURIComponent(KEY)}/gifs`;

// With no key (local dev, forks) the composer hides its GIF button instead of showing a broken picker
export const gifsEnabled = KEY !== "";

export type Gif = { id: string; title: string; width: number; height: number; preview: string };

// Any GIF id the database takes, and the KLIPY ones among them
const GIF_ID = /^[A-Za-z0-9]{1,64}$/;
const KLIPY_ID = /^k[0-9]{1,30}$/;
// Only pictures from KLIPY's media site are shown (it's the only one img-src in vercel.json allows for them)
const KLIPY_MEDIA = /^https:\/\/static\.klipy\.com\/[A-Za-z0-9/._-]+$/;

// Search terms are cut to this, like GIPHY's limit before
const MAX_QUERY = 50;
const PAGE_SIZE = 24;
// GIFs looked up by id in one request
const MAX_IDS = 50;

export function trendingGifs(signal?: AbortSignal): Promise<Gif[]> {
  return picker("trending", {}, signal);
}

// What the picker shows before anything is typed: the GIFs I sent most recently (recentIds, newest first, from
// lib/chatMessages.ts), then what's trending, without repeats. Only KLIPY ones: old GIPHY GIFs can't be sent again.
export async function openingGifs(recentIds: string[], signal?: AbortSignal): Promise<Gif[]> {
  const ids = recentIds.filter((id) => KLIPY_ID.test(id)).slice(0, MAX_IDS);
  const [recent, trending] = await Promise.all([
    // A nice extra: if they can't be loaded, trending still shows
    ids.length ? picker("items", { ids: ids.map((id) => id.slice(1)).join(",") }, signal).catch(() => []) : [],
    trendingGifs(signal),
  ]);
  // KLIPY doesn't promise to keep the order the ids were asked in
  recent.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  const seen = new Set(recent.map((g) => g.id));
  return [...recent, ...trending.filter((g) => !seen.has(g.id))];
}

// A search with a blocked word in it gets no GIFs at all, rather than whatever KLIPY finds for it
export async function searchGifs(query: string, signal?: AbortSignal): Promise<Gif[]> {
  const q = query.trim().slice(0, MAX_QUERY);
  if (!q) return trendingGifs(signal);
  if (isBlockedText(q)) return [];
  return picker("search", { q }, signal);
}

// What a GIF in a chat shows: its picture, "GIF hidden" (it failed the check, or is gone), or "unavailable" when
// the GIF service couldn't be reached (not remembered, so it's tried again the next time the chat opens)
export type GifLook = { url: string } | "hidden" | "unavailable";
// A settled answer, or the lookup still running
const looks = new Map<string, GifLook | Promise<GifLook>>();
let queued = new Map<string, (look: GifLook) => void>();

// The answer if it's already known, so a GIF that's been checked shows straight away
export function knownGif(id: string): GifLook | undefined {
  if (!GIF_ID.test(id)) return "hidden";
  const look = looks.get(id);
  if (look && !(look instanceof Promise)) return look;
  // Nothing to ask: old GIPHY GIFs show as they are without a GIPHY key, and KLIPY ones can't show without a KLIPY one
  if (!KLIPY_ID.test(id) && !giphyChecks) return { url: giphyUrl(id) };
  if (KLIPY_ID.test(id) && !gifsEnabled) return "unavailable";
  return undefined;
}

export function loadGif(id: string): Promise<GifLook> {
  const known = knownGif(id);
  if (known) return Promise.resolve(known);
  let pending = looks.get(id) as Promise<GifLook> | undefined;
  if (!pending) {
    pending = new Promise((resolve) => {
      if (queued.size === 0) setTimeout(lookUpQueued, 0);
      queued.set(id, resolve);
    });
    looks.set(id, pending);
  }
  return pending;
}

function settle(batch: Map<string, (look: GifLook) => void>, id: string, look: GifLook) {
  if (look === "unavailable") looks.delete(id);
  else looks.set(id, look);
  batch.get(id)?.(look);
}

async function lookUpQueued() {
  const batch = queued;
  queued = new Map();
  const ids = [...batch.keys()];
  const klipy = ids.filter((id) => KLIPY_ID.test(id));
  const giphy = ids.filter((id) => !KLIPY_ID.test(id));

  for (let i = 0; i < klipy.length; i += MAX_IDS) {
    const chunk = klipy.slice(i, i + MAX_IDS);
    try {
      const found = new Map(
        (await fetchKlipy("items", { ids: chunk.map((id) => id.slice(1)).join(",") })).flatMap(toGif).map((g) => [g.id, g])
      );
      for (const id of chunk) {
        const gif = found.get(id);
        settle(batch, id, gif ? { url: gif.preview } : "hidden");
      }
    } catch {
      for (const id of chunk) settle(batch, id, "unavailable");
    }
  }

  for (let i = 0; i < giphy.length; i += 100) {
    const chunk = giphy.slice(i, i + 100);
    try {
      const clean = await cleanGiphyIds(chunk);
      for (const id of chunk) settle(batch, id, clean.has(id) ? { url: giphyUrl(id) } : "hidden");
    } catch {
      // GIPHY couldn't be reached or is over its limit. Hiding every old GIF then would make the chat look broken,
      // so they show this time and are checked again the next time the chat opens (as in #238).
      for (const id of chunk) {
        looks.delete(id);
        batch.get(id)?.({ url: giphyUrl(id) });
      }
    }
  }
}

// What the picker shows: only clean GIFs, and each one is remembered, so the chat shows it straight away once sent
async function picker(endpoint: "trending" | "search" | "items", extra: Record<string, string>, signal?: AbortSignal) {
  const gifs = (await fetchKlipy(endpoint, extra, signal)).flatMap(toGif);
  for (const gif of gifs) if (!looks.has(gif.id)) looks.set(gif.id, { url: gif.preview });
  return gifs;
}

// The parts of KLIPY's response we read. Ads come back as items whose type isn't "gif".
type Rendition = { url?: unknown; width?: unknown; height?: unknown };
type KlipyItem = {
  id?: unknown;
  title?: unknown;
  type?: unknown;
  file?: Record<string, Record<string, Rendition | undefined> | undefined>;
};
type KlipyResponse = { result?: boolean; data?: { data?: KlipyItem[] }; errors?: { message?: string[] } };

async function fetchKlipy(endpoint: "trending" | "search" | "items", extra: Record<string, string>, signal?: AbortSignal) {
  if (!gifsEnabled) throw new Error("GIFs aren't set up.");

  const params = new URLSearchParams({
    // KLIPY's strictest filter, the same results as its "g" rating
    content_filter: "high",
    per_page: String(PAGE_SIZE),
    ...extra,
  });

  let res: Response;
  try {
    res = await fetch(`${API}/${endpoint}?${params}`, { signal });
  } catch (e) {
    // Let the picker tell a cancelled request (the person kept typing) from a real failure
    if (signal?.aborted) throw e;
    throw new Error("Couldn't reach KLIPY. Check your connection.", { cause: e });
  }

  if (res.status === 429) throw new Error("Too many GIF searches. Try again in a minute.");
  if (!res.ok) throw new Error("KLIPY isn't working right now. Try again later.");

  // KLIPY's ids are 16-digit numbers, past what a JavaScript number holds exactly, so they're read as text
  const text = (await res.text()).replace(/"id":\s*(\d+)/g, '"id":"$1"');
  const body = JSON.parse(text) as KlipyResponse;
  if (!body.result) throw new Error("KLIPY isn't working right now. Try again later.");
  return body.data?.data ?? [];
}

// A clean GIF, ready to show: its sm rendition (about 220px wide, like one grid column), as webp, which is smaller
// than the .gif
function toGif(item: KlipyItem): Gif[] {
  if (item.type !== "gif" || typeof item.id !== "string" || !/^[0-9]{1,30}$/.test(item.id)) return [];
  const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : "GIF";
  // KLIPY's filter misses some, so the title is checked too
  if (isBlockedText(title)) return [];
  const size = item.file?.sm ?? item.file?.md;
  const r = size?.webp ?? size?.gif;
  const width = Number(r?.width);
  const height = Number(r?.height);
  if (typeof r?.url !== "string" || !KLIPY_MEDIA.test(r.url) || !(width > 0) || !(height > 0)) return [];
  return [{ id: `k${item.id}`, title, width, height, preview: r.url }];
}
