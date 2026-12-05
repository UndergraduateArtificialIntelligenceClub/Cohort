import { useId, type ReactNode, type Ref } from "react";
import { longDate, weekLabel } from "../lib/planner";
import { STREAK_MIN, type Wrapped } from "../lib/wrapped";
import { CARD_FONT, CARD_H, CARD_W, LOOKS, type Pattern } from "../lib/wrappedImage";

// Term wrapped as one loud poster, drawn as an SVG: a bold black-and-white pattern, the big number in a bright
// color with a chunky outline, a tilted sticker, then the rest of the numbers in big type, and the person's own
// course codes. Nothing about anyone else, because this is the picture that gets posted.
// Without `screen` it's the story-sized picture that's shared (lib/wrappedImage.ts). With `screen` it's drawn to
// fill that screen exactly: tall screens (phones) get the story layout with the pattern stretched to fill the
// height, wide ones (computers) put the pattern on the left and the numbers on the right.

const PAD = 72;
const FONT = `'${CARD_FONT}', system-ui, sans-serif`;
// The story layout's column, and the room it needs under the pattern for the sticker, numbers and footer
const COLUMN = CARD_W;
const BELOW_ART = 976;
const MIN_ART = 600;
// The numbers' area in the story card; rows are set to fill it
const STATS_H = 584;
const ROW_H = 146;

type Box = { x: number; y: number; w: number; h: number };
type Layout = { W: number; H: number; head: { left: number; right: number }; art: Box; stats: Box; foot: Box };

// The screen the card fills, in CSS pixels; how far up from its bottom edge the middle of the page's buttons sits,
// so the footer lines up with them and nothing else goes under them; and where the buttons start from the left
export type Screen = { w: number; h: number; buttons: number; buttonsLeft: number };

function story(W: number, H: number, footUp: number): Layout {
  const x = (W - COLUMN) / 2 + PAD;
  const w = COLUMN - 2 * PAD;
  const art = { x, y: 184, w, h: H - footUp - BELOW_ART };
  return {
    W,
    H,
    head: { left: x, right: x + w },
    art,
    stats: { x, y: art.y + art.h + 86, w, h: STATS_H },
    foot: { x, y: H - footUp, w, h: 0 },
  };
}

function wide(W: number, H: number, footUp: number): Layout {
  const width = Math.min(W, 2160);
  const x0 = (W - width) / 2;
  const half = width / 2;
  // Room under the pattern for the sticker that hangs off its bottom edge
  const art = { x: x0 + PAD, y: 184, w: half - PAD - PAD / 2, h: H - 184 - 150 };
  const sx = x0 + half + PAD;
  const sw = width / 2 - 2 * PAD;
  return {
    W,
    H,
    head: { left: x0 + PAD, right: x0 + width - PAD },
    art,
    stats: { x: sx, y: 224, w: sw, h: H - footUp - 90 - 224 },
    foot: { x: sx, y: H - footUp, w: sw, h: 0 },
  };
}

function layoutFor(screen?: Screen): Layout {
  if (!screen) return story(CARD_W, CARD_H, 64);
  const { w, h, buttons } = screen;
  // Card units per CSS pixel; text sits 14 units below the middle of the buttons, so it lines up with them
  if (w / h >= 1.25) {
    const u = 1080 / h;
    return wide(w * u, 1080, buttons * u + 14);
  }
  let u = COLUMN / w;
  // A squarish screen (a tablet, a small window) can't fit the column at full width with room for the pattern,
  // so the column shrinks and the background fills the sides
  const minH = BELOW_ART + MIN_ART + buttons * u + 14;
  if (h * u < minH) u = minH / h;
  return story(w * u, h * u, buttons * u + 14);
}

// courses: the row of course codes, which wraps onto a second line (courseLines) instead of shrinking
type Stat = { label: string; value: string; wide?: boolean; courses?: string[] };

