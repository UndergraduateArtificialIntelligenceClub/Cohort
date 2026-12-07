import { useId, type ReactNode, type Ref } from "react";
import { longDate, weekLabel } from "../lib/planner";
import { STREAK_MIN, type Wrapped } from "../lib/wrapped";
import { CARD_H, CARD_SANS, CARD_SERIF, CARD_W, LOOKS, type Look, type Pattern } from "../lib/wrappedImage";

// Term wrapped as one loud poster, drawn as an SVG, made from Cohort's own pieces so it's fun to post and still
// looks like the app: a bold color from the app, a pattern behind the big number made from something in the app
// (see LOOKS in lib/wrappedImage.ts), the number in the heading serif at its heaviest with a hard shadow, and a
// tilted sticker that's a ticked deadline from the calendar. Then the rest of the numbers in big type, and the
// person's own course codes with their calendar colors. Nothing about anyone else, because this gets posted.
// Without `screen` it's the story-sized picture that's shared (lib/wrappedImage.ts). With `screen` it's drawn to
// fill that screen exactly: tall screens (phones) get the story layout with the pattern stretched to fill the
// height, wide ones (computers) put the pattern on the left and the numbers on the right.

const PAD = 72;
const SERIF = `'${CARD_SERIF}', Georgia, serif`;
const SANS = `'${CARD_SANS}', system-ui, sans-serif`;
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
    stats: { x, y: art.y + art.h + 96, w, h: STATS_H },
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
  const wideRows: Stat[] = [];
  if (w.courseNames.length > 0) {
    wideRows.push({
      label: w.courseNames.length === 1 ? "My course" : "My courses",
      value: w.courseNames.join(", "),
      wide: true,
      courses: w.courseNames,
    });
  }
  if (w.style) wideRows.push({ label: "How I get things done", value: w.style, wide: true });
  // Four rows fit: two numbers to a row, and each wide row takes a whole one
  return [...stats.slice(0, (4 - wideRows.length) * 2), ...wideRows];
}

// The course codes, each with a dot in its calendar color, as many to a line as fit at COURSE_SIZE, on at most two
// lines; any left over are counted ("+2") so the codes stay big enough to read on a phone
const COURSE_SIZE = 56;
const COURSE_LINE = 70;
const COURSE_GAP = 36;
const DOT = 30;
const courseWidth = (name: string, size: number) =>
  name.startsWith("+") ? textWidth(name, SANS, 700, size) : (DOT + 14) * (size / COURSE_SIZE) + textWidth(name, SANS, 700, size);
function courseLines(names: string[], width: number): string[][] {
  const lines: string[][] = [];
  const lineWidth = (line: string[]) => line.reduce((sum, name) => sum + courseWidth(name, COURSE_SIZE) + COURSE_GAP, -COURSE_GAP);
  let used = 0;
  for (const name of names) {
    const last = lines[lines.length - 1];
    if (last && lineWidth([...last, name]) <= width) last.push(name);
    else if (lines.length < 2) lines.push([name]);
    else break;
    used++;
  }
  if (used < names.length) {
    const last = lines[lines.length - 1];
    // Make room for "+N" at the end of the last line
    while (last.length > 1 && lineWidth([...last, `+${names.length - used}`]) > width) {
      last.pop();
      used--;
    }
    last.push(`+${names.length - used}`);
  }
  return lines;
}

