import { useEffect, useRef, useState } from "react";
import { recentGifIds } from "../lib/chatMessages";
import { openingGifs, searchGifs, type Gif } from "../lib/giphy";
import { IconSearch } from "./Icons";

// The GIF panel for the study buddy chat. The parent renders it inside a position: relative wrapper around
// the composer: on desktop it's a popover above the composer's right edge, on phones a panel the width of
// the screen that takes the keyboard's place, like WhatsApp's. The look is .gif-picker in index.css.
// Before anything is typed it shows the GIFs I last sent, then trending ones. The search box's "Search GIPHY"
// is the credit GIPHY asks for wherever its results are shown.
type Props = { onPick: (gif: Gif) => void; onClose: () => void };

// Results are tagged with the search they answer, so a slow reply to an old search is never shown as the new one
type Result = { query: string; gifs: Gif[] } | { query: string; error: string };

// On a phone the panel takes the keyboard's place, so the search box waits for a tap instead of opening the
// keyboard over the GIFs. Closing a keyboard that opened by itself also left iPhones ignoring swipes on the
// panel, so the GIFs couldn't be scrolled.
const touchScreen = () => window.matchMedia("(pointer: coarse)").matches;

export default function GifPicker({ onPick, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const q = query.trim();

  // Wait until typing pauses before searching (GIPHY's free keys are rate limited), and cancel the request
  // for a search the person has already typed past
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(
      () => {
        // Recent GIFs are a nice extra: if they can't be loaded, trending still shows
        const opening = () => recentGifIds().catch(() => []).then((ids) => openingGifs(ids, ctrl.signal));
        (q ? searchGifs(q, ctrl.signal) : opening()).then(
          (gifs) => setResult({ query: q, gifs }),
          (e: unknown) => {
            if (ctrl.signal.aborted) return;
            setResult({ query: q, error: e instanceof Error ? e.message : "Couldn't load GIFs." });
          }
        );
      },
      q ? 300 : 0
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  // Escape and a tap anywhere else close it. The composer's GIF button is left out (data-gif-toggle) so
  // pressing it toggles the panel instead of closing and reopening it.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Element | null;
      if (!target || root.current?.contains(target) || target.closest("[data-gif-toggle]")) return;
      onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onClose]);

  const loading = result?.query !== q;
  // While a new search loads, the last GIFs stay up so the grid doesn't flash empty on every keystroke
  const gifs = result && "gifs" in result ? result.gifs : null;
  const error = result && "error" in result && !loading ? result.error : null;

  return (
    <div ref={root} className="gif-picker" role="dialog" aria-label="GIFs">
      <div className="input-wrap gif-picker-search">
        <IconSearch />
        <input
          className="input has-icon"
          type="search"
          placeholder="Search GIPHY"
          aria-label="Search GIPHY"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus={!touchScreen()}
          enterKeyHint="search"
        />
      </div>

      <div className="gif-picker-body" aria-busy={loading}>
        {error ? (
          <p className="gif-picker-note">{error}</p>
        ) : gifs === null ? (
          <p className="gif-picker-note">
            <span className="spinner" aria-hidden="true" /> Loading
          </p>
        ) : gifs.length === 0 ? (
          !loading && <p className="gif-picker-note">No GIFs found</p>
        ) : (
          <div className={`gif-picker-grid${loading ? " is-stale" : ""}`}>
            {gifs.map((gif) => (
              <button
                key={gif.id}
                type="button"
                className="gif-picker-item"
                style={{ aspectRatio: `${gif.width} / ${gif.height}` }}
                onClick={() => onPick(gif)}
              >
                <img src={gif.preview} alt={gif.title} width={gif.width} height={gif.height} loading="lazy" decoding="async" />
              </button>
            ))}
          </div>
        )}
      </div>

    </div>
  );
}