// The numbers under the big one, in the order they're worth telling. Each shows only when there's something to
// say. Written as "my" and "I", because it's posted by the person it's about.
function cardStats(w: Wrapped): Stat[] {
  const stats: Stat[] = [];
  if (w.heaviest) stats.push({ label: "My biggest week", value: weekLabel(w.heaviest.start) });
  if (w.busiestDay) stats.push({ label: "My busiest day", value: longDate(w.busiestDay.date) });
  if (w.ticked > 0) stats.push({ label: "Ticked done", value: `${Math.round((w.ticked / w.survived) * 100)}%` });
  if (w.bestStreak >= STREAK_MIN) stats.push({ label: "On time in a row", value: String(w.bestStreak) });
  if (w.cookedAnswers > 0) stats.push({ label: w.cookedTimes === 1 ? "Time I was cooked" : "Times I was cooked", value: String(w.cookedTimes) });
  if (w.buddies > 0) stats.push({ label: w.buddies === 1 ? "Study buddy" : "Study buddies", value: String(w.buddies) });
  if (w.helped > 0) stats.push({ label: w.helped === 1 ? "Classmate helped" : "Classmates helped", value: String(w.helped) });
  if (w.exams > 0) stats.push({ label: w.exams === 1 ? "Exam written" : "Exams written", value: String(w.exams) });
  // Rows across the whole card: my courses, then how I get things done
  const wide: Stat[] = [];
  if (w.courseNames.length > 0) {
    wide.push({
      label: w.courseNames.length === 1 ? "My course" : "My courses",
      value: w.courseNames.join(", "),
      wide: true,
      courses: w.courseNames,
    });
  }
  if (w.style) wide.push({ label: "How I get things done", value: w.style, wide: true });
  // Four rows fit: two numbers to a row, and each wide row takes a whole one
  return [...stats.slice(0, (4 - wide.length) * 2), ...wide];
}

// The course codes, as many to a line as fit at COURSE_SIZE, on at most two lines; any left over are counted
// ("+2") so the codes stay big enough to read on a phone
const COURSE_SIZE = 60;
const COURSE_LINE = 68;
function courseLines(names: string[], width: number): string[] {
  const lines: string[] = [];
  let used = 0;
  for (const name of names) {
    const last = lines[lines.length - 1];
    if (last !== undefined && textWidth(`${last} · ${name}`, 800, COURSE_SIZE) <= width) lines[lines.length - 1] = `${last} · ${name}`;
    else if (lines.length < 2) lines.push(name);
    else break;
    used++;
  }
  if (used < names.length) lines[lines.length - 1] += ` +${names.length - used}`;
  return lines;
}

