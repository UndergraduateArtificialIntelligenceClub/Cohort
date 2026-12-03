import { supabase } from "./supabase";

// Your bio ("About you" on the Manage account page), shown to your study buddies in the profile popup.
// No UI here; pages/Account.tsx and components/BuddyProfile.tsx call these.
// Table and functions: supabase/migrations/20261201120000_profiles_bio.sql. Only people you have an active
// match with can read your bio.

// Keep in sync with the 200 in profiles' CHECK and save_bio(). The database also caps a bio at 2000 characters.
export const MAX_BIO_WORDS = 200;
export const MAX_BIO_CHARS = 2000;

// Same rule as public.word_count() in the migration: split on any whitespace
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

// My bio, or "" if I haven't written one
export async function loadMyBio(): Promise<string> {
  const { data, error } = await supabase.from("profiles").select("bio").maybeSingle();
  if (error) throw new Error(`Couldn't load your bio: ${error.message}`);
  return data?.bio ?? "";
}

// Returns the bio as saved (trimmed)
export async function saveBio(bio: string): Promise<string> {
  if (countWords(bio) > MAX_BIO_WORDS) throw new Error(`Keep it to ${MAX_BIO_WORDS} words.`);
  const { data, error } = await supabase.rpc("save_bio", { p_bio: bio });
  if (error) throw new Error(`Couldn't save your bio: ${error.message}`);
  return (data as string | null) ?? "";
}

// The other person's bio in one of my chats. "" when they haven't written one, null when the chat has ended.
export async function loadBuddyBio(matchId: number): Promise<string | null> {
  const { data, error } = await supabase.rpc("study_buddy_bio", { p_match_id: matchId });
  if (error) throw new Error(`Couldn't load their profile: ${error.message}`);
  return data as string | null;
}