// Reads the card's colors from the CSS variables, so they live with the rest of the app's colors
function color(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function paletteOf(look: Look) {
  return {
    bg: color(look.bg),
    ink: color(look.ink),
    art: color(look.art),
    mark: color(look.mark),
    pop: color(look.pop),
    shade: color(look.shade),
  };
}
type Palette = ReturnType<typeof paletteOf>;

// Text width in the card's fonts, for shrinking a value until it fits its column. Measured on a canvas, which needs
// the fonts loaded first (Wrapped waits for loadCardFonts()), or it measures the fallback.
let measurer: CanvasRenderingContext2D | null = null;
function textWidth(text: string, font: string, weight: number, size: number): number {
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * size * 0.55;
  measurer.font = `${weight} ${size}px ${font}`;
  return measurer.measureText(text).width;
}

function fit(text: string, font: string, weight: number, max: number, width: number, spacing = 0): number {
  let size = max;
  while (size > 24 && textWidth(text, font, weight, size) + spacing * size * (text.length - 1) > width) size -= 2;
  return size;
}

type Props = {
  stats: Wrapped;
  // Course -> its calendar color (lib/courseColors.ts). A course missing here gets the look's pattern color.
  colors: Record<string, string>;
  look: number;
  // The big number as shown right now: the page counts it up once
  shown: number;
  screen?: Screen;
  ref?: Ref<SVGSVGElement>;
  className?: string;
};

export default function WrappedCard({ stats: w, colors: courseColors, look: lookIndex, shown, screen, ref, className }: Props) {
  // Two cards are on the page at once (the one on screen and the hidden one that's shared), so ids are per card
  const clip = `wrap-${useId().replace(/[^\w-]/g, "")}`;
  const { W, H, head, art, stats: area, foot } = layoutFor(screen);
  const cx = art.x + art.w / 2;
  const cy = art.y + art.h / 2;

  const look = LOOKS[lookIndex % LOOKS.length];
  const c = paletteOf(look);
  // The sticker is the same in every look: a white calendar item with the app's green tick
  const white = color("--wrap-white");
  const green = color("--wrap-green");
  const ink = color("--wrap-ink");

  const heroText = String(w.survived);
  const heroSize = fit(heroText, SERIF, 800, Math.min(640, art.h * 0.74), art.w * 0.78, -0.03);
  const halo = Math.max(14, heroSize * 0.05);
  const drop = Math.max(10, heroSize * 0.035);

  const sticker = w.survived === 1 ? "deadline survived" : "deadlines survived";
  const stickerSize = fit(sticker, SANS, 700, 58, art.w * 0.85 - 180);
  const stickerW = 32 + 68 + 28 + textWidth(sticker, SANS, 700, stickerSize) + 44;
  const stickerX = cx - stickerW / 2;
  const stickerY = art.y + art.h - 62;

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
  const heightOf = (cells: Stat[]) => (cells[0].courses ? 100 + (lines.length - 1) * COURSE_LINE + 34 : ROW_H);
  const total = rows.reduce((sum, cells) => sum + heightOf(cells), 0);
  // Fewer rows are set bigger, so a short term still fills the space instead of leaving a gap
  const k = Math.min(1.7, area.h / total);
  const colW = (area.w - 48) / 2;
  const top = area.y + (area.h - total * k) / 2;
  const rowTops = rows.map((_, r) => top + rows.slice(0, r).reduce((sum, cells) => sum + heightOf(cells), 0) * k);

  // On a narrow phone the buttons sit where the footer goes; the footer is still on the shared picture
  const footRoom = screen ? (screen.buttonsLeft * W) / screen.w - 24 : Infinity;
  const showFoot = foot.x + textWidth("mycohort.ca", SANS, 700, 40) <= footRoom;

  const summary = [`${w.term.label}, wrapped: ${w.survived} ${sticker}`, ...items.map((s) => `${s.label}: ${s.value}`)].join(". ");

  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className={className}>
      <defs>
        <clipPath id={`${clip}-art`}>
          <rect x={art.x} y={art.y} width={art.w} height={art.h} rx="48" />
        </clipPath>
        <clipPath id={`${clip}-mark`}>
          <rect x="3" y="3" width="17" height="17" rx="4" />
        </clipPath>
      </defs>
      <rect width={W} height={H} fill={c.bg} />

      {/* The logo and name, and the term */}
      <Mark x={head.left} y={78} size={68} ink={c.ink} pop={c.pop} clip={`${clip}-mark`} />
      <text x={head.left + 86} y={132} fontFamily={SERIF} fontSize="60" fontWeight="700" fill={c.ink}>
        Cohort
      </text>
      <text x={head.right} y={130} fontFamily={SANS} fontSize="44" fontWeight="600" fill={c.ink} textAnchor="end">
        {w.term.label}
      </text>

      {/* The pattern and the big number. The page gives it a little hop when the look changes (.wrap-art). */}
      <g className="wrap-art">
        <g clipPath={`url(#${clip}-art)`}>
          <rect x={art.x} y={art.y} width={art.w} height={art.h} fill={c.art} />
          <PatternArt pattern={look.pattern} art={art} c={c} names={w.courseNames} courseColors={courseColors} month={w.month} />
          {/* The number: a hard shadow, then the number with a halo in the box's color cut around it */}
          {[true, false].map((shadow) => (
            <text
              key={String(shadow)}
              x={cx + (shadow ? drop : 0)}
              y={cy + heroSize * 0.35 + (shadow ? drop : 0)}
              fontFamily={SERIF}
              fontSize={heroSize}
              fontWeight="800"
              letterSpacing={-heroSize * 0.03}
              textAnchor="middle"
              fill={shadow ? c.shade : c.pop}
              stroke={shadow ? c.shade : c.art}
              strokeWidth={halo * 2}
              strokeLinejoin="round"
              paintOrder="stroke"
            >
              {shown}
            </text>
          ))}
        </g>
      </g>

      {/* The sticker: a ticked deadline, tilted over the pattern's bottom edge, with a hard shadow */}
      <g transform={`rotate(-4 ${cx} ${art.y + art.h})`}>
        <rect x={stickerX + 10} y={stickerY + 12} width={stickerW} height="124" rx="28" fill={c.shade} />
        <rect x={stickerX} y={stickerY} width={stickerW} height="124" rx="28" fill={white} />
        <rect x={stickerX + 32} y={stickerY + 28} width="68" height="68" rx="18" fill={green} />
        <path
          d={`M ${stickerX + 48} ${stickerY + 63} l 12 12 l 24 -26`}
          fill="none"
          stroke={white}
          strokeWidth="9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text x={stickerX + 128} y={stickerY + 62 + stickerSize * 0.35} fontFamily={SANS} fontSize={stickerSize} fontWeight="700" fill={ink}>
          {sticker}
        </text>
      </g>

      {rows.map((cells, r) =>
        cells.map((s, i) => {
          const x = area.x + i * (colW + 48);
          const y = rowTops[r];
          const width = s.wide ? area.w : colW;
          return (
            <g key={s.label}>
              <text x={x} y={y + 36 * k} fontFamily={SANS} fontSize={fit(s.label, SANS, 600, 34 * k, width)} fontWeight="600" fill={c.ink} opacity="0.8">
                {s.label}
              </text>
              {s.courses ? (
                lines.map((line, j) => {
                  const size = COURSE_SIZE * k;
                  const base = y + (100 + j * COURSE_LINE) * k;
                  let left = x;
                  return line.map((name) => {
                    const at = left;
                    left += courseWidth(name, size) + COURSE_GAP * k;
                    const isMore = name.startsWith("+");
                    return (
                      <g key={name}>
                        {!isMore && (
                          <circle
                            cx={at + (DOT * k) / 2}
                            cy={base - size * 0.36}
                            r={(DOT * k) / 2}
                            fill={courseColors[name] ?? c.mark}
                            stroke={c.ink}
                            strokeWidth={3 * k}
                          />
                        )}
                        <text x={isMore ? at : at + (DOT + 14) * k} y={base} fontFamily={SANS} fontSize={size} fontWeight="700" fill={c.ink}>
                          {name}
                        </text>
                      </g>
                    );
                  });
                })
              ) : (
                <text x={x} y={y + 112 * k} fontFamily={SERIF} fontSize={fit(s.value, SERIF, 800, 84 * k, width)} fontWeight="800" fill={c.ink}>
                  {s.value}
                </text>
              )}
            </g>
          );
        })
      )}

      {showFoot && (
        <text x={foot.x} y={foot.y} fontFamily={SANS} fontSize="40" fontWeight="700" fill={c.ink}>
          mycohort.ca
        </text>
      )}
    </svg>
  );
}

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