// Reads the card's colors from the CSS variables, so they live with the rest of the app's colors
function color(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// Text width in Baloo 2, for shrinking a value until it fits its column. Measured on a canvas, which needs the
// font loaded first (Wrapped waits for loadCardFont()), or it measures the fallback font.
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

type Props = {
  stats: Wrapped;
  look: number;
  // The big number as shown right now: the page counts it up once
  shown: number;
  screen?: Screen;
  ref?: Ref<SVGSVGElement>;
  className?: string;
};

export default function WrappedCard({ stats: w, look: lookIndex, shown, screen, ref, className }: Props) {
  // Two cards are on the page at once (the one on screen and the hidden one that's shared), so ids are per card
  const clip = `wrap-${useId().replace(/[^\w-]/g, "")}`;
  const { W, H, head, art, stats: area, foot } = layoutFor(screen);
  const cx = art.x + art.w / 2;
  const cy = art.y + art.h / 2;

  const look = LOOKS[lookIndex % LOOKS.length];
  const bg = color(look.bg);
  const ink = color(look.ink);
  const pop = color(look.pop);
  const paper = color("--wrap-paper");
  const black = color("--wrap-ink");

  const heroText = String(w.survived);
  const heroSize = fit(heroText, 800, Math.min(680, art.h * 0.77), art.w * 0.765, -0.04);
  const sticker = w.survived === 1 ? "deadline survived" : "deadlines survived";
  const stickerSize = fit(sticker, 800, 62, art.w * 0.85 - 96);
  const stickerW = textWidth(sticker, 800, stickerSize) + 2 * 48;
  // The scribble was drawn for the story card's pattern box (936 by 880); it grows with the box
  const scribble = Math.max(art.w / 936, art.h / 880);

  const items = cardStats(w);
  // Pair the numbers into rows of two; the style gets a row to itself
  const rows: Stat[][] = [];
  for (const item of items) {
    const last = rows[rows.length - 1];
    if (!item.wide && last && last.length === 1 && !last[0].wide) last.push(item);
    else rows.push([item]);
  }
  // The course row is taller when its codes take two lines
  const courseRow = rows.find((cells) => cells[0].courses)?.[0];
  const lines = courseRow?.courses ? courseLines(courseRow.courses, area.w) : [];
  const heightOf = (cells: Stat[]) => (cells[0].courses ? 102 + (lines.length - 1) * COURSE_LINE + 34 : ROW_H);
  const total = rows.reduce((sum, cells) => sum + heightOf(cells), 0);
  // Fewer rows are set bigger, so a short term still fills the space instead of leaving a gap
  const k = Math.min(1.7, area.h / total);
  const colW = (area.w - 48) / 2;
  const top = area.y + (area.h - total * k) / 2;
  const rowTops = rows.map((_, r) => top + rows.slice(0, r).reduce((sum, cells) => sum + heightOf(cells), 0) * k);

  // On a narrow phone the buttons sit where the footer goes; the footer is still on the shared picture
  const footRoom = screen ? (screen.buttonsLeft * W) / screen.w - 24 : Infinity;
  const showFoot = foot.x + textWidth("mycohort.ca", 700, 40) <= footRoom;

  const summary = [
    `${w.term.label}, wrapped: ${w.survived} ${sticker}`,
    ...items.map((s) => `${s.label}: ${s.value}`),
  ].join(". ");

  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className={className} fontFamily={FONT}>
      <defs>
        <clipPath id={`${clip}-art`}>
          <rect x={art.x} y={art.y} width={art.w} height={art.h} rx="56" />
        </clipPath>
        <clipPath id={`${clip}-mark`}>
          <rect x="3" y="3" width="17" height="17" rx="4" />
        </clipPath>
      </defs>
      <rect width={W} height={H} fill={bg} />

      {/* The logo and name, and the term */}
      <Mark x={head.left} y={80} size={64} ink={ink} pop={pop} clip={`${clip}-mark`} />
      <text x={head.left + 84} y={130} fontSize="54" fontWeight="800" fill={ink}>
        Cohort
      </text>
      <text x={head.right} y={130} fontSize="48" fontWeight="700" fill={ink} textAnchor="end">
        {w.term.label}
      </text>

      {/* The pattern and the big number. The page gives it a little hop when the look changes (.wrap-art). */}
      <g className="wrap-art">
        <g clipPath={`url(#${clip}-art)`}>
          <PatternArt pattern={look.pattern} art={art} ink={black} paper={paper} />
          {/* A scribble in the bright color, outlined, looping behind the number */}
          <g transform={`translate(${cx} ${cy}) scale(${scribble}) translate(-540 -624)`}>
            <path d={SCRIBBLE} fill="none" stroke={black} strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
            <path d={SCRIBBLE} fill="none" stroke={pop} strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" />
          </g>
          {/* The big number: a solid drop shadow, then the bright number with a thick outline */}
          {[true, false].map((shadow) => (
            <text
              key={String(shadow)}
              x={cx + (shadow ? 18 : 0)}
              y={cy + heroSize * 0.34 + (shadow ? 18 : 0)}
              fontSize={heroSize}
              fontWeight="800"
              letterSpacing={-heroSize * 0.04}
              textAnchor="middle"
              fill={shadow ? black : pop}
              stroke={black}
              strokeWidth="26"
              strokeLinejoin="round"
              paintOrder="stroke"
            >
              {shown}
            </text>
          ))}
        </g>
        <rect x={art.x} y={art.y} width={art.w} height={art.h} rx="56" fill="none" stroke={black} strokeWidth="8" />
      </g>

      {/* The sticker, tilted over the pattern's bottom edge */}
      <g transform={`rotate(-5 ${cx} ${art.y + art.h})`}>
        <rect
          x={cx - stickerW / 2}
          y={art.y + art.h - 56}
          width={stickerW}
          height="112"
          rx="56"
          fill={paper}
          stroke={black}
          strokeWidth="8"
        />
        <text x={cx} y={art.y + art.h + stickerSize * 0.355} fontSize={stickerSize} fontWeight="800" fill={black} textAnchor="middle">
          {sticker}
        </text>
      </g>

      {rows.map((cells, r) =>
        cells.map((s, c) => {
          const x = area.x + c * (colW + 48);
          const y = rowTops[r];
          const width = s.wide ? area.w : colW;
          return (
            <g key={s.label}>
              <text x={x} y={y + 36 * k} fontSize={fit(s.label, 600, 34 * k, width)} fontWeight="600" fill={ink} opacity="0.8">
                {s.label}
              </text>
              {s.courses ? (
                lines.map((line, i) => (
                  <text key={line} x={x} y={y + (102 + i * COURSE_LINE) * k} fontSize={fit(line, 800, COURSE_SIZE * k, width)} fontWeight="800" fill={ink}>
                    {line}
                  </text>
                ))
              ) : (
                <text x={x} y={y + 112 * k} fontSize={fit(s.value, 800, 80 * k, width)} fontWeight="800" fill={ink}>
                  {s.value}
                </text>
              )}
            </g>
          );
        })
      )}

      {showFoot && (
        <text x={foot.x} y={foot.y} fontSize="40" fontWeight="700" fill={ink}>
          mycohort.ca
        </text>
      )}
    </svg>
  );
}

