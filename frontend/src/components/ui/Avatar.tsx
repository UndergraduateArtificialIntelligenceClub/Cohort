import type { CSSProperties } from "react";
import { avatarColor } from "../../lib/avatarColor";

// A study buddy's first letter in a circle, next to their first name (#67: we only ever have a first name,
// never a photo or an email). Purely visual: the name is always written out next to it.
// Everyone gets their own color from lib/avatarColor.ts, seeded by their user id (or their name when there's no
// id), so a buddy looks the same in the list, the chat and their profile.
// size: "sm" for small mentions, "lg" in lists and chats, "xl" in the profile popup and an empty chat
function Avatar({ name, seed, size = "sm" }: { name: string; seed?: string; size?: "sm" | "lg" | "xl" }) {
  // Array.from so a name starting with an accented or non-Latin letter keeps the whole character
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  const color = avatarColor(seed ?? name);
  // index.css draws the circle from these: the pale fill and dark letter, and in dark mode a deeper wash of hex
  const style = { "--c": color.hex, "--c-fill": color.fill, "--c-text": color.text } as CSSProperties;
  return (
    <span className={`avatar${size === "sm" ? "" : ` avatar-${size}`}`} style={style} aria-hidden="true">
      {initial}
    </span>
  );
}

export default Avatar;
