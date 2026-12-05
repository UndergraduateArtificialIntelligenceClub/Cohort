import type { CSSProperties } from "react";
import { DEFAULT_LOOK, type AvatarLook } from "../../lib/avatar";
import { avatarColor } from "../../lib/avatarColor";
import { PALETTE } from "../../lib/courseColors";

// Someone's picture next to their first name: the photo, emoji or colored letter they picked on Manage account
// (lib/avatar.ts, #142), else their first letter. Only ever a first name, never an email (#67). Purely visual: the
// name is always written out next to it.
// The color is the one they picked, or else their own one from lib/avatarColor.ts, seeded by their user id (or their
// name when there's no id), so a buddy looks the same in the list, the chat and their profile.
// size: "sm" for small mentions, "lg" in lists and chats, "xl" in the profile popup, an empty chat and Manage account
type Props = { name: string; seed?: string; look?: AvatarLook; size?: "sm" | "lg" | "xl" };

function Avatar({ name, seed, look = DEFAULT_LOOK, size = "sm" }: Props) {
  const sizeClass = size === "sm" ? "" : ` avatar-${size}`;

  if (look.kind === "photo") {
    return (
      <span className={`avatar${sizeClass} avatar-photo`} aria-hidden="true">
        <img src={look.photo} alt="" draggable={false} />
      </span>
    );
  }

  const color = (look.color === null ? undefined : PALETTE[look.color]) ?? avatarColor(seed ?? name);
  // index.css draws the circle from these: the pale fill and dark letter, and in dark mode a deeper wash of hex
  const style = { "--c": color.hex, "--c-fill": color.fill, "--c-text": color.text } as CSSProperties;
  // Array.from so a name starting with an accented or non-Latin letter keeps the whole character
  const text = look.kind === "emoji" ? look.emoji : (Array.from(name.trim())[0]?.toUpperCase() ?? "?");
  return (
    <span className={`avatar${sizeClass}${look.kind === "emoji" ? " avatar-emoji" : ""}`} style={style} aria-hidden="true">
      {text}
    </span>
  );
}

export default Avatar;
