import { useEffect, useSyncExternalStore } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";

// Profile pictures: a photo, an emoji, or your first letter, on a color you pick. Shown to your study buddies
// (components/ui/Avatar.tsx) and on your own account button. No UI here; components/AvatarPicker.tsx changes it.
// Columns and functions: supabase/migrations/20261208146000_profile_avatars.sql. Only people you have an active
// match with can see your picture.

// color is a position in PALETTE (lib/courseColors.ts), null for the person's own color seeded from their user id
// (lib/avatarColor.ts)
export type AvatarLook =
  | { kind: "letter"; color: number | null }
  | { kind: "emoji"; emoji: string; color: number | null }
  | { kind: "photo"; photo: string };

export const DEFAULT_LOOK: AvatarLook = { kind: "letter", color: null };

// The emoji to pick from. The database accepts only these (public.is_avatar_emoji in
// 20261208146000_profile_avatars.sql), so change both lists together.
export const AVATAR_EMOJIS = [
  "😀", "😎", "🤓", "🥳", "😴", "🤠", "👻", "🤖",
  "🐶", "🐱", "🦊", "🐻", "🐼", "🐸", "🐧", "🦉",
  "🐢", "🐙", "🦄", "🐝", "🌻", "🌵", "🍄", "🌈",
  "🔥", "⚡", "🌙", "⭐", "☕", "🍕", "🍩", "🧋",
  "📚", "✏️", "🎧", "🎮", "🎨", "⚽", "🏀", "🚀",
];

type Row = { avatar_emoji: string | null; avatar_color: number | null; avatar_photo: string | null };

function fromRow(row: Row | null): AvatarLook {
  if (!row) return DEFAULT_LOOK;
  if (row.avatar_photo) return { kind: "photo", photo: row.avatar_photo };
  if (row.avatar_emoji) return { kind: "emoji", emoji: row.avatar_emoji, color: row.avatar_color };
  return { kind: "letter", color: row.avatar_color };
}

// The same first name study buddies see (public.study_buddy_first_name in 20261119120000_study_buddy.sql),
// so your own button shows the letter they see
function firstName(user: User): string {
  const meta = user.user_metadata as { full_name?: string; name?: string } | undefined;
  const first = (meta?.full_name ?? meta?.name ?? "").trim().split(" ")[0].slice(0, 30);
  return first || "Classmate";
}

// Me and my picture, shared by the account button and the picker so a change shows in both at once.
// name is the first name my buddies see, for the letter; id seeds the color my letter has until I pick one
// (lib/avatarColor.ts), the same one my buddies see.
export type Me = { id: string; name: string; look: AvatarLook };
let me: Me | undefined;
// Whose picture me is, so a different login on the same tab never shows the last person's
let meUserId: string | undefined;
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();

function setMe(next: Me | undefined) {
  me = next;
  listeners.forEach((listener) => listener());
}

// Logging out doesn't reload the page, so on a shared computer the next person to log in on this tab would see
// the last person's picture on the account button and in the picker. Forget it whenever the login changes; the
// next useMe() loads the new person's.
if (supabaseConfigured) {
  supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user.id === meUserId) return;
    meUserId = undefined;
    loading = undefined;
    // Outside the auth callback: Supabase warns against awaiting its own calls in here, and setMe re-renders
    setTimeout(() => {
      setMe(undefined);
      if (session && listeners.size > 0) loading = loadMe();
    }, 0);
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// undefined until loaded. Loads once per page load, whoever asks first.
export function useMe(): Me | undefined {
  useEffect(() => {
    if (!loading && supabaseConfigured) loading = loadMe();
  }, []);
  return useSyncExternalStore(subscribe, () => me);
}

async function loadMe(): Promise<void> {
  const { data: auth } = await supabase.auth.getSession();
  const user = auth.session?.user;
  if (!user) {
    // Not logged in yet: let the next useMe() try again
    loading = undefined;
    return;
  }
  const { data, error } = await supabase
    .from("profiles")
    .select("avatar_emoji, avatar_color, avatar_photo")
    .maybeSingle();
  // Someone else logged in while this was loading: theirs is on its way instead
  const { data: now } = await supabase.auth.getSession();
  if (now.session?.user.id !== user.id) return;
  meUserId = user.id;
  // A picture that fails to load is the plain letter, never an error: it's only decoration
  setMe({ id: user.id, name: firstName(user), look: error ? DEFAULT_LOOK : fromRow(data) });
}

export async function saveAvatar(look: AvatarLook): Promise<void> {
  const { error } = await supabase.rpc("save_avatar", {
    p_emoji: look.kind === "emoji" ? look.emoji : null,
    p_color: look.kind === "photo" ? null : look.color,
    p_photo: look.kind === "photo" ? look.photo : null,
  });
  if (error) throw new Error(`Couldn't save your picture: ${error.message}`);
  if (me) setMe({ ...me, look });
}

// Match id -> the other person's picture, for each of my active chats where they've picked one.
// Empty if it fails: they show as their letter, which isn't worth an error on the page.
export async function loadBuddyAvatars(): Promise<Record<number, AvatarLook>> {
  const { data, error } = await supabase.rpc("study_buddy_avatars");
  if (error) return {};
  const rows = (data as ({ match_id: number; emoji: string | null; color: number | null; photo: string | null })[] | null) ?? [];
  return Object.fromEntries(
    rows.map((r) => [r.match_id, fromRow({ avatar_emoji: r.emoji, avatar_color: r.color, avatar_photo: r.photo })])
  );
}

// Big enough for the 64px profile popup on a 3x phone screen
const PHOTO_SIZE = 192;

// The middle square of the picked photo, shrunk to PHOTO_SIZE, as a data URL the database accepts (about 15 KB).
// WebP where the browser can make it, else JPEG (older Safari).
export async function photoFromFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't a picture.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("Couldn't open that picture. Try a JPEG or PNG.");
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = PHOTO_SIZE;
  canvas.height = PHOTO_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't open that picture.");
  // White under transparent PNGs, since JPEG has no transparency
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  bitmap.close();
  const webp = canvas.toDataURL("image/webp", 0.85);
  return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.85);
}
