import { useEffect, useState, type CSSProperties } from "react";
import { ITEMS, equipItem, loadOwned, preloadSkin, useLook, type Item } from "../lib/shop";
import { supabaseConfigured } from "../lib/supabase";
import { IconPlus } from "./Icons";

// The themes you own, in the account menu (components/AccountMenu.tsx), so switching is one tap from any page
// instead of Locker, then Shop, then Themes, then Wear. Each tap wears it at once and the menu stays open, so you can
// flip through them over the page you're on. The last tile opens the shop's Themes. Wearing goes through equipItem(),
// the same as the shop's Wear button.

// What I owned when the menu last opened, so it opens with the row already there; checked again on every open
let ownedThemes: Item[] | null = null;

function ThemePicker({ onShop }: { onShop: () => void }) {
  const look = useLook();
  const [owned, setOwned] = useState<Item[] | null>(ownedThemes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!supabaseConfigured) return;
    let live = true;
    loadOwned()
      .then((ids) => {
        ownedThemes = ITEMS.filter((i) => i.kind === "theme" && ids.has(i.id));
        // Their stylesheets are small (under 10 KB each): fetched now, a tap switches with no wait
        ownedThemes.forEach((t) => preloadSkin(t.id));
        if (live) setOwned(ownedThemes);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!supabaseConfigured) return null;
  const current = look?.theme ?? null;

  function wear(id: string | null) {
    if (busy || id === current) return;
    setBusy(true);
    setError("");
    equipItem("theme", id)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  }

  return (
    <div className="theme-picker">
      <span className="theme-picker-label">Theme</span>
      <div className="theme-picker-row" role="group" aria-label="Your themes">
        <Swatch name="Default" className="is-default" on={current === null} onPick={() => wear(null)} />
        {owned?.map((t) => (
          <Swatch key={t.id} name={t.name} style={dotStyle(t)} on={current === t.id} onPick={() => wear(t.id)} />
        ))}
        <button type="button" className="theme-swatch" onClick={onShop}>
          <span className="theme-swatch-dot is-more" aria-hidden="true">
            <IconPlus size={16} />
          </span>
          <span className="theme-swatch-name">{owned?.length ? "More" : "Shop"}</span>
        </button>
      </div>
      {error && (
        <p className="theme-picker-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Swatch(props: { name: string; on: boolean; onPick: () => void; style?: CSSProperties; className?: string }) {
  const { name, on, onPick, style, className } = props;
  return (
    <button type="button" className="theme-swatch" aria-pressed={on} onClick={onPick}>
      <span className={`theme-swatch-dot${className ? ` ${className}` : ""}`} style={style} aria-hidden="true" />
      <span className="theme-swatch-name">{name}</span>
    </button>
  );
}

// A pattern theme shows its own little picture; a solid one its page color and its accent, split on the diagonal
function dotStyle(item: Item): CSSProperties {
  const [page, , accent] = item.swatch ?? [];
  if (item.thumb) return { background: `url("/skins/${item.thumb}") center / cover, ${page}` };
  return { background: `linear-gradient(135deg, ${page} 50%, ${accent} 50%)` };
}

export default ThemePicker;