const SCRIBBLE =
  "M 40 980 C 180 860 120 700 260 640 C 420 570 520 760 420 820 C 320 880 300 640 470 520 C 640 400 820 560 760 700 C 700 830 560 700 660 560 C 760 420 960 380 1080 300";

// The Cohort mark (Logo in components/Icons.tsx): two overlapping squares, the overlap in the card's bright color
function Mark({ x, y, size, ink, pop, clip }: { x: number; y: number; size: number; ink: string; pop: string; clip: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size / 32})`}>
      <rect x="3" y="3" width="17" height="17" rx="4" fill={ink} />
      <rect x="12" y="12" width="17" height="17" rx="4" fill={ink} />
      <rect x="12" y="12" width="17" height="17" rx="4" fill={pop} clipPath={`url(#${clip})`} />
    </g>
  );
}

// Bold black-and-white patterns behind the number, one per look, drawn to cover the box whatever its shape
function PatternArt({ pattern, art, ink, paper }: { pattern: Pattern; art: Box; ink: string; paper: string }) {
  const cx = art.x + art.w / 2;
  const cy = art.y + art.h / 2;
  // Half the box's diagonal: anything drawn out to this from the middle covers every corner
  const reach = Math.hypot(art.w, art.h) / 2;
  const shapes: ReactNode[] = [];
  if (pattern === "rings") {
    // Rings spreading from the number, alternating black and white
    const outer = 760 + 64 * Math.max(0, Math.ceil((reach - 760) / 64));
    for (let r = outer, i = 0; r > 0; r -= 64, i++) {
      shapes.push(<circle key={r} cx={cx} cy={cy} r={r} fill={i % 2 ? paper : ink} />);
    }
  } else if (pattern === "checks") {
    const cell = 117;
    for (let row = 0; row * cell < art.h; row++) {
      for (let col = 0; col * cell < art.w; col++) {
        if ((row + col) % 2) continue;
        shapes.push(<rect key={`${row}-${col}`} x={art.x + col * cell} y={art.y + row * cell} width={cell} height={cell} fill={ink} />);
      }
    }
  } else if (pattern === "rays") {
    // A sunburst: 28 wedges from the middle
    const n = 28;
    for (let i = 0; i < n; i += 2) {
      const a = (i / n) * Math.PI * 2;
      const b = ((i + 1) / n) * Math.PI * 2;
      const r = reach + 40;
      shapes.push(
        <path
          key={i}
          d={`M ${cx} ${cy} L ${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)} L ${cx + r * Math.cos(b)} ${cy + r * Math.sin(b)} Z`}
          fill={ink}
        />
      );
    }
  } else if (pattern === "dots") {
    // Polka dots, every other row shifted half a step
    const step = 120;
    for (let row = 0; row * step < art.h + step; row++) {
      for (let col = -1; col * step < art.w + step; col++) {
        const x = art.x + col * step + (row % 2 ? step / 2 : 0) + 30;
        shapes.push(<circle key={`${row}-${col}`} cx={x} cy={art.y + row * step + 30} r="38" fill={ink} />);
      }
    }
  } else {
    // Thick diagonal stripes
    const n = Math.ceil(reach / 110) + 1;
    for (let i = -n; i <= n; i++) {
      shapes.push(<rect key={i} x={cx + i * 110} y={cy - reach} width="55" height={2 * reach} fill={ink} />);
    }
    return (
      <>
        <rect x={art.x} y={art.y} width={art.w} height={art.h} fill={paper} />
        <g transform={`rotate(30 ${cx} ${cy})`}>{shapes}</g>
      </>
    );
  }
  return (
    <>
      <rect x={art.x} y={art.y} width={art.w} height={art.h} fill={paper} />
      {shapes}
    </>
  );
}
