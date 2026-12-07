import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import type { Wrapped } from "../lib/wrapped";
import { LOOKS, shareWrappedCard } from "../lib/wrappedImage";
import { IconShare, IconShuffle, IconX } from "./Icons";
import WrappedCard, { type Screen } from "./WrappedCard";

// The card over the whole screen, and floating on it the three things to do: close, change its look, share it
type Props = { stats: Wrapped; colors: Record<string, string>; preview: boolean };

export default function WrappedScreen({ stats: w, colors: courseColors, preview }: Props) {
  const navigate = useNavigate();
  const stage = useRef<HTMLDivElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  // The picture that's shared: the same card at story size, kept out of sight
  const picture = useRef<SVGSVGElement>(null);
  const [screen, setScreen] = useState<Screen | null>(null);
  const [look, setLook] = useState(savedLook);
  const [sharing, setSharing] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const shown = useCountUp(w.survived);

  // The card is drawn to the screen's exact shape, so it's redrawn when the window or phone turns
  useLayoutEffect(() => {
    const box = stage.current;
    const bar = buttons.current;
    if (!box || !bar) return;
    const measure = () => {
      const s = box.getBoundingClientRect();
      const b = bar.getBoundingClientRect();
      setScreen({ w: s.width, h: s.height, buttons: s.bottom - (b.top + b.height / 2), buttonsLeft: b.left - s.left });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && navigate("/");
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  function shuffle() {
    const next = (look + 1) % LOOKS.length;
    setLook(next);
    try {
      localStorage.setItem(LOOK_KEY, String(next));
    } catch {
      // Private windows can refuse; the look just isn't remembered
    }
    // A little hop as the pattern changes, so the press is felt
    if (prefersMotion()) {
      stage.current?.querySelector(".wrap-art")?.animate(
        [{ scale: 1 }, { scale: 0.95, rotate: "-1.5deg" }, { scale: 1.02, rotate: "0.5deg" }, { scale: 1, rotate: "0deg" }],
        { duration: 420, easing: "cubic-bezier(0.3, 0, 0.2, 1)" }
      );
    }
  }

  async function share() {
    if (!picture.current) return;
    setSharing(true);
    setNote(null);
    try {
      const result = await shareWrappedCard(picture.current, w);
      // The share sheet says for itself when it worked; a download is silent, so say where it went
      if (result === "saved") setNote({ text: "Saved to your downloads. Post it wherever you like.", error: false });
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : "Couldn't make the picture.", error: true });
    } finally {
      setSharing(false);
    }
  }

  const colors = LOOKS[look];
  return (
    <main
      ref={stage}
      className="wrap-screen"
      style={
        {
          "--wrap-bg": `var(${colors.bg})`,
          "--wrap-pop": `var(${colors.pop})`,
          "--wrap-on-pop": `var(${colors.onPop})`,
        } as CSSProperties
      }
    >
      {/* The card says the term and "wrapped" for itself; the heading is for screen readers */}
      <h1 className="sr-only">{preview ? `${w.term.label} so far` : `${w.term.label}, wrapped`}</h1>
      {screen && <WrappedCard stats={w} colors={courseColors} look={look} shown={shown} screen={screen} className="wrap-card" />}
      <div hidden>
        <WrappedCard ref={picture} stats={w} colors={courseColors} look={look} shown={w.survived} />
      </div>

      {note && (
        <p className={`wrap-note${note.error ? " is-error" : ""}`} role="status">
          {note.text}
        </p>
      )}
      <div ref={buttons} className="wrap-buttons">
        <button type="button" className="wrap-btn wrap-btn-round" aria-label="Close wrapped" title="Close" onClick={() => navigate("/")}>
          <IconX size={20} />
        </button>
        <button type="button" className="wrap-btn wrap-btn-round" aria-label="Change the card's look" title="Change the look" onClick={shuffle}>
          <IconShuffle size={20} />
        </button>
        <button type="button" className="wrap-btn wrap-btn-main" disabled={sharing} onClick={share}>
          {sharing ? <span className="spinner" /> : <IconShare size={18} />}
          Share
        </button>
      </div>
    </main>
  );
}

const LOOK_KEY = "cohort.wrappedLook";
function savedLook(): number {
  try {
    const n = Number(localStorage.getItem(LOOK_KEY));
    return Number.isInteger(n) && n >= 0 && n < LOOKS.length ? n : 0;
  } catch {
    return 0;
  }
}

// The big number counts up once when the page opens, a small "ta-da". With less motion asked for, it's just the
// number. Screen readers get the number from the card's label, not the ticking digits.
function useCountUp(to: number): number {
  const [shown, setShown] = useState(() => (prefersMotion() ? 0 : to));
  useEffect(() => {
    if (!prefersMotion()) return;
    const start = performance.now();
    const length = 900;
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - start) / length);
      // Ease out: fast at first, settling on the number
      setShown(Math.round(to * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return shown;
}

const prefersMotion = () => window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
