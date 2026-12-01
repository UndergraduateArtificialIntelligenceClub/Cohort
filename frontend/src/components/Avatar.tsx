// A study buddy's first letter in a circle, next to their first name (#67: we only ever have a first name,
// never a photo or an email). Purely visual: the name is always written out next to it.
// size: "sm" in the course list, "lg" in a chat (header and messages), "xl" in the profile popup
function Avatar({ name, size = "sm" }: { name: string; size?: "sm" | "lg" | "xl" }) {
  // Array.from so a name starting with an accented or non-Latin letter keeps the whole character
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return (
    <span className={`avatar${size === "sm" ? "" : ` avatar-${size}`}`} aria-hidden="true">
      {initial}
    </span>
  );
}

export default Avatar;
