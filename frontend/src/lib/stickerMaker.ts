// Turning a photo into a sticker, all in the browser: nothing leaves the device until the finished sticker is
// saved (lib/stickers.ts). No UI here; components/StickerMaker.tsx calls these.
//
// The steps, in order: place the photo in the square (zoom, move, turn), cut it to a shape or keep its own
// transparency (a cut-out PNG, like the iPhone's "Copy subject"), optionally erase a plain background by color,
// add the white die-cut edge, then a caption. Out comes a 512 by 512 WebP (PNG where WebP can't be made) under 1 MB.

export const STICKER_SIZE = 512;
// Room around the picture for the white edge
const PAD = 26;

export type Shape = "cutout" | "circle" | "rounded" | "heart" | "star" | "burst";
export type Edge = "white" | "black" | "none";

export type Placement = {
  // How much bigger than "fits the square" the photo is drawn, from 1
  zoom: number;
  // Where the photo's center is, as a share of the square (0 is the middle)
  x: number;
  y: number;
  // Quarter turns
  turns: number;
};

export type StickerSettings = {
  placement: Placement;
  shape: Shape;
  // 0 is off; otherwise how different a color can be from the background and still be erased, 1 to 100
  erase: number;
  edge: Edge;
  caption: string;
  captionAt: "top" | "bottom";
};

export const DEFAULT_SETTINGS: StickerSettings = {
  placement: { zoom: 1, x: 0, y: 0, turns: 0 },
  shape: "rounded",
  erase: 0,
  edge: "white",
  caption: "",
  captionAt: "bottom",
};

export const MAX_CAPTION = 24;

export async function loadPicture(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("That picture couldn't be opened. Try a JPG or PNG.");
  }
}

// Does the picture already have see-through parts (a cut-out)? Checked on a small copy.
export function hasTransparency(img: HTMLImageElement): boolean {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, 64, 64);
  const data = ctx.getImageData(0, 0, 64, 64).data;
  let clear = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 200) clear++;
  return clear > 64 * 64 * 0.04;
}

function canvas(size = STICKER_SIZE): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  return [c, c.getContext("2d", { willReadFrequently: true })!];
}

// The photo, placed: covering the inner square at zoom 1
function drawPlaced(ctx: CanvasRenderingContext2D, img: HTMLImageElement, p: Placement) {
  const inner = STICKER_SIZE - PAD * 2;
  const sideways = p.turns % 2 === 1;
  const w = sideways ? img.naturalHeight : img.naturalWidth;
  const h = sideways ? img.naturalWidth : img.naturalHeight;
  const scale = (Math.max(inner / w, inner / h)) * p.zoom;
  ctx.save();
  ctx.translate(STICKER_SIZE / 2 + p.x * inner, STICKER_SIZE / 2 + p.y * inner);
  ctx.rotate((p.turns * Math.PI) / 2);
  ctx.drawImage(img, (-img.naturalWidth * scale) / 2, (-img.naturalHeight * scale) / 2, img.naturalWidth * scale, img.naturalHeight * scale);
  ctx.restore();
}

