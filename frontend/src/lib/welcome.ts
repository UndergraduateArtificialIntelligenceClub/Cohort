import type { User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";

// Whether to show the welcome tour (components/Welcome.tsx): once, to accounts made in the last 14 days. Remembered
// in the account (user_metadata.welcomed_at), so a second phone doesn't show it again, and on this device in case
// saving that fails.

// How long an account counts as new, for the welcome cards and the tab tips (lib/tour.ts)
export const NEW_FOR_MS = 14 * 86400000;
const seenKey = (userId: string) => `cohort:welcomed:${userId}`;

export function needsWelcome(user: User): boolean {
  if ((user.user_metadata as { welcomed_at?: string } | undefined)?.welcomed_at) return false;
  if (Date.now() - new Date(user.created_at).getTime() > NEW_FOR_MS) return false;
  try {
    return !localStorage.getItem(seenKey(user.id));
  } catch {
    return true;
  }
}

export function markWelcomed(user: User) {
  try {
    localStorage.setItem(seenKey(user.id), "1");
  } catch {
    // Storage blocked: the account remembers it
  }
  if (supabaseConfigured) supabase.auth.updateUser({ data: { welcomed_at: new Date().toISOString() } }).catch(() => {});
}

