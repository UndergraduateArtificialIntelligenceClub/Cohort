import type { CSSProperties, ReactNode } from "react";
import { BADGES, badgeMeta, type BadgeKey } from "../lib/coins";
import { fontStyle, itemById, loadFont, type Flair } from "../lib/shop";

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
        {name}
      </span>
      {withTitle && title && (
        <span className="flair-title">{title}</span>
      )}
    </>
  );
}

// A badge's hexagon. size in px.
export function BadgeMark({ badge, size = 56, locked = false }: { badge: BadgeKey; size?: number; locked?: boolean }) {
  if (!BADGES[badge]) return null;
  const meta = badgeMeta(badge, !locked);
  return (
    <span
      className={`badge-mark tier-${meta.tier}${locked ? " is-locked" : ""}`}
      style={{ "--bs": `${size}px` } as CSSProperties}
      aria-hidden="true"
    >
      {meta.glyph}
    </span>
  );
}

// Pinned badges, small, in a row (profile popup, chat header)
export function PinnedBadges({ badges, size = 22 }: { badges: string[] | undefined; size?: number }) {
  const shown = (badges ?? []).filter((b): b is BadgeKey => b in BADGES).slice(0, 3);
  if (shown.length === 0) return null;
  return (
    <span className="flair-badges" aria-label={`Badges: ${shown.map((b) => BADGES[b].name).join(", ")}`}>
      {shown.map((b) => (
        <span key={b} title={`${BADGES[b].name}: ${BADGES[b].how}`}>
          <BadgeMark badge={b} size={size} />
        </span>
      ))}
    </span>
  );
}

// The coin, drawn in CSS (index.css .coin)
export function Coin({ large = false }: { large?: boolean }) {
  return <span className={`coin${large ? " coin-lg" : ""}`} aria-hidden="true" />;
}
