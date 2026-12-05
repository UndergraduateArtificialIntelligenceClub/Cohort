import { PALETTE } from "./courseColors";

// Each study buddy's own avatar color, so two buddies never look like the same person at a glance. Picked from the
// course palette (Notion-style fill, text and hex), so avatars sit in the same family as the calendar's colors.
// The seed is the buddy's user id, so the same person keeps the same color everywhere and on every device
// (or their first name where we have no id, like the blocked list on Manage account).
export function avatarColor(seed: string): (typeof PALETTE)[number] {
  // FNV-1a: tiny, and spreads similar ids (uuids differ by a few characters) across the palette
  let hash = 0x811c9dc5;
  for (const char of seed) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return PALETTE[(hash >>> 0) % PALETTE.length];
}
