import { supabase } from "./supabase";

// Your bio ("About you" on the Manage account page) and your Instagram, LinkedIn and contact email ("Links on your
// profile"), shown to your study buddies in the profile popup.
// No UI here; pages/Account.tsx and components/BuddyProfile.tsx call these.
// Table and functions: supabase/migrations/20261201120000_profiles_bio.sql and 20261208120000_profile_links.sql.
// Only people you have an active match with can read them.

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

// '' means not set. Instagram and LinkedIn are handles, never URLs, so a profile can only link to those two sites.
export type ProfileLinks = { instagram: string; linkedin: string; email: string };

export type StudyBuddyProfile = { bio: string } & ProfileLinks;

// Keep these three in sync with the CHECKs in 20261208120000_profile_links.sql
const INSTAGRAM_HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const LINKEDIN_ID = /^[A-Za-z0-9_%-]{3,100}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// instagram.com paths that aren't someone's profile, so a pasted post or reel link isn't read as a username
const INSTAGRAM_NOT_PROFILES = new Set(["p", "reel", "reels", "tv", "stories", "explore", "accounts"]);

// What people paste: "name", "@name", "instagram.com/name" or "https://www.instagram.com/name/?hl=en".
// The username, "" for empty, or null if it isn't one.
export function parseInstagram(input: string): string | null {
  const text = input.trim();
  if (!text) return "";
  const url = text.match(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/([^/?#]*)/i);
  if (url && INSTAGRAM_NOT_PROFILES.has(url[1].toLowerCase())) return null;
  const handle = (url ? url[1] : text).replace(/^@/, "");
  return INSTAGRAM_HANDLE.test(handle) ? handle : null;
}

// What people paste: "name", "linkedin.com/in/name" or "https://ca.linkedin.com/in/name/".
// The part after /in/, "" for empty, or null if it isn't one.
export function parseLinkedIn(input: string): string | null {
  const text = input.trim();
  if (!text) return "";
  const url = text.match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#]*)/i);
  let name: string;
  try {
    name = decodeURIComponent(url ? url[1] : text);
  } catch {
    return null;
  }
  // Letters in any alphabet, so "josé" passes here and is saved percent-encoded ("jos%C3%A9"), as LinkedIn's link has it
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) return null;
  const id = encodeURIComponent(name);
  return LINKEDIN_ID.test(id) ? id : null;
}

// Any address the person wants classmates to use, not necessarily the one they log in with
export function parseEmail(input: string): string | null {
  const text = input.trim();
  if (!text) return "";
  return text.length <= 254 && EMAIL.test(text) ? text : null;
}

export function instagramUrl(handle: string): string {
  return `https://www.instagram.com/${handle}/`;
}

export function linkedinUrl(id: string): string {
  return `https://www.linkedin.com/in/${id}/`;
}

// My links, each "" if I haven't added it
export async function loadMyLinks(): Promise<ProfileLinks> {
  const { data, error } = await supabase.from("profiles").select("instagram, linkedin, contact_email").maybeSingle();
  if (error) throw new Error(`Couldn't load your links: ${error.message}`);
  return { instagram: data?.instagram ?? "", linkedin: data?.linkedin ?? "", email: data?.contact_email ?? "" };
}

// Returns the links as saved. Takes what parseInstagram() and friends returned, not what was typed.
export async function saveLinks(links: ProfileLinks): Promise<ProfileLinks> {
  const { data, error } = await supabase.rpc("save_links", {
    p_instagram: links.instagram,
    p_linkedin: links.linkedin,
    p_email: links.email,
  });
  if (error) throw new Error(`Couldn't save your links: ${error.message}`);
  return data as ProfileLinks;
}

// The other person's bio and links in one of my chats. "" for each they haven't set, null when the chat has ended.
export async function loadBuddyProfile(matchId: number): Promise<StudyBuddyProfile | null> {
  const { data, error } = await supabase.rpc("study_buddy_profile", { p_match_id: matchId });
  if (error) throw new Error(`Couldn't load their profile: ${error.message}`);
  return data as StudyBuddyProfile | null;
}
