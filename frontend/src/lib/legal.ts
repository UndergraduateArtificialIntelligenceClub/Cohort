import { supabase } from "./supabase";

// Terms of Service and Privacy Policy agreement: issue #61 (supabase/migrations/20261127130000_terms_acceptances.sql).
// People agree once, when they first sign up, and are never asked again: changes go live on the Terms and
// Privacy pages, which anyone can read. This is only a record of which text someone agreed to, so change it
// (with LEGAL_UPDATED below) whenever either page's wording changes.
// While it starts with "draft", the Terms and Privacy pages show a "Draft, not final" banner.
export const TERMS_VERSION = "2026-12-06b";
export const LEGAL_IS_DRAFT = TERMS_VERSION.startsWith("draft");

// Shown as "Last updated" on both pages. Change it together with TERMS_VERSION.
export const LEGAL_UPDATED = "December 6, 2026";

// Where the Terms and Privacy pages send questions, reports and data requests.
// Cloudflare Email Routing forwards it to the team Gmail.
export const CONTACT_EMAIL = "hello@mycohort.ca";

// "agreed": agreed to any version, ever. "never": hasn't agreed yet (a new account).
export type TermsStatus = "agreed" | "never";

// Has the logged in user ever agreed? Any version counts, so changing the wording never asks again.
export async function loadTermsStatus(): Promise<TermsStatus> {
  const { data, error } = await supabase.from("terms_acceptances").select("version").limit(1);
  if (error) throw new Error(`Couldn't check the Terms: ${error.message}`);
  return data.length > 0 ? "agreed" : "never";
}

// Save that the logged in user agreed to the current version. The database records the time.
export async function acceptTerms(): Promise<void> {
  const { error } = await supabase.rpc("accept_terms", { p_version: TERMS_VERSION });
  if (error) throw new Error(`Couldn't save your agreement: ${error.message}`);
}
