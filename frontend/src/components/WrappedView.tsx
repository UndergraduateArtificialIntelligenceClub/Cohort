import { useEffect, useRef, useState, type CSSProperties } from "react";
import { shortDate, weekLabel } from "../lib/planner";
import { styleDetail, wrappedFacts, type Wrapped } from "../lib/wrapped";
import { shareWrappedCard } from "../lib/wrappedImage";
import { IconShare, Logo } from "./Icons";
import WrappedCard from "./WrappedCard";

// Term wrapped as a page like the others: the big number in a panel with your course codes, a dot for every
// deadline week by week, the rest of the numbers as panels, and the picture to share next to them on a computer
// (under them on a phone), in the same order as the picture. Course colors are the ones on your calendar.
export default function WrappedView({ stats: w, colors, preview }: { stats: Wrapped; colors: Record<string, string>; preview: boolean }) {
  const picture = useRef<SVGSVGElement>(null);
  const [sharing, setSharing] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const shown = useCountUp(w.survived);
  const facts = wrappedFacts(w);
  const style = styleDetail(w);
  const most = Math.max(1, ...w.weeks.map((week) => week.courses.length));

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

  const course = (name: string) => ({ "--c": colors[name] }) as CSSProperties;

  return (
    <main className="page wrapped">
      {preview && (
        <p className="notice notice-info wrapped-wide">
          This is {w.term.label} so far. Your real wrapped opens after your last deadline of the term.
        </p>
      )}

      <section className="panel wrapped-hero">
        <p className="wrapped-eyebrow">
          <Logo size={18} />
          {preview ? `${w.term.label} so far` : `${w.term.label}, wrapped`}
        </p>
        <h1 className="wrapped-title">
          <span className="wrapped-number tabular" aria-hidden="true">
            {shown}
          </span>
          <span className="sr-only">{w.survived} </span>
          {w.survived === 1 ? "deadline survived" : "deadlines survived"}
        </h1>
        {w.courseNames.length > 0 && (
          <ul className="wrapped-courses" aria-label="Your courses">
            {w.courseNames.map((name) => (
              <li key={name} className="chip chip-course" style={course(name)}>
                <span className="dot" />
                {name}
              </li>
            ))}
          </ul>
        )}
      </section>

      {w.weeks.length >= 2 && (
        <section className="panel wrapped-weeks">
          <div className="section-head">
            <h2 className="section-title">Week by week</h2>
            <span className="text-xs text-ink-3">One dot per deadline</span>
          </div>
          <ol className="wrapped-chart" style={{ "--most": most } as CSSProperties}>
            {w.weeks.map((week, i) => (
              <li
                key={week.start}
                className={week.start === w.heaviest?.start ? "is-biggest" : undefined}
                style={{ "--i": i } as CSSProperties}
                title={`${weekLabel(week.start)}: ${week.courses.length} due`}
              >
                <span className="sr-only">
                  {weekLabel(week.start)}: {week.courses.length} due
                  {week.start === w.heaviest?.start ? ", your biggest week" : ""}
                </span>
                {week.courses.map((name, j) => (
                  <span key={j} className="dot" style={course(name)} />
                ))}
              </li>
            ))}
          </ol>
          <div className="wrapped-axis" aria-hidden="true">
            <span>{shortDate(w.weeks[0].start)}</span>
            {w.heaviest && <span className="wrapped-axis-biggest">Shaded: your biggest week</span>}
            <span>{shortDate(w.weeks[w.weeks.length - 1].start)}</span>
          </div>
        </section>
      )}

      {(facts.length > 0 || style) && (
        <section className="wrapped-stats" aria-label="Your term in numbers">
          {w.style && (
            <div className="panel wrapped-stat wrapped-style">
              <p className="wrapped-stat-label">How you get things done</p>
              <p className="wrapped-stat-value">{w.style}</p>
              <p className="wrapped-stat-detail">{style}</p>
            </div>
          )}
          {facts.map((fact) => (
            <div key={fact.key} className="panel wrapped-stat">
              <p className="wrapped-stat-label">{fact.label}</p>
              <p className="wrapped-stat-value tabular">{fact.value}</p>
              <p className="wrapped-stat-detail">{fact.detail}</p>
              {fact.key === "ticked" && (
                <span className="wrapped-bar" aria-hidden="true">
                  <span style={{ width: `${(w.ticked / w.survived) * 100}%` }} />
                </span>
              )}
            </div>
          ))}
        </section>
      )}

      <aside className="panel wrapped-share">
        <div>
          <h2 className="section-title">Share your term</h2>
          <p className="mt-1 text-xs text-ink-2">
            A picture of your numbers and course codes, made on your device. Nothing about anyone else is on it.
          </p>
        </div>
        <WrappedCard ref={picture} stats={w} colors={colors} className="wrapped-preview" />
        <button type="button" className="btn btn-primary btn-block" disabled={sharing} onClick={share}>
          {sharing ? <span className="spinner" /> : <IconShare size={16} />}
          Share picture
        </button>
        {note && (
          <p className={`notice ${note.error ? "notice-error" : ""}`} role="status">
            {note.text}
          </p>
        )}
      </aside>
    </main>
  );
}

// The big number counts up once when the page opens, a small "ta-da". With less motion asked for, it's just the
// number. Screen readers get the number from the heading, not the ticking digits.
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
