import { hasShareSheet, openShareSheet } from "./share";
import type { Wrapped } from "./wrapped";

// The picture people share from term wrapped is the card itself (components/WrappedCard.tsx) drawn at Instagram
// story size: its SVG is copied, given its fonts inside it, and drawn onto a canvas. Everything happens in the
// browser, so nothing is uploaded anywhere. The page shows the same card stretched to fill the screen; the
// picture is always the story-sized one.

const SVG_NS = "http://www.w3.org/2000/svg";
// Instagram story size; the shared card is drawn in these units
export const CARD_W = 1080;
export const CARD_H = 1920;

// The card's looks, which the shuffle button steps through. Each is built from the app's own colors and shapes, so
// a posted card is recognisably Cohort: the green, the warm paper, the course colors, and a pattern behind the
// number made from something in the app (the logo's two squares, a calendar page, ticked boxes, course-color
// dots, stacked course-color stripes). The colors are CSS variables (src/index.css, "Term wrapped's card"), read
// when the card draws.
//   bg: the card; ink: text on it; art: the pattern box's own color; mark: the pattern on it;
//   pop: the big number and the Share button; onPop: text on pop; shade: the number's hard shadow
export type Pattern = "squares" | "calendar" | "ticks" | "confetti" | "stripes";
export type Look = { bg: string; ink: string; art: string; mark: string; pop: string; onPop: string; shade: string; pattern: Pattern };
export const LOOKS: Look[] = [
  {
    bg: "--wrap-green",
    ink: "--wrap-paper",
    art: "--wrap-paper",
    mark: "--wrap-green",
    pop: "--wrap-gold",
    onPop: "--wrap-ink",
    shade: "--wrap-ink",
    pattern: "squares",
  },
  {
    bg: "--wrap-paper",
    ink: "--wrap-ink",
    art: "--wrap-white",
    mark: "--wrap-line",
    pop: "--wrap-green",
    onPop: "--wrap-paper",
    shade: "--wrap-ink",
    pattern: "calendar",
  },
  {
    bg: "--wrap-ink",
    ink: "--wrap-paper",
    art: "--wrap-night",
    mark: "--wrap-mint",
    pop: "--wrap-mint",
    onPop: "--wrap-ink",
    shade: "--wrap-black",
    pattern: "ticks",
  },
  {
    bg: "--wrap-gold",
    ink: "--wrap-ink",
    art: "--wrap-paper",
    mark: "--wrap-ink",
    pop: "--wrap-blue",
    onPop: "--wrap-paper",
    shade: "--wrap-ink",
    pattern: "confetti",
  },
  {
    bg: "--wrap-blue",
    ink: "--wrap-paper",
    art: "--wrap-paper",
    mark: "--wrap-ink",
    pop: "--wrap-gold",
    onPop: "--wrap-ink",
    shade: "--wrap-ink",
    pattern: "stripes",
  },
];

// The card's font: the app's own, Figtree, with its heavy display weights (800 for the big numbers), which the
// rest of the app doesn't use. Only wrapped needs them, so it's loaded when wrapped opens instead of with the app,
// under a name of its own so it can't change the app's text. Google serves it in a few files, one per alphabet;
// the latin one has every character the card uses.
export const CARD_FONT = "Wrapped Figtree";
const FONT_CSS = "https://fonts.googleapis.com/css2?family=Figtree:wght@400..900&display=swap";
const ALIAS: Record<string, string> = { Figtree: CARD_FONT };

type FontFile = { family: string; url: string; weight: string };
let fontFiles: Promise<FontFile[]> | null = null;
function latinFonts(): Promise<FontFile[]> {
  fontFiles ??= (async () => {
    const css = await (await fetch(FONT_CSS)).text();
    const files = new Map<string, FontFile>();
    for (const block of css.split("@font-face").filter((b) => b.includes("U+0000-00FF"))) {
      const url = block.match(/url\((https:[^)]+)\)/)?.[1];
      const family = ALIAS[block.match(/font-family:\s*'([^']+)'/)?.[1] ?? ""];
      const weight = block.match(/font-weight:\s*([\d ]+);/)?.[1].trim();
      if (!url || !family || !weight) continue;
      // Figtree is one file for every weight. Some browsers are sent one block per weight, all pointing at that
      // file: merge them into one range, or the last block's weight would be the only one the card gets.
      const seen = files.get(url)?.weight.split(" ").map(Number) ?? [];
      const all = [...seen, ...weight.split(" ").map(Number)];
      const [min, max] = [Math.min(...all), Math.max(...all)];
      files.set(url, { family, url, weight: min === max ? String(min) : `${min} ${max}` });
    }
    if (files.size === 0) throw new Error("no latin fonts");
    return [...files.values()];
  })();
  // A failed try (offline) shouldn't stick: the next one tries again
  fontFiles.catch(() => (fontFiles = null));
  return fontFiles;
}

// Loads the fonts into the page, so the card measures and draws its text in them. Wrapped waits for this before
// showing the card; if it fails, the card falls back to the system fonts.
let loaded: Promise<void> | null = null;
export function loadCardFonts(): Promise<void> {
  loaded ??= (async () => {
    const faces = (await latinFonts()).map((f) => new FontFace(f.family, `url(${f.url})`, { weight: f.weight }));
    for (const face of await Promise.all(faces.map((face) => face.load()))) document.fonts.add(face);
  })();
  loaded.catch(() => (loaded = null));
  return loaded;
}

async function dataUrl(url: string): Promise<string> {
  const file = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// An SVG drawn as a picture can't load fonts from the page, so the fonts go inside it
async function embeddedFonts(): Promise<string> {
  const faces = await Promise.all(
    (await latinFonts()).map(
      async (f) => `@font-face{font-family:"${f.family}";font-weight:${f.weight};src:url(${await dataUrl(f.url)}) format("woff2");}`
    )
  );
  return faces.join("");
}

export async function drawWrappedCard(card: SVGSVGElement): Promise<Blob> {
  let fonts: string;
  try {
    fonts = await embeddedFonts();
  } catch {
    throw new Error("Couldn't load the fonts for the picture. Check your connection and try again.");
  }
  const copy = card.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", SVG_NS);
  copy.setAttribute("width", String(CARD_W));
  copy.setAttribute("height", String(CARD_H));
  copy.removeAttribute("class");
  const style = document.createElementNS(SVG_NS, "style");
  style.textContent = fonts;
  copy.prepend(style);

  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't make the picture.");
  ctx.drawImage(image, 0, 0, CARD_W, CARD_H);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the picture."))), "image/png")
  );
}

// Hand the picture to the phone's share sheet (Instagram, Messages...). Where that isn't possible, mostly on
// computers, download it instead. Returns which happened, for the button's message.
export async function shareWrappedCard(card: SVGSVGElement, w: Wrapped): Promise<"shared" | "saved" | "cancelled"> {
  const blob = await drawWrappedCard(card);
  const file = new File([blob], `cohort-${w.term.key}-wrapped.png`, { type: "image/png" });
  // On a computer the picture is downloaded: its share menu is no use for posting a story (lib/share.ts)
  if (hasShareSheet() && navigator.canShare?.({ files: [file] })) {
    const how = await openShareSheet({ files: [file], title: `My ${w.term.label}, wrapped` });
    // Couldn't open: fall through and download it
    if (how !== "failed") return how;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
  return "saved";
}
