import { APP_NAME } from "./config";

// Share cards: a story-sized picture of one moment ("Locked in · 1h 45m", "Hell week: 11 deadlines", "31 on time in
// a row"), drawn in whatever theme the person is wearing, for Instagram stories and group chats. Each one is a
// small ad for Cohort that someone chose to post, and a theme from the shop finally shows somewhere other than its
// owner's own screen. components/ShareCards.tsx shows and shares them; lib/moments.ts decides which ones someone
// has today.
//
// What a card may say: the person's own numbers and their own course codes, like term wrapped's picture. Never a
// deadline's name (people type those, and a personal one is nobody's business), never anything about anyone else.
//
// It's drawn on a canvas in the browser from the page's own colors (the CSS variables every theme sets) and, for a
// theme with art, that art from public/skins/. Nothing is uploaded. The text always sits on a panel in the theme's
// own surface color, so it's as readable as the app is in that theme, whatever the art behind it does.

// Instagram story size
export const CARD_W = 1080;
export const CARD_H = 1920;

export type CardKind = "lockin" | "cleared" | "streak" | "hellweek" | "week" | "free" | "term";

export type Card = {
  kind: CardKind;
  // What the picker calls it: "Hell week"
  label: string;
  // Small caps above the number: "LOCKED IN"
  eyebrow: string;
  // The one thing the card is about: "1h 45m", "31", "CMPUT 204"
  big: string;
  // The line under it: "on CMPUT 204"
  note: string;
  // Up to three quieter lines
  lines?: string[];
  // Course codes, as pills
  chips?: string[];
};

type Rgba = [number, number, number, number];
type Palette = Record<"bg" | "surface" | "ink" | "ink2" | "accent" | "glow" | "border", Rgba>;

const TOKENS: Record<keyof Palette, string> = {
  bg: "--bg",
  surface: "--surface",
  ink: "--ink",
  ink2: "--ink-2",
  accent: "--accent",
  glow: "--accent-glow",
  border: "--border-strong",
};

const css = ([r, g, b, a]: Rgba, alpha = 1) => `rgba(${r}, ${g}, ${b}, ${(a / 255) * alpha})`;

// The page's colors as numbers. A theme can write a color any way CSS allows (color-mix, a named color), so each
// one is painted onto a single pixel and read back instead of parsed.
function readPalette(): Palette {
  const probe = document.createElement("i");
  probe.style.display = "none";
  document.body.append(probe);
  const dot = document.createElement("canvas");
  dot.width = dot.height = 1;
  const ctx = dot.getContext("2d", { willReadFrequently: true });
  const palette = {} as Palette;
  for (const key of Object.keys(TOKENS) as (keyof Palette)[]) {
    probe.style.color = `var(${TOKENS[key]})`;
    const color = getComputedStyle(probe).color;
    if (ctx) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      palette[key] = [r, g, b, a];
    } else {
      palette[key] = key === "bg" || key === "surface" ? [245, 245, 241, 255] : [18, 18, 17, 255];
    }
  }
  probe.remove();
  return palette;
}

// A see-through surface (a glass theme) would let the art through behind the text: the panel is painted solid
const solid = ([r, g, b]: Rgba): Rgba => [r, g, b, 255];

async function image(url: string): Promise<HTMLImageElement | null> {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
    return img.naturalWidth > 0 ? img : null;
  } catch {
    // No such file (the site answers with the app's page instead), or offline: the card is drawn without art
    return null;
  }
}

// The art of the theme that's on, if it has any. A painted theme has a tall picture made for phones
// (public/skins/<name>-tall.webp), drawn as it is. One whose page is drawn live (a WebGL sky) only has its small
// shop card picture, so that's stretched into a soft wash of its colors.
// First Love is two skies: its dusk card in dark mode.
async function themeArt(): Promise<{ img: HTMLImageElement; wash: boolean } | null> {
  const root = document.documentElement;
  const skin = root.dataset.skin;
  if (!skin || !/^[a-z0-9-]+$/.test(skin)) return null;
  const tall = await image(`/skins/${skin}-tall.webp`);
  if (tall) return { img: tall, wash: false };
  const dusk = skin === "firstlove" && root.dataset.theme === "dark" ? await image("/skins/firstlove-dusk-card.webp") : null;
  const card = dusk ?? (await image(`/skins/${skin}-card.webp`));
  return card ? { img: card, wash: true } : null;
}

