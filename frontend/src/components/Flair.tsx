import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { BADGES, badgeMeta, type BadgeKey } from "../lib/coins";
import { fontStyle, itemById, loadFont, type Flair } from "../lib/shop";
import BinaryName from "./BinaryName";

// How someone's looks from the shop show next to their first name (lib/shop.ts): a frame around their picture,
// their name in a color and font, a title under it, and up to 3 pinned badges. With no flair, everything looks
// exactly as before.

// A frame around an avatar (or anything round). Moving frames only move inside a .looks-live area (index.css), so a
// chat full of them next to every message stays still and smooth.
export function Framed({ frame, children }: { frame: string | null | undefined; children: ReactNode }) {
  if (!frame || !itemById(frame)) return <>{children}</>;
  return <span className={`framed ${frame}`}>{children}</span>;
}

// Someone's first name in their color and font, with their title under it when `withTitle`. The font is only for
// the name: titles always use the app's own font, so they stay readable.
export function FlairName({
  name,
  flair,
  withTitle = false,
  className = "",
}: {
  name: string;
  flair: Flair | null | undefined;
  withTitle?: boolean;
  className?: string;
}) {
  const font = itemById(flair?.font);
  loadFont(font);
  const style: CSSProperties | undefined = font?.family ? fontStyle(font) : undefined;
  const color = flair?.name_color && itemById(flair.name_color) ? flair.name_color : "";
  const title = itemById(flair?.title)?.text;
  return (
    <>
      <span className={`${className} ${color}`.trim()} style={style}>
        {/* Matrix, the secret badge's name, corrupts into 0s and 1s */}
        {color === "name-glitch" ? <BinaryName name={name} /> : name}
      </span>
      {withTitle && title && (
        <span className="flair-title">{title}</span>
      )}
    </>
  );
}

// A badge's hexagon. size in px. number: the member number First 100 shows as its mark ("1" for #1).
export function BadgeMark({
  badge,
  size = 56,
  locked = false,
  number,
}: {
  badge: BadgeKey;
  size?: number;
  locked?: boolean;
  number?: number | null;
}) {
  if (!BADGES[badge]) return null;
  const meta = badgeMeta(badge, !locked);
  const glyph = badge === "first-100" && number ? String(number) : meta.glyph;
  return (
    <span
      className={`badge-mark tier-${meta.tier}${locked ? " is-locked" : ""}`}
      style={{ "--bs": `${size}px` } as CSSProperties}
      aria-hidden="true"
    >
      {glyph}
    </span>
  );
}

// What a badge means, for its tip: "First 100 · #1 to join Cohort"
function badgeWords(badge: BadgeKey, number?: number | null): { name: string; how: string } {
  const meta = BADGES[badge];
  if (badge === "first-100" && number) return { name: meta.name, how: `#${number} to join Cohort. ${meta.how}.` };
  return { name: meta.name, how: meta.how };
}

// Pinned badges, small, in a row (profile popup, Your profile, the shop preview). Pointing at one, or tapping it
// (phones have no hover), shows its name and what it's for. number: the person's member number, for First 100.
export function PinnedBadges({
  badges,
  size = 22,
  number,
}: {
  badges: string[] | undefined;
  size?: number;
  number?: number | null;
}) {
  const [open, setOpen] = useState<BadgeKey | null>(null);
  const shown = (badges ?? []).filter((b): b is BadgeKey => b in BADGES).slice(0, 3);

  // A tap anywhere else closes the tip
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  if (shown.length === 0) return null;
  return (
    <span className="flair-badges">
      {shown.map((b) => {
        const words = badgeWords(b, number);
        return (
          <span key={b} className={`badge-tip-wrap${open === b ? " is-open" : ""}`}>
            <button
              type="button"
              className="badge-tip-btn"
              aria-label={`${words.name}: ${words.how}`}
              aria-expanded={open === b}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setOpen(open === b ? null : b)}
            >
              <BadgeMark badge={b} size={size} number={number} />
            </button>
            <span className="badge-tip" role="tooltip">
              <b>{words.name}</b>
              <span>{words.how}</span>
            </span>
          </span>
        );
      })}
    </span>
  );
}

// The coin, drawn in CSS (index.css .coin)
export function Coin({ large = false }: { large?: boolean }) {
  return <span className={`coin${large ? " coin-lg" : ""}`} aria-hidden="true" />;
}
