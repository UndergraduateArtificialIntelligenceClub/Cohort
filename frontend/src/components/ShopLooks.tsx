import type { CSSProperties } from "react";
import { useMe } from "../lib/avatar";
import { flairOf, loadFont, type Flair as FlairData, type Item, type Look } from "../lib/shop";
import Avatar from "./Avatar";
import { FlairName, Framed, PinnedBadges } from "./Flair";

// Pieces the Shop (pages/Shop.tsx) and the Locker (pages/Rewards.tsx) share: an item's picture on its card, the
// "How classmates see you" panel. What a badge-locked item says about its badge is badgeNote() in lib/shop.ts.

// What an item looks like, on its card
export function ItemPreview({ item, name, look }: { item: Item; name: string; look: Look | null }) {
  const me = useMe();
  switch (item.kind) {
    case "theme": {
      // A little copy of the app in it: the nav, a card and a button on the page, with a pattern theme's art framing
      // the card the way it frames the page. Try shows the real thing.
      const [page, surface, accent, second] = item.swatch ?? [];
      const colors = { "--m-bg": page, "--m-surface": surface, "--m-accent": accent, "--m-second": second } as CSSProperties;
      return (
        <span className={`theme-mock${item.pattern ? ` is-${item.pattern}` : ""}`} style={colors} aria-hidden="true">
          <i className="m-nav">
            <b />
            <b />
            <b />
          </i>
          <i className="m-panel">
            <b className="m-line" />
            <b className="m-line is-short" />
            <b className="m-chip" />
          </i>
        </span>
      );
    }
    case "frame":
      return (
        <Framed frame={item.id}>
          <Avatar name={name} look={me?.look} size="lg" />
        </Framed>
      );
    case "name_color":
      return <FlairName name={name} flair={{ ...flairOf(look), name_color: item.id }} className="text-2xl font-bold tracking-tight" />;
    case "title":
      return (
        <span className="text-center">
          <FlairName name={name} flair={{ ...flairOf(look), title: item.id }} withTitle className="block text-lg font-bold" />
        </span>
      );
    case "app_font": {
      loadFont(item);
      return (
        <span
          className="flex flex-col items-center gap-1 text-center"
          style={{ fontFamily: item.family, fontSizeAdjust: item.adjust ?? undefined }}
        >
          <span className="text-[30px] font-semibold leading-none tracking-tight">Aa</span>
          <span className="text-xs text-ink-2">Lab 4 · due Thu 11:59 PM</span>
        </span>
      );
    }
  }
}

// Your picture, name, title and pinned badges as the people you chat with see them
export function LookPreview({ name, flair, memberNumber }: { name: string; flair: FlairData; memberNumber: number | null }) {
  const me = useMe();
  return (
    <aside className="panel preview-card looks-live" aria-label="How classmates see you">
      <span className="eyebrow">How classmates see you</span>
      <Framed frame={flair.frame}>
        <Avatar name={name} look={me?.look} size="xl" />
      </Framed>
      <div>
        <div className="preview-name">
          <FlairName name={name} flair={flair} withTitle />
        </div>
        <div className="mt-2">
          <PinnedBadges badges={flair.badges} size={26} number={memberNumber} />
        </div>
      </div>
      <div className="preview-bubble">
        <FlairName name={name} flair={flair} className="font-semibold" />
        <div>library at 7? bringing snacks</div>
      </div>
      <p className="muted text-xs">Only people you share a chat with see this. Your theme and app font are just for you.</p>
    </aside>
  );
}