function cover(ctx: CanvasRenderingContext2D, img: CanvasImageSource, iw: number, ih: number, w: number, h: number) {
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function blob(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: Rgba, alpha: number) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  // To the same color at no opacity, not to "transparent" (which is black, and leaves a grey ring)
  glow.addColorStop(0, css(color, alpha));
  glow.addColorStop(1, css(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Letter spacing, where the browser's canvas has it; without it the text is just a little wider
function track(ctx: CanvasRenderingContext2D, px: number) {
  if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${px}px`;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// The logo's two overlapping squares (components/Icons.tsx), in the card's colors
function logo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, ink: string, accent: string) {
  const u = size / 32;
  roundRect(ctx, x + 3 * u, y + 3 * u, 17 * u, 17 * u, 4 * u);
  ctx.fillStyle = ink;
  ctx.fill();
  roundRect(ctx, x + 12 * u, y + 12 * u, 17 * u, 17 * u, 4 * u);
  ctx.fill();
  ctx.save();
  roundRect(ctx, x + 3 * u, y + 3 * u, 17 * u, 17 * u, 4 * u);
  ctx.clip();
  roundRect(ctx, x + 12 * u, y + 12 * u, 17 * u, 17 * u, 4 * u);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.restore();
}

export async function drawCard(card: Card): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't make the picture.");

  const palette = readPalette();
  const bg = solid(palette.bg);
  const surface = solid(palette.surface);
  // The app's own font, whichever one is on (an app font from the shop included), with its heavy weights ready
  const family = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  const font = (weight: number, size: number) => `${weight} ${size}px ${family}`;
  await Promise.all([800, 700, 600, 500].map((w) => document.fonts.load(font(w, 64), card.big).catch(() => [])));

  // ---- Behind the panel: the theme ----
  ctx.fillStyle = css(bg);
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const art = await themeArt();
  if (art?.wash) {
    // A tiny copy scaled all the way up is a blur every browser can do
    const small = document.createElement("canvas");
    small.width = 27;
    small.height = 48;
    const sctx = small.getContext("2d");
    if (sctx) {
      cover(sctx, art.img, art.img.naturalWidth, art.img.naturalHeight, small.width, small.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(small, 0, 0, CARD_W, CARD_H);
    }
  } else if (art) {
    cover(ctx, art.img, art.img.naturalWidth, art.img.naturalHeight, CARD_W, CARD_H);
  }
  // The accent's glow in two corners: all there is on a plain theme, a tint over the art on the others
  const strength = art ? 0.5 : 1;
  blob(ctx, CARD_W * 0.95, CARD_H * 0.08, 900, palette.accent, 0.34 * strength);
  blob(ctx, CARD_W * 0.02, CARD_H * 0.94, 980, palette.glow, 0.3 * strength);

  // ---- The panel's contents, measured first so the panel fits them ----
  const pad = 84;
  const panelW = CARD_W - 2 * 72;
  const inner = panelW - 2 * pad;

  ctx.font = font(800, 320);
  track(ctx, -10);
  let bigSize = 320;
  // The big line shrinks until it fits: "31" is huge, "CMPUT 204" still fits on one line
  while (bigSize > 110 && ctx.measureText(card.big).width > inner) {
    bigSize -= 10;
    ctx.font = font(800, bigSize);
    track(ctx, -bigSize / 32);
  }
  track(ctx, 0);
  ctx.font = font(650, 68);
  const noteLines = wrap(ctx, card.note, inner).slice(0, 2);
  ctx.font = font(500, 44);
  const lines = (card.lines ?? []).filter(Boolean).slice(0, 3).flatMap((line) => wrap(ctx, line, inner).slice(0, 2));

  ctx.font = font(650, 38);
  const chipH = 74;
  const chips = (card.chips ?? []).slice(0, 6);
  const chipRows: { text: string; w: number }[][] = [[]];
  let rowW = 0;
  for (const text of chips) {
    const w = ctx.measureText(text).width + 56;
    if (rowW + w > inner && chipRows[chipRows.length - 1].length > 0) {
      chipRows.push([]);
      rowW = 0;
    }
    chipRows[chipRows.length - 1].push({ text, w });
    rowW += w + 16;
  }
  const chipsH = chips.length === 0 ? 0 : chipRows.length * chipH + (chipRows.length - 1) * 16;

  const eyebrowH = 46;
  const bigH = bigSize * 0.98;
  const noteH = noteLines.length * 82;
  const linesH = lines.length * 62;
  const footH = 150;
  const panelH =
    pad + eyebrowH + 36 + bigH + 30 + noteH + (linesH ? 34 + linesH : 0) + (chipsH ? 48 + chipsH : 0) + 64 + footH;
  const px = (CARD_W - panelW) / 2;
  const py = Math.round((CARD_H - panelH) / 2);

  // ---- The panel ----
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = 90;
  ctx.shadowOffsetY = 36;
  roundRect(ctx, px, py, panelW, panelH, 76);
  ctx.fillStyle = css(surface);
  ctx.fill();
  ctx.restore();
  roundRect(ctx, px + 1.5, py + 1.5, panelW - 3, panelH - 3, 75);
  ctx.strokeStyle = css(palette.border, 0.9);
  ctx.lineWidth = 3;
  ctx.stroke();

  const ink = css(solid(palette.ink));
  const ink2 = css(solid(palette.ink2));
  const accent = css(solid(palette.accent));
  const left = px + pad;
  let y = py + pad;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";

  ctx.font = font(700, 38);
  track(ctx, 5);
  ctx.fillStyle = accent;
  ctx.fillText(card.eyebrow.toUpperCase(), left, y);
  track(ctx, 0);
  y += eyebrowH + 36;

  ctx.font = font(800, bigSize);
  track(ctx, -bigSize / 32);
  ctx.fillStyle = ink;
  ctx.fillText(card.big, left - bigSize * 0.03, y - bigSize * 0.06);
  track(ctx, 0);
  y += bigH + 30;

  ctx.font = font(650, 68);
  track(ctx, -1.5);
  for (const line of noteLines) {
    ctx.fillText(line, left, y);
    y += 82;
  }
  track(ctx, 0);

  if (lines.length) {
    y += 34;
    ctx.font = font(500, 44);
    ctx.fillStyle = ink2;
    for (const line of lines) {
      ctx.fillText(line, left, y);
      y += 62;
    }
  }

  if (chips.length) {
    y += 48;
    ctx.font = font(650, 38);
    ctx.textBaseline = "middle";
    for (const row of chipRows) {
      let x = left;
      for (const chip of row) {
        roundRect(ctx, x, y, chip.w, chipH, chipH / 2);
        ctx.fillStyle = css(palette.accent, 0.13);
        ctx.fill();
        ctx.fillStyle = ink;
        ctx.fillText(chip.text, x + 28, y + chipH / 2 + 2);
        x += chip.w + 16;
      }
      y += chipH + 16;
    }
    ctx.textBaseline = "top";
  }

  // ---- Whose card this is: Cohort's ----
  const footY = py + panelH - footH;
  ctx.fillStyle = css(palette.border, 0.9);
  ctx.fillRect(left, footY, inner, 3);
  logo(ctx, left, footY + 44, 68, ink, accent);
  ctx.textBaseline = "middle";
  ctx.font = font(700, 46);
  track(ctx, -1);
  ctx.fillStyle = ink;
  ctx.fillText(APP_NAME, left + 86, footY + 80);
  track(ctx, 0);
  ctx.font = font(500, 38);
  ctx.fillStyle = ink2;
  ctx.textAlign = "right";
  ctx.fillText("mycohort.ca", left + inner, footY + 80);

  return new Promise((resolve, reject) =>
    canvas.toBlob((made) => (made ? resolve(made) : reject(new Error("Couldn't make the picture."))), "image/png")
  );
}

// Hand the picture to the phone's share sheet (Instagram, Messages...), with a line and a link for the apps that
// take them. Where that isn't possible, mostly on computers, download it. Returns which happened.
export async function shareCard(picture: Blob, card: Card, link: string): Promise<"shared" | "saved" | "cancelled"> {
  const file = new File([picture], `cohort-${card.kind}.png`, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      // The link goes in the text: with a picture attached, several apps drop a separate url
      await navigator.share({ files: [file], text: `${card.eyebrow}: ${card.big} ${card.note}. ${link}` });
      return "shared";
    } catch (e) {
      // Closing the share sheet isn't an error
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      // Anything else: fall through and download it
    }
  }
  savePicture(picture, file.name);
  return "saved";
}

export function savePicture(picture: Blob, name: string) {
  const url = URL.createObjectURL(picture);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}
