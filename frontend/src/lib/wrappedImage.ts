import type { Wrapped } from "./wrapped";

// The picture people share from term wrapped is the card itself (components/WrappedCard.tsx) drawn at Instagram
// story size: its SVG is copied, given the Baloo 2 font inside it, and drawn onto a canvas. Everything happens in
// the browser, so nothing is uploaded anywhere. The page shows the same card stretched to fill the screen; the
// picture is always the story-sized one.

const SVG_NS = "http://www.w3.org/2000/svg";
// Instagram story size; the shared card is drawn in these units
export const CARD_W = 1080;
export const CARD_H = 1920;

// The card's looks, which the shuffle button steps through. Each is a background, the text on it, the big
// number's color, and the black-and-white pattern behind the number. The colors are CSS variables (src/index.css,
// "Term wrapped's card"), read when the card draws.
export type Pattern = "rings" | "checks" | "rays" | "dots" | "stripes";
export type Look = { bg: string; ink: string; pop: string; pattern: Pattern };
export const LOOKS: Look[] = [
  { bg: "--wrap-lime", ink: "--wrap-ink", pop: "--wrap-purple", pattern: "rings" },
  { bg: "--wrap-ink", ink: "--wrap-paper", pop: "--wrap-lime", pattern: "checks" },
  { bg: "--wrap-purple", ink: "--wrap-ink", pop: "--wrap-butter", pattern: "rays" },
  { bg: "--wrap-orange", ink: "--wrap-ink", pop: "--wrap-sky", pattern: "dots" },
  { bg: "--wrap-paper", ink: "--wrap-ink", pop: "--wrap-pink", pattern: "stripes" },
];

// The card's font. Only wrapped uses it, so it's loaded when wrapped opens instead of with the rest of the app.
// Google serves Baloo 2 in a few files, one per alphabet; the latin one has every character the card uses.
export const CARD_FONT = "Baloo 2";
const FONT_CSS = "https://fonts.googleapis.com/css2?family=Baloo+2:wght@400..800&display=swap";

let fontFile: Promise<string> | null = null;
function latinFontUrl(): Promise<string> {
  fontFile ??= (async () => {
    const css = await (await fetch(FONT_CSS)).text();
    const latin = css.split("@font-face").find((block) => block.includes("U+0000-00FF"));
    const url = latin?.match(/url\((https:[^)]+)\)/)?.[1];
    if (!url) throw new Error("no latin font");
    return url;
  })();
  // A failed try (offline) shouldn't stick: the next one tries again
  fontFile.catch(() => (fontFile = null));
  return fontFile;
}

// Loads Baloo 2 into the page, so the card measures and draws its text in it. Wrapped waits for this before
// showing the card; if it fails, the card falls back to the system font.
let loaded: Promise<void> | null = null;
export function loadCardFont(): Promise<void> {
  loaded ??= (async () => {
    const face = new FontFace(CARD_FONT, `url(${await latinFontUrl()})`, { weight: "400 800" });
    document.fonts.add(await face.load());
  })();
  loaded.catch(() => (loaded = null));
  return loaded;
}

// An SVG drawn as a picture can't load fonts from the page, so the font goes inside it
async function embeddedFont(): Promise<string> {
  const font = await (await fetch(await latinFontUrl())).blob();
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(font);
  });
  return `@font-face{font-family:"${CARD_FONT}";font-weight:400 800;src:url(${data}) format("woff2");}`;
}

export async function drawWrappedCard(card: SVGSVGElement): Promise<Blob> {
  let font: string;
  try {
    font = await embeddedFont();
  } catch {
    throw new Error("Couldn't load the font for the picture. Check your connection and try again.");
  }
  const copy = card.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", SVG_NS);
  copy.setAttribute("width", String(CARD_W));
  copy.setAttribute("height", String(CARD_H));
  copy.removeAttribute("class");
  const style = document.createElementNS(SVG_NS, "style");
  style.textContent = font;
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
