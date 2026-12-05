import { useEffect, useState, type ReactNode, type Ref } from "react";
import { longDate, weekLabel } from "../lib/planner";
import { STREAK_MIN, type Wrapped } from "../lib/wrapped";
import { CARD_H, CARD_W, LOOKS, type Pattern } from "../lib/wrappedImage";

// Term wrapped as one tall story card (Instagram story size), drawn as an SVG so the card on the page and the
// picture people share are the same drawing: lib/wrappedImage.ts turns this exact element into the PNG.
// The look is a loud poster: a bold black-and-white pattern, the big number in a bright color with a chunky
// outline, a tilted sticker, then the rest of the numbers in big type. Numbers only, never course names (the
// privacy rules), because this is the picture that gets posted.

const PAD = 72;
const FONT = "'Baloo 2', system-ui, sans-serif";

// The art box near the top, where the pattern and the big number go
const ART = { x: PAD, y: 184, w: CARD_W - 2 * PAD, h: 880 };
const ART_CX = ART.x + ART.w / 2;
const ART_CY = ART.y + ART.h / 2;

type Stat = { label: string; value: string; wide?: boolean };

// The numbers under the big one, in the order they're worth telling. Each shows only when there's something to
// say. Written as "my" and "I", because it's posted by the person it's about.
function cardStats(w: Wrapped): Stat[] {
  const stats: Stat[] = [];
  if (w.heaviest) stats.push({ label: "My biggest week", value: weekLabel(w.heaviest.start) });
  if (w.busiestDay) stats.push({ label: "My busiest day", value: longDate(w.busiestDay.date) });
  if (w.ticked > 0) stats.push({ label: "Ticked done", value: `${Math.round((w.ticked / w.survived) * 100)}%` });
  if (w.bestStreak >= STREAK_MIN) stats.push({ label: "In a row, on time", value: String(w.bestStreak) });
  if (w.cookedAnswers > 0) stats.push({ label: w.cookedTimes === 1 ? "Time I was cooked" : "Times I was cooked", value: String(w.cookedTimes) });
  if (w.buddies > 0) stats.push({ label: w.buddies === 1 ? "Study buddy" : "Study buddies", value: String(w.buddies) });
  if (w.helped > 0) stats.push({ label: w.helped === 1 ? "Classmate helped" : "Classmates helped", value: String(w.helped) });
  if (w.exams > 0) stats.push({ label: w.exams === 1 ? "Exam written" : "Exams written", value: String(w.exams) });
  stats.push({ label: w.courses === 1 ? "Course" : "Courses", value: String(w.courses) });
  // Four rows fit: eight numbers, or six and the style across the last row
  const shown = stats.slice(0, w.style ? 6 : 8);
  if (w.style) shown.push({ label: "How I get things done", value: w.style, wide: true });
  return shown;
}

