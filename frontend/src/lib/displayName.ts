import { setMyName } from "./avatar";
import { supabase } from "./supabase";

// Display names: the name classmates see in chats, groups and on your invite link, in place of the first name from
// your account. No UI here; components/NameEditor.tsx changes it. The database decides what's allowed and how
// often it can change (display_name_ok() and set_display_name() in
// supabase/migrations/20261218100000_rarity_drops_display_names.sql), and every chat, group and push gets names from
// study_buddy_first_name(), which uses it.

// Same as the database: 1 to 20 characters, once a week, 15 minutes to fix a typo
export const MAX_DISPLAY_NAME = 20;
export const NAME_CHANGE_DAYS = 7;
const TYPO_MINUTES = 15;

// The way the database will save it: no spaces at the ends, one space between words, composed accents
export function cleanName(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ");
}

// Why the database would refuse a name, said while typing. Only the rules people can see coming; the short list of
// words it also refuses is only in the database, so a refusal there still shows its own message.
export function nameProblem(raw: string): string | null {
  const name = cleanName(raw);
  if (!name) return null;
  if ([...name].length > MAX_DISPLAY_NAME) return `Up to ${MAX_DISPLAY_NAME} characters.`;
  if (/\p{N}/u.test(name)) return "No numbers, so it can't be a phone number.";
  if (/[@/:]/.test(name)) return "No emails or links.";
  if (!/^\p{L}/u.test(name)) return "Start with a letter.";
  if (!/^\p{L}[\p{L} .'’-]*$/u.test(name)) return "Letters, spaces, periods, hyphens and apostrophes only.";
  return null;
}

export type MyName = {
  display_name: string | null;
  // When it last changed, for "You can change it again on ..."
  display_name_changed_at: string | null;
};

export async function loadMyName(): Promise<MyName> {
  const { data, error } = await supabase.from("profiles").select("display_name, display_name_changed_at").maybeSingle();
  // Before the migration runs there's no display name yet
  if (error?.code === "42703") return { display_name: null, display_name_changed_at: null };
  if (error) throw new Error(`Couldn't load your name: ${error.message}`);
  return (data as MyName | null) ?? { display_name: null, display_name_changed_at: null };
}

// When a new name can be saved, or null if it can now. Going back to your first name is always allowed.
export function nextChangeAt(changedAt: string | null, now = Date.now()): Date | null {
  if (!changedAt) return null;
  const at = Date.parse(changedAt);
  if (now - at < TYPO_MINUTES * 60_000) return null;
  const next = at + NAME_CHANGE_DAYS * 86_400_000;
  return now < next ? new Date(next) : null;
}

// Save a display name, or null to go back to the first name from your account. Returns the name classmates see now.
export async function saveDisplayName(name: string | null): Promise<string> {
  const { data, error } = await supabase.rpc("set_display_name", { p_name: name ? cleanName(name) : null });
  if (error) throw new Error(error.message);
  const shown = data as string;
  setMyName(shown, name ? cleanName(name) : null);
  return shown;
}
