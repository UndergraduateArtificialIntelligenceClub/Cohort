import type { Wrapped } from "./wrapped";

// The picture people share from term wrapped is the card on the page itself (components/WrappedCard.tsx): its SVG
// is copied, given the Baloo 2 font inside it, and drawn onto a canvas at Instagram story size. Everything happens
// in the browser, so nothing is uploaded anywhere, and what you see is exactly what gets posted.

const SVG_NS = "http://www.w3.org/2000/svg";
// Instagram story size; the card is drawn in these units
export const CARD_W = 1080;
export const CARD_H = 1920;

// The card's looks, which Shuffle steps through. Each is a background, the text on it, the big number's color,
// and the black-and-white pattern behind the number. The colors are CSS variables (src/index.css, "Term wrapped's
// card"), read when the card draws.
export type Pattern = "rings" | "checks" | "rays" | "dots" | "stripes";
export type Look = { bg: string; ink: string; pop: string; pattern: Pattern };
export const LOOKS: Look[] = [
  { bg: "--wrap-lime", ink: "--wrap-ink", pop: "--wrap-purple", pattern: "rings" },
  { bg: "--wrap-ink", ink: "--wrap-paper", pop: "--wrap-lime", pattern: "checks" },
  { bg: "--wrap-purple", ink: "--wrap-ink", pop: "--wrap-butter", pattern: "rays" },
  { bg: "--wrap-orange", ink: "--wrap-ink", pop: "--wrap-sky", pattern: "dots" },
  { bg: "--wrap-paper", ink: "--wrap-ink", pop: "--wrap-pink", pattern: "stripes" },
];

// An SVG drawn as a picture can't load fonts from the page, so the font goes inside it. Google serves Baloo 2 in a
// few files, one per alphabet; the latin one has every character the card uses.
let fontRule: Promise<string> | null = null;
function embeddedFont(): Promise<string> {
  fontRule ??= (async () => {
    const link = document.querySelector<HTMLLinkElement>('link[href*="fonts.googleapis.com/css2"]');
    if (!link) throw new Error("no font link");
    const css = await (await fetch(link.href)).text();
    const latin = css.split("@font-face").find((block) => block.includes("U+0000-00FF"));
    const url = latin?.match(/url\((https:[^)]+)\)/)?.[1];
    if (!url) throw new Error("no latin font");
    const font = await (await fetch(url)).blob();
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(font);
    });
    return `@font-face{font-family:"Baloo 2";font-weight:400 800;src:url(${data}) format("woff2");}`;
  })();
  // A failed try (offline) shouldn't stick: the next Share tries again
  fontRule.catch(() => (fontRule = null));
  return fontRule;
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
  // The page counts the big number up when it opens; the picture always has the final number
  copy.querySelectorAll("[data-final]").forEach((el) => (el.textContent = el.getAttribute("data-final")));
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
