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
  // index.css fills the circle with --c, solid. The letter is white on the darker colors and a deep shade of the
  // color on the light ones (Gold, Sky, Teal...), where white wouldn't read.
  const style = hex ? ({ "--c": hex } as CSSProperties) : undefined;
  const tone = hex ? (isLight(hex) ? " avatar-colored is-light" : " avatar-colored") : "";
  const classes = `avatar${sizeClass}${tone}${look.kind === "emoji" ? " avatar-emoji" : ""}`;
  // Array.from so a name starting with an accented or non-Latin letter keeps the whole character
  const text = look.kind === "emoji" ? look.emoji : (Array.from(name.trim())[0]?.toUpperCase() ?? "?");
  return (
    <span className={classes} style={style} aria-hidden="true">
      {text}
    </span>
  );
}

// Light enough that white text on it falls under about 3:1 (relative luminance over 0.2)
function isLight(hex: string): boolean {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) > 0.2;
}

export default Avatar;