function shapePath(ctx: CanvasRenderingContext2D, shape: Shape) {
  const s = STICKER_SIZE;
  const inner = s - PAD * 2;
  const c = s / 2;
  ctx.beginPath();
  switch (shape) {
    case "circle":
      ctx.arc(c, c, inner / 2, 0, Math.PI * 2);
      break;
    case "rounded":
      ctx.roundRect(PAD, PAD, inner, inner, inner * 0.22);
      break;
    case "heart": {
      // Two round lobes meeting in a point, drawn as four curves
      const w = inner;
      const x0 = PAD;
      const y0 = PAD + w * 0.04;
      ctx.moveTo(c, y0 + w * 0.92);
      ctx.bezierCurveTo(x0 + w * 0.1, y0 + w * 0.62, x0 - w * 0.02, y0 + w * 0.3, x0 + w * 0.2, y0 + w * 0.12);
      ctx.bezierCurveTo(x0 + w * 0.36, y0 - w * 0.02, c - w * 0.06, y0 + w * 0.04, c, y0 + w * 0.22);
      ctx.bezierCurveTo(c + w * 0.06, y0 + w * 0.04, x0 + w * 0.64, y0 - w * 0.02, x0 + w * 0.8, y0 + w * 0.12);
      ctx.bezierCurveTo(x0 + w * 1.02, y0 + w * 0.3, x0 + w * 0.9, y0 + w * 0.62, c, y0 + w * 0.92);
      ctx.closePath();
      break;
    }
    case "star":
    case "burst": {
      const points = shape === "star" ? 5 : 14;
      const outer = inner / 2;
      const innerR = shape === "star" ? outer * 0.5 : outer * 0.84;
      for (let i = 0; i < points * 2; i++) {
        const r = i % 2 === 0 ? outer : innerR;
        const a = (Math.PI * i) / points - Math.PI / 2;
        const px = c + Math.cos(a) * r;
        const py = c + Math.sin(a) * r + (shape === "star" ? inner * 0.04 : 0);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    default:
      ctx.rect(0, 0, s, s);
  }
}

// Erase a plain background: everything joined to the edges of the picture whose color is close to the edges' own
// colors goes see-through. A flood fill from the border, so the same color inside the subject (a white shirt on a
// white wall) stays unless it touches the background.
function eraseBackground(ctx: CanvasRenderingContext2D, tolerance: number) {
  const s = STICKER_SIZE;
  const image = ctx.getImageData(0, 0, s, s);
  const d = image.data;
  const limit = (tolerance / 100) * 160;
  const seen = new Uint8Array(s * s);
  const stack: number[] = [];
  // Seed colors: samples along the border of the placed photo's visible area
  const seeds: [number, number, number][] = [];
  const edge = PAD + 2;
  for (let i = 0; i < 24; i++) {
    const t = edge + ((s - edge * 2) * i) / 23;
    for (const [x, y] of [[t, edge], [t, s - edge - 1], [edge, t], [s - edge - 1, t]]) {
      const k = (Math.round(y) * s + Math.round(x)) * 4;
      if (d[k + 3] > 0) seeds.push([d[k], d[k + 1], d[k + 2]]);
    }
  }
  if (seeds.length === 0) return;
  const close = (k: number) => {
    if (d[k + 3] === 0) return true;
    for (const [r, g, b] of seeds) {
      const dr = d[k] - r;
      const dg = d[k + 1] - g;
      const db = d[k + 2] - b;
      if (Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.7 < limit) return true;
    }
    return false;
  };
  for (let x = 0; x < s; x++) stack.push(x, (s - 1) * s + x);
  for (let y = 0; y < s; y++) stack.push(y * s, y * s + s - 1);
  while (stack.length) {
    const p = stack.pop()!;
    if (seen[p]) continue;
    seen[p] = 1;
    const k = p * 4;
    if (!close(k)) continue;
    d[k + 3] = 0;
    const x = p % s;
    if (x > 0) stack.push(p - 1);
    if (x < s - 1) stack.push(p + 1);
    if (p >= s) stack.push(p - s);
    if (p < s * (s - 1)) stack.push(p + s);
  }
  // Soften the cut by one pixel, so it isn't jagged
  const alpha = new Uint8ClampedArray(s * s);
  for (let p = 0; p < s * s; p++) alpha[p] = d[p * 4 + 3];
  for (let y = 1; y < s - 1; y++) {
    for (let x = 1; x < s - 1; x++) {
      const p = y * s + x;
      if (alpha[p] === 0) continue;
      const around = alpha[p - 1] + alpha[p + 1] + alpha[p - s] + alpha[p + s];
      if (around < 255 * 4) d[p * 4 + 3] = Math.round((alpha[p] * 2 + around) / 6);
    }
  }
  ctx.putImageData(image, 0, 0);
}

// The die-cut edge: the picture's outline, grown outward and filled in one color, drawn under it
function addEdge(source: HTMLCanvasElement, color: string, width: number): HTMLCanvasElement {
  const [silhouette, sctx] = canvas();
  sctx.drawImage(source, 0, 0);
  sctx.globalCompositeOperation = "source-in";
  sctx.fillStyle = color;
  sctx.fillRect(0, 0, STICKER_SIZE, STICKER_SIZE);

  const [out, octx] = canvas();
  const steps = 32;
  for (let r = width; r > 0; r -= Math.max(2, width / 3)) {
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      octx.drawImage(silhouette, Math.cos(a) * r, Math.sin(a) * r);
    }
  }
  // Fill any pinholes left inside the grown edge
  octx.drawImage(silhouette, 0, 0);
  octx.drawImage(source, 0, 0);
  return out;
}

function addCaption(ctx: CanvasRenderingContext2D, text: string, at: "top" | "bottom", dark: boolean) {
  const words = text.trim().toUpperCase();
  if (!words) return;
  let size = 64;
  ctx.font = `900 ${size}px Geist, "Arial Black", Impact, sans-serif`;
  while (ctx.measureText(words).width > STICKER_SIZE - 70 && size > 26) {
    size -= 2;
    ctx.font = `900 ${size}px Geist, "Arial Black", Impact, sans-serif`;
  }
  const y = at === "top" ? PAD + size * 0.95 : STICKER_SIZE - PAD - size * 0.35;
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  ctx.lineWidth = size * 0.28;
  ctx.strokeStyle = dark ? "#ffffff" : "#111111";
  ctx.fillStyle = dark ? "#111111" : "#ffffff";
  ctx.save();
  ctx.translate(STICKER_SIZE / 2, y);
  ctx.rotate(-0.04);
  ctx.strokeText(words, 0, 0);
  ctx.fillText(words, 0, 0);
  ctx.restore();
}

// The finished sticker for these settings, as a canvas (shown in the maker, and exported by exportSticker)
export function renderSticker(img: HTMLImageElement, settings: StickerSettings): HTMLCanvasElement {
  const [base, ctx] = canvas();
  if (settings.shape !== "cutout") {
    shapePath(ctx, settings.shape);
    ctx.save();
    ctx.clip();
    drawPlaced(ctx, img, settings.placement);
    ctx.restore();
  } else {
    drawPlaced(ctx, img, settings.placement);
    // Nothing reaches past the room left for the edge
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillRect(PAD / 2, PAD / 2, STICKER_SIZE - PAD, STICKER_SIZE - PAD);
    ctx.globalCompositeOperation = "source-over";
  }
  if (settings.erase > 0) eraseBackground(ctx, settings.erase);

  let out = base;
  if (settings.edge !== "none") out = addEdge(base, settings.edge === "white" ? "#ffffff" : "#111111", 14);
  if (settings.caption.trim()) {
    const cctx = out.getContext("2d")!;
    addCaption(cctx, settings.caption, settings.captionAt, settings.edge === "black");
  }
  return out;
}

function toBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob(resolve, type, quality));
}

// WebP keeps the see-through parts and is small. Safari can't make WebP, so it gets PNG.
export async function exportSticker(c: HTMLCanvasElement): Promise<Blob> {
  for (const quality of [0.9, 0.8, 0.65]) {
    const webp = await toBlob(c, "image/webp", quality);
    if (webp && webp.type === "image/webp" && webp.size <= 1024 * 1024) return webp;
    if (webp && webp.type !== "image/webp") break;
  }
  const png = await toBlob(c, "image/png");
  if (png && png.size <= 1024 * 1024) return png;
  // Too big as a PNG: make it smaller
  const [small, sctx] = canvas(384);
  sctx.drawImage(c, 0, 0, 384, 384);
  const smaller = await toBlob(small, "image/png");
  if (!smaller) throw new Error("Couldn't make the sticker.");
  return smaller;
}
