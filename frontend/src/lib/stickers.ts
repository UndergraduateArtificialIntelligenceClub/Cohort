import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { refreshQuestsReady } from "./coins";

// Stickers: made in the browser from a photo (lib/stickerMaker.ts), saved to the private "stickers" bucket under
// their own id, then sent as a chat message or used as a reaction. No UI here; components/StickerMaker.tsx,
// StickerTray.tsx and ChatSticker.tsx call these. The rules are in supabase/migrations/20261216110000_stickers.sql:
// who can see a sticker is whoever can read a message or reaction that uses it, and the app never learns who first
// made one.

// Same limits as the migration
export const MAX_STICKERS = 60;
export const MAX_STICKERS_PER_DAY = 20;
export const MAX_SAVED_STICKERS = 150;
export const MAX_STICKER_BYTES = 1024 * 1024;

const BUCKET = "stickers";
// Signed links last an hour; they're asked for again after 50 minutes
const LINK_SECONDS = 60 * 60;
const REFRESH_MS = 50 * 60 * 1000;

export type TraySticker = { id: string; mine: boolean; added_at: string };

export async function loadTray(): Promise<TraySticker[]> {
  const { data, error } = await supabase.rpc("my_sticker_tray");
  if (error) throw new Error(`Couldn't load your stickers: ${error.message}`);
  return data as TraySticker[];
}

// ---------- Pictures ----------

const links = new Map<string, { url: string; at: number }>();
const waiting = new Map<string, Promise<string | null>>();
// Stickers asked for in the same moment are signed in one request
let batch: { ids: Set<string>; done: Promise<void> } | null = null;

async function signBatch(ids: string[]) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(ids, LINK_SECONDS);
  if (error) throw error;
  for (const row of data ?? []) {
    if (row.signedUrl && row.path) links.set(row.path, { url: row.signedUrl, at: Date.now() });
  }
}

// A link to a sticker's picture, or null when it can't be shown (taken away, its maker deleted their account, or
// not one this person can see)
export function stickerUrl(id: string): Promise<string | null> {
  const cached = links.get(id);
  if (cached && Date.now() - cached.at < REFRESH_MS) return Promise.resolve(cached.url);
  const pending = waiting.get(id);
  if (pending) return pending;
  if (!batch) {
    const ids = new Set<string>();
    const done = new Promise<void>((resolve) => setTimeout(resolve, 16)).then(async () => {
      batch = null;
      await signBatch([...ids]).catch(console.error);
    });
    batch = { ids, done };
  }
  batch.ids.add(id);
  const promise = batch.done.then(() => {
    waiting.delete(id);
    return links.get(id)?.url ?? null;
  });
  waiting.set(id, promise);
  return promise;
}

// undefined while loading, null when it can't be shown
export function useStickerUrl(id: string | null): string | null | undefined {
  const [url, setUrl] = useState<{ id: string | null; url: string | null | undefined }>({ id, url: undefined });
  useEffect(() => {
    if (!id) return;
    let live = true;
    stickerUrl(id).then((u) => live && setUrl({ id, url: u }));
    return () => {
      live = false;
    };
  }, [id]);
  if (!id) return null;
  return url.id === id ? url.url : undefined;
}

// ---------- Making, saving, removing ----------

// Upload the picture, then add its row (the database checks the file is there and is mine, and the limits)
export async function addSticker(picture: Blob): Promise<string> {
  if (picture.size > MAX_STICKER_BYTES) throw new Error("That sticker came out over 1 MB. Try a simpler picture.");
  const id = crypto.randomUUID();
  const upload = await supabase.storage.from(BUCKET).upload(id, picture, { contentType: picture.type, upsert: false });
  if (upload.error) throw new Error(`Couldn't save your sticker: ${upload.error.message}`);
  const { error } = await supabase.from("stickers").insert({ id });
  if (error) {
    await supabase.storage.from(BUCKET).remove([id]);
    throw new Error(error.message);
  }
  links.set(id, { url: URL.createObjectURL(picture), at: Date.now() });
  // "Make a sticker" may be this week's quest
  refreshQuestsReady();
  return id;
}

// Take it out of my tray. My own stickers stay where they were already sent; a saved one is just unsaved.
export async function removeFromTray(sticker: TraySticker): Promise<void> {
  const { error } = sticker.mine
    ? await supabase.from("stickers").update({ removed_at: new Date().toISOString() }).eq("id", sticker.id)
    : await supabase.from("sticker_saves").delete().eq("sticker_id", sticker.id);
  if (error) throw new Error(`Couldn't remove it: ${error.message}`);
}

export async function saveSticker(id: string): Promise<void> {
  const { error } = await supabase.from("sticker_saves").insert({ sticker_id: id });
  if (error && error.code !== "23505") throw new Error(error.message);
}

export async function reportSticker(id: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("report_sticker", { p_sticker: id, p_reason: reason });
  if (error) throw new Error(error.message);
}

// Stickers I reported, so they show as hidden wherever they were sent
export async function loadHiddenStickers(): Promise<Set<string>> {
  const { data, error } = await supabase.from("sticker_hides").select("sticker_id");
  if (error) return new Set();
  return new Set((data as { sticker_id: string }[]).map((r) => r.sticker_id));
}

// Deleting an account deletes my sticker pictures first, since storage keeps files after the account is gone
export async function deleteMyStickerFiles(): Promise<void> {
  const { data, error } = await supabase.rpc("my_sticker_files");
  // The stickers migration hasn't run: there's nothing to delete
  if (error) return;
  const names = data as string[];
  for (let i = 0; i < names.length; i += 100) {
    const removed = await supabase.storage.from(BUCKET).remove(names.slice(i, i + 100));
    if (removed.error) throw new Error(`Couldn't delete your stickers: ${removed.error.message}`);
  }
}
