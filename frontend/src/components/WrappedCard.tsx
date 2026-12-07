import { useId, useMemo, type Ref } from "react";
import { shortDate } from "../lib/planner";
import { styleDetail, wrappedFacts, type Wrapped } from "../lib/wrapped";
import { CARD_H, CARD_W, SANS, SERIF } from "../lib/wrappedImage";

// Term wrapped's shareable picture, drawn as an SVG at Instagram story size in the app's own look: the warm page
// color, white panels with a hairline edge, numbers in the heading serif and the one green accent. From the top:
// the logo and term, the big number with the person's own course codes in their calendar colors, a dot for every
// deadline week by week, then up to four more numbers. Nothing about anyone else, because this gets posted.
// The page shows it small as a preview; lib/wrappedImage.ts turns it into the PNG that's shared.

const PAD = 72;
const INNER = CARD_W - 2 * PAD;
// Inside a panel
const IN = 56;
const RADIUS = 36;
const GAP_MIN = 28;
const TOP = 200;
const FOOT_Y = 1852;
const WEEKS_MIN = 360;
const WEEKS_MAX = 440;
const CELL_H = 200;
const CELL_GAP = 24;
const SERIF_FONT = `'${SERIF}', Georgia, serif`;
const SANS_FONT = `'${SANS}', system-ui, sans-serif`;

// The picture is always in the light theme's colors, whatever theme the app is in: it's one picture for
// everyone who sees it. Read from the CSS variables (src/index.css), so it changes when the app's colors do.
const TOKENS = ["--bg", "--surface", "--subtle", "--border", "--ink", "--ink-2", "--ink-3", "--accent", "--accent-subtle"] as const;
type Colors = Record<(typeof TOKENS)[number], string>;
function lightColors(): Colors {
  const probe = document.createElement("div");
  probe.dataset.theme = "light";
  probe.hidden = true;
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const colors = Object.fromEntries(TOKENS.map((name) => [name, style.getPropertyValue(name).trim()])) as Colors;
  probe.remove();
  return colors;
}

// Text width, for shrinking text until it fits. Measured on a canvas, which needs the fonts loaded first (the
// page waits for loadCardFonts()), or it measures the fallback.
let measurer: CanvasRenderingContext2D | null = null;
function textWidth(text: string, font: string, weight: number, size: number): number {
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * size * 0.55;
  measurer.font = `${weight} ${size}px ${font}`;
  return measurer.measureText(text).width;
}

function fit(text: string, font: string, weight: number, max: number, width: number): number {
  let size = max;
  while (size > 20 && textWidth(text, font, weight, size) > width) size -= 2;
  return size;
}

// The course codes as chips (a dot in the course's color and the code), as many to a line as fit, on at most two
// lines. Any left over are counted in a last chip ("+2"), so the codes stay big enough to read on a phone.
const CHIP_H = 60;
const CHIP_GAP = 14;
const CHIP_SIZE = 30;
type Chip = { text: string; course?: string; x: number; y: number; w: number };
function chipRows(names: string[], width: number): { chips: Chip[]; lines: number } {
  const widthOf = (text: string, dot: boolean) => textWidth(text, SANS_FONT, 600, CHIP_SIZE) + (dot ? 2 * 22 + 24 : 2 * 22);
  const chips: Chip[] = [];
  let x = 0;
  let line = 0;
  for (let i = 0; i < names.length; i++) {
    const w = widthOf(names[i], true);
    if (x > 0 && x + w > width) {
      if (line === 1) {
        // No room on the second line: drop chips until "+N" fits after them
        let more = names.length - i;
        while (chips.length > 0 && x + widthOf(`+${more}`, false) > width) {
          const dropped = chips.pop()!;
          x = dropped.x;
          more++;
        }
        chips.push({ text: `+${more}`, x, y: line, w: widthOf(`+${more}`, false) });
        return { chips, lines: 2 };
      }
      line++;
      x = 0;
    }
    chips.push({ text: names[i], course: names[i], x, y: line, w });
    x += w + CHIP_GAP;
  }
  return { chips, lines: line + 1 };
}

type Props = {
  stats: Wrapped;
  // Course -> its calendar color (lib/courseColors.ts). A course missing here gets a grey dot.
  colors: Record<string, string>;
  ref?: Ref<SVGSVGElement>;
  className?: string;
};