// Reads the card's colors from the CSS variables, so they live with the rest of the app's colors
function color(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// Text width in Baloo 2, for shrinking a value until it fits its column. Measured on a canvas, which needs the
// font loaded first (useFontReady), or it measures the fallback font.
let measurer: CanvasRenderingContext2D | null = null;
function textWidth(text: string, weight: number, size: number): number {
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * size * 0.55;
  measurer.font = `${weight} ${size}px ${FONT}`;
  return measurer.measureText(text).width;
}

function fit(text: string, weight: number, max: number, width: number, spacing = 0): number {
  let size = max;
  while (size > 24 && textWidth(text, weight, size) + spacing * size * (text.length - 1) > width) size -= 2;
  return size;
}

// Re-renders once Baloo 2 has loaded, so the sizes are measured in the real font
function useFontReady(): boolean {
  const [ready, setReady] = useState(() => document.fonts.check(`800 64px ${FONT}`));
  useEffect(() => {
    if (ready) return;
    let stale = false;
    Promise.all([600, 800].map((weight) => document.fonts.load(`${weight} 64px ${FONT}`)))
      .catch(() => {})
      .then(() => !stale && setReady(true));
    return () => {
      stale = true;
    };
  }, [ready]);
  return ready;
}

type Props = {
  stats: Wrapped;
  look: number;
  // The big number as shown right now: the page counts it up once. The picture always uses the final one.
  shown: number;
  ref?: Ref<SVGSVGElement>;
  className?: string;
};

export default function WrappedCard({ stats: w, look: lookIndex, shown, ref, className }: Props) {
  useFontReady();
  const look = LOOKS[lookIndex % LOOKS.length];
  const bg = color(look.bg);
  const ink = color(look.ink);
  const pop = color(look.pop);
  const paper = color("--wrap-paper");
  const black = color("--wrap-ink");

  const heroText = String(w.survived);
  const heroSize = fit(heroText, 800, 680, ART.w - 220, -0.04);
  const sticker = w.survived === 1 ? "deadline survived" : "deadlines survived";
  const stickerW = textWidth(sticker, 800, 62) + 2 * 48;

  const items = cardStats(w);
  // Pair the numbers into rows of two; the style gets a row to itself
  const rows: Stat[][] = [];
  for (const item of items) {
    const last = rows[rows.length - 1];
    if (!item.wide && last && last.length === 1 && !last[0].wide) last.push(item);
    else rows.push([item]);
  }
  // Fewer rows are set bigger, so a short term still fills the card instead of leaving a gap above the footer
  const k = Math.min(1.7, 4 / rows.length);
  const ROW = 146 * k;
  const colW = (ART.w - 48) / 2;
  // Centered in the space between the sticker and the footer
  const top = 1150 + (4 * 146 - rows.length * ROW) / 2;

  const summary = [
    `${w.term.label}, wrapped: ${w.survived} ${sticker}`,
    ...items.map((s) => `${s.label}: ${s.value}`),
  ].join(". ");

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${CARD_W} ${CARD_H}`}
      role="img"
      aria-label={summary}
      className={className}
      fontFamily={FONT}
    >
      <defs>
        <clipPath id="wrap-art">
          <rect x={ART.x} y={ART.y} width={ART.w} height={ART.h} rx="56" />
        </clipPath>
      </defs>
      <rect width={CARD_W} height={CARD_H} fill={bg} />

      {/* The logo and name, and the term */}
      <Mark x={PAD} y={76} size={64} ink={ink} cut={bg} />
      <text x={PAD + 84} y={130} fontSize="54" fontWeight="800" fill={ink}>
        Cohort
      </text>
      <text x={CARD_W - PAD} y={130} fontSize="48" fontWeight="700" fill={ink} textAnchor="end">
        {w.term.label}
      </text>

      <g clipPath="url(#wrap-art)">
        <PatternArt pattern={look.pattern} ink={black} paper={paper} />
        {/* A scribble in the bright color, outlined, looping behind the number */}
        <path d={SCRIBBLE} fill="none" stroke={black} strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
        <path d={SCRIBBLE} fill="none" stroke={pop} strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" />
        {/* The big number: a solid drop shadow, then the bright number with a thick outline */}
        {[true, false].map((shadow) => (
          <text
            key={String(shadow)}
            x={ART_CX + (shadow ? 18 : 0)}
            y={ART_CY + heroSize * 0.34 + (shadow ? 18 : 0)}
            fontSize={heroSize}
            fontWeight="800"
            letterSpacing={-heroSize * 0.04}
            textAnchor="middle"
            fill={shadow ? black : pop}
            stroke={black}
            strokeWidth="26"
            strokeLinejoin="round"
            paintOrder="stroke"
            data-final={heroText}
          >
            {shown}
          </text>
        ))}
      </g>
      <rect x={ART.x} y={ART.y} width={ART.w} height={ART.h} rx="56" fill="none" stroke={black} strokeWidth="8" />

      {/* The sticker, tilted over the art's bottom edge */}
      <g transform={`rotate(-5 ${ART_CX} ${ART.y + ART.h})`}>
        <rect
          x={ART_CX - stickerW / 2}
          y={ART.y + ART.h - 56}
          width={stickerW}
          height="112"
          rx="56"
          fill={paper}
          stroke={black}
          strokeWidth="8"
        />
        <text x={ART_CX} y={ART.y + ART.h + 22} fontSize="62" fontWeight="800" fill={black} textAnchor="middle">
          {sticker}
        </text>
      </g>

      {rows.map((row, r) =>
        row.map((s, c) => {
          const x = PAD + c * (colW + 48);
          const y = top + r * ROW;
          const width = s.wide ? ART.w : colW;
          return (
            <g key={s.label}>
              <text x={x} y={y + 36 * k} fontSize={34 * k} fontWeight="600" fill={ink} opacity="0.8">
                {s.label}
              </text>
              <text x={x} y={y + 112 * k} fontSize={fit(s.value, 800, 80 * k, width)} fontWeight="800" fill={ink}>
                {s.value}
              </text>
            </g>
          );
        })
      )}

      <text x={PAD} y={CARD_H - 64} fontSize="40" fontWeight="700" fill={ink}>
        mycohort.ca
      </text>
    </svg>
  );
}

const SCRIBBLE =
  "M 40 980 C 180 860 120 700 260 640 C 420 570 520 760 420 820 C 320 880 300 640 470 520 C 640 400 820 560 760 700 C 700 830 560 700 660 560 C 760 420 960 380 1080 300";

// The Cohort mark (Logo in components/Icons.tsx): two rounded squares with their overlap cut out in the card's own color
function Mark({ x, y, size, ink, cut }: { x: number; y: number; size: number; ink: string; cut: string }) {
  const s = size / 32;
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <defs>
        <clipPath id="wrap-mark">
          <rect x="3" y="3" width="17" height="17" rx="4" />
        </clipPath>
      </defs>
      <rect x="3" y="3" width="17" height="17" rx="4" fill={ink} />
      <rect x="12" y="12" width="17" height="17" rx="4" fill={ink} />
      <rect x="12" y="12" width="17" height="17" rx="4" fill={cut} clipPath="url(#wrap-mark)" />
    </g>
  );
}

// Bold black-and-white patterns behind the number, one per look
function PatternArt({ pattern, ink, paper }: { pattern: Pattern; ink: string; paper: string }) {
  const shapes: ReactNode[] = [];
  if (pattern === "rings") {
    // Rings spreading from the number, alternating black and white
    for (let r = 760, i = 0; r > 0; r -= 64, i++) {
      shapes.push(<circle key={r} cx={ART_CX} cy={ART_CY} r={r} fill={i % 2 ? paper : ink} />);
    }
  } else if (pattern === "checks") {
    const cell = 117;
    for (let row = 0; row * cell < ART.h; row++) {
      for (let col = 0; col * cell < ART.w; col++) {
        if ((row + col) % 2) continue;
        shapes.push(
          <rect key={`${row}-${col}`} x={ART.x + col * cell} y={ART.y + row * cell} width={cell} height={cell} fill={ink} />
        );
      }
    }
  } else if (pattern === "rays") {
    // A sunburst: 28 wedges from the middle
    const n = 28;
    for (let i = 0; i < n; i += 2) {
      const a = (i / n) * Math.PI * 2;
      const b = ((i + 1) / n) * Math.PI * 2;
      const r = 1200;
      shapes.push(
        <path
          key={i}
          d={`M ${ART_CX} ${ART_CY} L ${ART_CX + r * Math.cos(a)} ${ART_CY + r * Math.sin(a)} L ${ART_CX + r * Math.cos(b)} ${ART_CY + r * Math.sin(b)} Z`}
          fill={ink}
        />
      );
    }
  } else if (pattern === "dots") {
    // Polka dots, every other row shifted half a step
    const step = 120;
    for (let row = 0; row * step < ART.h + step; row++) {
      for (let col = -1; col * step < ART.w + step; col++) {
        const x = ART.x + col * step + (row % 2 ? step / 2 : 0) + 30;
        shapes.push(<circle key={`${row}-${col}`} cx={x} cy={ART.y + row * step + 30} r="38" fill={ink} />);
      }
    }
  } else {
    // Thick diagonal stripes
    for (let i = -12; i < 24; i++) {
      shapes.push(<rect key={i} x={ART.x + i * 110} y={ART.y - 600} width="55" height="2200" fill={ink} />);
    }
    return (
      <>
        <rect x={ART.x} y={ART.y} width={ART.w} height={ART.h} fill={paper} />
        <g transform={`rotate(30 ${ART_CX} ${ART_CY})`}>{shapes}</g>
      </>
    );
  }
  return (
    <>
      <rect x={ART.x} y={ART.y} width={ART.w} height={ART.h} fill={paper} />
      {shapes}
    </>
  );
}
