import type { Wrapped } from "./wrapped";

// The picture people share from term wrapped is the card itself (components/WrappedCard.tsx) drawn at Instagram
// story size: its SVG is copied, given the app's two fonts inside it, and drawn onto a canvas. Everything happens
// in the browser, so nothing is uploaded anywhere. The wrapped page shows the same card, smaller, as its preview.

const SVG_NS = "http://www.w3.org/2000/svg";
// Instagram story size; the card is drawn in these units
export const CARD_W = 1080;
export const CARD_H = 1920;

// The app's fonts, the same file index.html loads, so the picture is set in the same type as the app.
// The latin part of each has every character the card uses.
export const SERIF = "Source Serif 4";
export const SANS = "IBM Plex Sans";
const FONT_CSS =
  "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=Source+Serif+4:opsz,wght@8..60,600&display=swap";

// The card measures its text on a canvas to fit it, so the fonts must be loaded first, or it measures the
// fallback. The page already asks for them; this waits until they're in. If they can't load, the card uses
// the fallback fonts.
export function loadCardFonts(): Promise<unknown> {
  return Promise.all([
    document.fonts.load(`600 16px "${SERIF}"`),
    document.fonts.load(`500 16px "${SANS}"`),
    document.fonts.load(`600 16px "${SANS}"`),
  ]);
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

// An SVG drawn as a picture can't load fonts from the page, so the fonts go inside it. Google serves each font
// in a few files, one per alphabet; only the latin ones are kept. IBM Plex Sans is one file for every weight,
// listed once per weight, so each file is put in once, covering the weights it was listed for.
let embedded: Promise<string> | null = null;
function embeddedFonts(): Promise<string> {
  embedded ??= (async () => {
    const css = await (await fetch(FONT_CSS)).text();
    const files = new Map<string, { family: string; weights: number[] }>();
    for (const block of css.split("@font-face").filter((b) => b.includes("U+0000-00FF"))) {
      const url = block.match(/url\((https:[^)]+)\)/)?.[1];
      const family = block.match(/font-family:\s*'([^']+)'/)?.[1];
      const weight = Number(block.match(/font-weight:\s*(\d+)/)?.[1] ?? 400);
      if (!url || !family) continue;
      const file = files.get(url) ?? { family, weights: [] };
      file.weights.push(weight);
      files.set(url, file);
    }
    if (files.size === 0) throw new Error("no latin fonts");
    const faces = await Promise.all(
      [...files].map(
        async ([url, { family, weights }]) =>
          `@font-face{font-family:"${family}";font-weight:${Math.min(...weights)} ${Math.max(...weights)};src:url(${await dataUrl(url)}) format("woff2");}`
      )
    );
    return faces.join("");
  })();
  // A failed try (offline) shouldn't stick: the next one tries again
  embedded.catch(() => (embedded = null));
  return embedded;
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
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `My ${w.term.label}, wrapped` });
      return "shared";
    } catch (e) {
      // Closing the share sheet isn't an error
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      // Anything else: fall through and download it
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
  return "saved";
}
