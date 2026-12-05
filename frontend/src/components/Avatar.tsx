import type { CSSProperties } from "react";
import { DEFAULT_LOOK, type AvatarLook } from "../lib/avatar";
import { PALETTE } from "../lib/courseColors";

// Someone's picture next to their first name: the photo, emoji or colored letter they picked on Manage account
// (lib/avatar.ts), else their first letter in grey. Only ever a first name, never an email (#67). Purely visual:
// the name is always written out next to it.
// size: "sm" in the course list and account button, "lg" in a chat (header and messages), "xl" in the profile
// popup and on Manage account
function Avatar({ name, look = DEFAULT_LOOK, size = "sm" }: { name: string; look?: AvatarLook; size?: "sm" | "lg" | "xl" }) {
  const sizeClass = size === "sm" ? "" : ` avatar-${size}`;

  if (look.kind === "photo") {
    return (
      <span className={`avatar${sizeClass} avatar-photo`} aria-hidden="true">
        <img src={look.photo} alt="" draggable={false} />
      </span>
    );
  }

  const hex = look.color === null ? undefined : PALETTE[look.color]?.hex;
  // index.css tints the circle from --c: a pale wash of the color, with the letter in a dark shade of it
  const style = hex ? ({ "--c": hex } as CSSProperties) : undefined;
  const classes = `avatar${sizeClass}${hex ? " avatar-colored" : ""}${look.kind === "emoji" ? " avatar-emoji" : ""}`;
  // Array.from so a name starting with an accented or non-Latin letter keeps the whole character
  const text = look.kind === "emoji" ? look.emoji : (Array.from(name.trim())[0]?.toUpperCase() ?? "?");
  return (
    <span className={classes} style={style} aria-hidden="true">
      {text}
    </span>
  );
}

export default Avatar;