export default function WrappedCard({ stats: w, colors: courseColors, ref, className }: Props) {
  // Each copy of the card needs its own clip id
  const clip = `wrap-${useId().replace(/[^\w-]/g, "")}`;
  const c = useMemo(() => lightColors(), []);

  // ---------- Each block's height, then the blocks spread down the picture ----------
  // Up to four numbers in a 2-by-2 grid; the style takes the last place when there's one, across the whole row
  const style = w.style ? { label: "How I get things done", value: w.style, detail: styleDetail(w) ?? "" } : null;
  const facts = wrappedFacts(w).slice(0, style ? 2 : 4);
  const cells = [...facts.map((f) => ({ ...f, wide: false })), ...(style ? [{ key: "style", ...style, wide: true }] : [])];
  const rows: (typeof cells)[] = [];
  for (const cell of cells) {
    const last = rows[rows.length - 1];
    if (!cell.wide && last && last.length === 1 && !last[0].wide) last.push(cell);
    else rows.push([cell]);
  }
  const statsH = rows.length * CELL_H + Math.max(0, rows.length - 1) * CELL_GAP;

  const headline = w.survived === 1 ? "deadline survived" : "deadlines survived";
  const { chips, lines } = chipRows(w.courseNames, INNER - 2 * IN);
  const chipsH = w.courseNames.length > 0 ? 48 + lines * CHIP_H + (lines - 1) * CHIP_GAP : 0;
  const showWeeks = w.weeks.length >= 2;
  const blockCount = 1 + (showWeeks ? 1 : 0) + (rows.length ? 1 : 0);
  const room = FOOT_Y - 84 - TOP;

  // The big number is as big as fits across the panel, and shrinks if the rest needs the height
  const heroText = String(w.survived);
  const heroRest = (h: number) => 108 + h * 0.72 + 108 + chipsH + IN;
  const heightLeft = room - statsH - (showWeeks ? WEEKS_MIN : 0) - (blockCount - 1) * GAP_MIN;
  const heroSize = Math.min(fit(heroText, SERIF_FONT, 600, 400, INNER - 2 * IN), (heightLeft - heroRest(0)) / 0.72);
  const numberBase = 108 + heroSize * 0.72;
  const headlineBase = numberBase + 108;
  const heroH = heroRest(heroSize);
  const weeksH = showWeeks ? Math.min(WEEKS_MAX, room - heroH - statsH - (blockCount - 1) * GAP_MIN) : 0;

  const used = heroH + weeksH + statsH;
  const gap = blockCount > 1 ? Math.min(64, (room - used) / (blockCount - 1)) : 0;
  const heroY = TOP;
  const weeksY = heroY + heroH + gap;
  const statsY = (showWeeks ? weeksY + weeksH : heroY + heroH) + gap;

  // ---------- The week-by-week dots ----------
  const chartX = PAD + IN;
  const chartW = INNER - 2 * IN;
  const chartTop = weeksY + 112;
  const chartBottom = weeksY + weeksH - 92;
  const most = Math.max(1, ...w.weeks.map((wk) => wk.courses.length));
  const colW = chartW / Math.max(1, w.weeks.length);
  const dot = Math.min(44, colW * 0.62, (chartBottom - chartTop) / (most * 1.25));
  const step = dot * 1.25;
  const heavyIndex = w.heaviest ? w.weeks.findIndex((wk) => wk.start === w.heaviest!.start) : -1;

  const summary = [
    `${w.term.label}, wrapped: ${w.survived} ${headline}`,
    ...(w.courseNames.length ? [`Courses: ${w.courseNames.join(", ")}`] : []),
    ...cells.map((s) => `${s.label}: ${s.value}`),
  ].join(". ");

  const sans = { fontFamily: SANS_FONT };
  const serif = { fontFamily: SERIF_FONT };
  const panel = (y: number, h: number, fill = c["--surface"]) => (
    <rect x={PAD} y={y} width={INNER} height={h} rx={RADIUS} fill={fill} stroke={c["--border"]} strokeWidth="2" />
  );

  return (
    <svg ref={ref} viewBox={`0 0 ${CARD_W} ${CARD_H}`} role="img" aria-label={summary} className={className}>
      <defs>
        <clipPath id={`${clip}-mark`}>
          <rect x="3" y="3" width="17" height="17" rx="4" />
        </clipPath>
      </defs>
      <rect width={CARD_W} height={CARD_H} fill={c["--bg"]} />

      {/* The logo and name, and the term */}
      <g transform={`translate(${PAD - 6} 84) scale(${60 / 32})`}>
        <rect x="3" y="3" width="17" height="17" rx="4" fill={c["--ink"]} />
        <rect x="12" y="12" width="17" height="17" rx="4" fill={c["--ink"]} />
        <rect x="12" y="12" width="17" height="17" rx="4" fill={c["--accent"]} clipPath={`url(#${clip}-mark)`} />
      </g>
      <text x={PAD + 70} y={132} fontSize="50" fontWeight="600" fill={c["--ink"]} {...serif}>
        Cohort
      </text>
      <text x={CARD_W - PAD} y={130} fontSize="34" fontWeight="500" fill={c["--ink-2"]} textAnchor="end" {...sans}>
        {w.term.label}
      </text>

      {/* The big number */}
      {panel(heroY, heroH)}
      <text x={PAD + IN} y={heroY + 92} fontSize="32" fontWeight="600" fill={c["--accent"]} {...sans}>
        My term, wrapped
      </text>
      <text x={PAD + IN - heroSize * 0.03} y={heroY + numberBase} fontSize={heroSize} fontWeight="600" letterSpacing={-heroSize * 0.03} fill={c["--ink"]} {...serif}>
        {heroText}
      </text>
      <text x={PAD + IN} y={heroY + headlineBase} fontSize="72" fontWeight="600" fill={c["--ink"]} {...serif}>
        {headline}
      </text>
      {chips.map((chip) => {
        const x = PAD + IN + chip.x;
        const y = heroY + headlineBase + 48 + chip.y * (CHIP_H + CHIP_GAP);
        return (
          <g key={chip.text}>
            <rect x={x} y={y} width={chip.w} height={CHIP_H} rx="14" fill={c["--subtle"]} />
            {chip.course && <circle cx={x + 22 + 9} cy={y + CHIP_H / 2} r="9" fill={courseColors[chip.course] ?? c["--ink-3"]} />}
            <text x={x + (chip.course ? 22 + 24 + 8 : 22)} y={y + CHIP_H / 2 + CHIP_SIZE * 0.36} fontSize={CHIP_SIZE} fontWeight="600" fill={c["--ink"]} {...sans}>
              {chip.text}
            </text>
          </g>
        );
      })}

      {/* A dot for every deadline, a column for every week, in the courses' colors; the biggest week shaded */}
      {showWeeks && (
        <g>
          {panel(weeksY, weeksH)}
          <text x={PAD + IN} y={weeksY + 76} fontSize="32" fontWeight="600" fill={c["--ink"]} {...sans}>
            Week by week
          </text>
          <text x={CARD_W - PAD - IN} y={weeksY + 76} fontSize="28" fontWeight="500" fill={c["--ink-3"]} textAnchor="end" {...sans}>
            one dot per deadline
          </text>
          {heavyIndex >= 0 && (
            <rect
              x={chartX + heavyIndex * colW + colW * 0.08}
              y={chartBottom - most * step - 12}
              width={colW * 0.84}
              height={most * step + 24}
              rx={Math.min(20, colW * 0.3)}
              fill={c["--accent-subtle"]}
            />
          )}
          {w.weeks.map((wk, i) =>
            wk.courses.map((course, j) => (
              <circle
                key={`${wk.start}-${j}`}
                cx={chartX + i * colW + colW / 2}
                cy={chartBottom - j * step - dot / 2}
                r={dot / 2}
                fill={courseColors[course] ?? c["--ink-3"]}
              />
            ))
          )}
          <line x1={chartX} x2={chartX + chartW} y1={chartBottom + 18} y2={chartBottom + 18} stroke={c["--border"]} strokeWidth="2" />
          <text x={chartX} y={chartBottom + 64} fontSize="26" fontWeight="500" fill={c["--ink-3"]} {...sans}>
            {shortDate(w.weeks[0].start)}
          </text>
          <text x={chartX + chartW} y={chartBottom + 64} fontSize="26" fontWeight="500" fill={c["--ink-3"]} textAnchor="end" {...sans}>
            {shortDate(w.weeks[w.weeks.length - 1].start)}
          </text>
        </g>
      )}

      {/* The other numbers */}
      {rows.map((row, r) =>
        row.map((cell, i) => {
          const cellW = cell.wide ? INNER : (INNER - CELL_GAP) / 2;
          const x = PAD + i * (cellW + CELL_GAP);
          const y = statsY + r * (CELL_H + CELL_GAP);
          const textW = cellW - 2 * 44;
          return (
            <g key={cell.key}>
              <rect
                x={x}
                y={y}
                width={cellW}
                height={CELL_H}
                rx={RADIUS}
                fill={cell.wide ? c["--accent-subtle"] : c["--surface"]}
                stroke={c["--border"]}
                strokeWidth="2"
              />
              <text x={x + 44} y={y + 60} fontSize={fit(cell.label, SANS_FONT, 500, 28, textW)} fontWeight="500" fill={c["--ink-2"]} {...sans}>
                {cell.label}
              </text>
              <text x={x + 44} y={y + 132} fontSize={fit(cell.value, SERIF_FONT, 600, 64, textW)} fontWeight="600" fill={c["--ink"]} {...serif}>
                {cell.value}
              </text>
              <text x={x + 44} y={y + 174} fontSize={fit(cell.detail, SANS_FONT, 400, 26, textW)} fill={c["--ink-3"]} {...sans}>
                {cell.detail}
              </text>
            </g>
          );
        })
      )}

      <text x={PAD} y={FOOT_Y} fontSize="34" fontWeight="600" fill={c["--accent"]} {...sans}>
        mycohort.ca
      </text>
      <text x={CARD_W - PAD} y={FOOT_Y} fontSize="30" fontWeight="500" fill={c["--ink-3"]} textAnchor="end" {...sans}>
        Every deadline, one calendar
      </text>
    </svg>
  );
}
