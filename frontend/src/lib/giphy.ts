// GIFs for the study buddy chat, from GIPHY's REST API (v1). The browser calls GIPHY directly with a
// public "SDK" key, the same way GIPHY's own web SDK does, so there's no backend involved.
// A sent GIF is stored as its GIPHY id only, never a URL, so a message can't point at any other site.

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

export function searchGifs(query: string, signal?: AbortSignal): Promise<Gif[]> {
  const q = query.trim().slice(0, MAX_QUERY);
  if (!q) return trendingGifs(signal);
  return get("search", { q }, signal);
}

// The parts of GIPHY's response we read. Sizes come back as strings ("200").
type Rendition = { url?: string; webp?: string; width?: string; height?: string };
type GiphyGif = {
  id?: unknown;
  title?: unknown;
  images?: { fixed_width?: Rendition; fixed_width_small?: Rendition; fixed_height?: Rendition };
};
type GiphyResponse = { data?: GiphyGif[]; meta?: { status?: number; msg?: string } };

// endpoint "" is GIPHY's "GIFs by id" (?ids=a,b,c)
async function get(endpoint: "trending" | "search" | "", extra: Record<string, string>, signal?: AbortSignal) {
  if (!gifsEnabled) throw new Error("GIFs aren't set up.");

  const params = new URLSearchParams({
    api_key: KEY,
    rating: "pg-13",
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
  return (body.data ?? []).flatMap(toGif);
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