// The same numbers every time for the same card, so a pattern doesn't jump about when the card redraws
function seeded(seed: number) {
  let s = seed;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

type PatternProps = {
  pattern: Pattern;
  art: Box;
  c: Palette;
  names: string[];
  courseColors: Record<string, string>;
  month: Wrapped["month"];
};

// The pattern behind the number, drawn to cover the box whatever its shape. Each is something from the app.
function PatternArt({ pattern, art, c, names, courseColors, month }: PatternProps) {
  const cx = art.x + art.w / 2;
  const cy = art.y + art.h / 2;
  // Half the box's diagonal: anything drawn out to this from the middle covers every corner
  const reach = Math.hypot(art.w, art.h) / 2;
  const shapes: ReactNode[] = [];
  // The person's course colors where a pattern uses them; with fewer than two, the look's own colors fill in
  const mine = names.flatMap((name) => (courseColors[name] ? [courseColors[name]] : []));
  const colors = mine.length >= 2 ? mine : [c.mark, c.pop, ...mine];
  // Rows and columns from far enough out on every side to cover the box once turned
  const span = Math.ceil(reach / 120) + 1;

  if (pattern === "squares") {
    // The logo's two overlapping squares, tiled at a tilt, the overlap in the bright color
    const step = 176;
    const size = 92;
    const off = Math.round(size * 0.53);
    const n = Math.ceil(reach / step) + 1;
    for (let row = -n; row <= n; row++) {
      for (let col = -n; col <= n; col++) {
        const x = cx + col * step + (row % 2 ? step / 2 : 0) - size;
        const y = cy + row * step - size;
        shapes.push(
          <g key={`${row}-${col}`}>
            <rect x={x} y={y} width={size} height={size} rx="20" fill={c.mark} />
            <rect x={x + off} y={y + off} width={size} height={size} rx="20" fill={c.mark} />
            <rect x={x + off} y={y + off} width={size - off} height={size - off} rx="10" fill={c.pop} />
          </g>
        );
      }
    }
    return <g transform={`rotate(-12 ${cx} ${cy})`}>{shapes}</g>;
  }

  if (pattern === "calendar") {
    // A page of the person's own calendar: their busiest month, each deadline a bar in its course's color
    const start = month?.start ?? `${new Date().toISOString().slice(0, 7)}-01`;
    const [year, mon] = start.split("-").map(Number);
    const first = new Date(Date.UTC(year, mon - 1, 1)).getUTCDay();
    const daysIn = new Date(Date.UTC(year, mon, 0)).getUTCDate();
    const weeks = Math.ceil((first + daysIn) / 7);
    const pad = 32;
    const headH = 56;
    const cellW = (art.w - 2 * pad) / 7;
    const cellH = (art.h - 2 * pad - headH) / weeks;
    const gx = art.x + pad;
    const gy = art.y + pad + headH;
    WEEKDAYS.forEach((d, i) =>
      shapes.push(
        <text key={`wd${i}`} x={gx + i * cellW + 14} y={art.y + pad + 34} fontFamily={SANS} fontSize="28" fontWeight="600" fill={c.ink} opacity="0.4">
          {d}
        </text>
      )
    );
    for (let i = 0; i <= weeks; i++) {
      shapes.push(<line key={`h${i}`} x1={gx} x2={gx + 7 * cellW} y1={gy + i * cellH} y2={gy + i * cellH} stroke={c.mark} strokeWidth="3" />);
    }
    for (let i = 0; i <= 7; i++) {
      shapes.push(<line key={`v${i}`} x1={gx + i * cellW} x2={gx + i * cellW} y1={gy} y2={gy + weeks * cellH} stroke={c.mark} strokeWidth="3" />);
    }
    const barH = Math.max(10, Math.min(22, cellH / 6));
    for (let day = 1; day <= daysIn; day++) {
      const slot = first + day - 1;
      const x = gx + (slot % 7) * cellW;
      const y = gy + Math.floor(slot / 7) * cellH;
      const due = month?.days[`${start.slice(0, 8)}${String(day).padStart(2, "0")}`] ?? [];
      shapes.push(
        <text key={`d${day}`} x={x + 12} y={y + 34} fontFamily={SANS} fontSize="26" fontWeight="500" fill={c.ink} opacity="0.45">
          {day}
        </text>
      );
      const fits = Math.max(0, Math.floor((cellH - 50) / (barH + 6)));
      due.slice(0, fits).forEach((name, j) =>
        shapes.push(
          <rect
            key={`e${day}-${j}`}
            x={x + 8}
            y={y + 48 + j * (barH + 6)}
            width={cellW - 16}
            height={barH}
            rx={barH / 3}
            fill={courseColors[name] ?? c.pop}
          />
        )
      );
    }
    return <>{shapes}</>;
  }

  if (pattern === "ticks") {
    // The app's tick boxes, ticked, with the odd one still to do
    const step = 132;
    const size = 88;
    const random = seeded(7);
    const n = Math.ceil(reach / step) + 1;
    for (let row = -n; row <= n; row++) {
      for (let col = -n; col <= n; col++) {
        const x = cx + col * step - size / 2;
        const y = cy + row * step - size / 2;
        shapes.push(
          random() < 0.12 ? (
            <rect key={`${row}-${col}`} x={x + 4} y={y + 4} width={size - 8} height={size - 8} rx="20" fill="none" stroke={c.mark} strokeWidth="8" />
          ) : (
            <g key={`${row}-${col}`}>
              <rect x={x} y={y} width={size} height={size} rx="22" fill={c.mark} />
              <path
                d={`M ${x + 24} ${y + 46} l 14 14 l 28 -30`}
                fill="none"
                stroke={c.art}
                strokeWidth="10"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          )
        );
      }
    }
    return <g transform={`rotate(-8 ${cx} ${cy})`}>{shapes}</g>;
  }

  if (pattern === "confetti") {
    // Course-color dots and the logo's rounded squares, scattered like confetti
    const random = seeded(11);
    const count = Math.round((art.w * art.h) / 9000);
    for (let i = 0; i < count; i++) {
      const x = art.x + random() * art.w;
      const y = art.y + random() * art.h;
      const r = 10 + random() * 30;
      const fill = colors[i % colors.length];
      const square = random() < 0.3;
      const turn = random() * 90;
      shapes.push(
        square ? (
          <rect key={i} x={x - r} y={y - r} width={r * 2} height={r * 2} rx={r * 0.45} fill={fill} transform={`rotate(${turn} ${x} ${y})`} />
        ) : (
          <circle key={i} cx={x} cy={y} r={r} fill={fill} />
        )
      );
    }
    return <>{shapes}</>;
  }

  // Stripes: thick diagonal bands in the course colors, like a busy week of events stacked up
  for (let i = -span; i <= span; i++) {
    shapes.push(<rect key={i} x={cx + i * 120} y={cy - reach} width="72" height={2 * reach} fill={colors[(i + span) % colors.length]} />);
  }
  return <g transform={`rotate(30 ${cx} ${cy})`}>{shapes}</g>;
}
