// GIFs sent before the switch to KLIPY (lib/gifs.ts) are GIPHY ids. They still show, from GIPHY's media site, and
// still get #238's check: each one is looked up with GIPHY's API (GIFs by id) once a session, and only ones that
// are still up, rated G or Y, with a clean title, show. That needs VITE_GIPHY_API_KEY; without it they show unchecked.
// Nothing new is sent through GIPHY.

import { isBlockedText, isSafeRating } from "./gifFilter";

const KEY: string = (import.meta.env.VITE_GIPHY_API_KEY ?? "").trim();
const API = "https://api.giphy.com/v1/gifs";

export const giphyChecks = KEY !== "";

// GIPHY's 200px-tall rendition, as webp (smaller than the .gif)
export function giphyUrl(id: string): string {
  return `https://media.giphy.com/media/${id}/200.webp`;
}

type GiphyGif = { id?: unknown; title?: unknown; rating?: unknown };

// Which of these ids (up to 100) are still up and clean. Throws when GIPHY can't be reached or is over its limit.
export async function cleanGiphyIds(ids: string[]): Promise<Set<string>> {
  const params = new URLSearchParams({ api_key: KEY, ids: ids.join(",") });
  const res = await fetch(`${API}?${params}`);
  if (!res.ok) throw new Error("GIPHY isn't working right now.");
  const body = (await res.json()) as { data?: GiphyGif[] };
  return new Set(
    (body.data ?? [])
      .filter((g) => isSafeRating(g.rating) && !(typeof g.title === "string" && isBlockedText(g.title)))
      .flatMap((g) => (typeof g.id === "string" ? [g.id] : []))
  );
}
