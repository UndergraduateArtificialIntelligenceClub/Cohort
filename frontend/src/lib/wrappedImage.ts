import { APP_NAME } from "./config";
import { weekLabel } from "./planner";
import { STREAK_MIN, type Wrapped } from "./wrapped";

// The picture people share from term wrapped: a tall card (Instagram story size) with a few of their numbers
// and mycohort.ca on it, which is how classmates hear about Cohort. Drawn on a canvas in the browser, so
// nothing is uploaded anywhere. Numbers only: no course names, nothing that says what they're studying.

export const SITE = "mycohort.ca";
const WIDTH = 1080;
const HEIGHT = 1920;
const MARGIN = 96;

// Colors and fonts come from the same CSS variables as the rest of the app (src/index.css), always the light ones:
// the picture is posted to stories and group chats, so it looks the same whatever mode the sharer uses. Read from
// a hidden element marked light, which gets the light colors even when the page is dark.
function lightTokens(): (name: string) => string {
  const probe = document.createElement("div");
  probe.dataset.theme = "light";
  probe.hidden = true;
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const values = new Map<string, string>();
  for (const name of ["--font-heading", "--font-body", "--bg", "--ink", "--ink-2", "--ink-3", "--accent", "--border-strong"]) {
    values.set(name, style.getPropertyValue(name).trim());
  }
  probe.remove();
  return (name) => values.get(name) ?? "";
}

// The few lines that go on the picture: a big number or name, and what it means
export function shareLines(w: Wrapped): { big: string; small: string }[] {
  const lines = [{ big: String(w.survived), small: `deadline${w.survived === 1 ? "" : "s"} survived` }];
  if (w.exams > 0) lines.push({ big: String(w.exams), small: `exam${w.exams === 1 ? "" : "s"} written` });
  if (w.bestStreak >= STREAK_MIN) lines.push({ big: `${w.bestStreak} in a row`, small: "my longest on-time streak" });
  if (w.heaviest) lines.push({ big: weekLabel(w.heaviest.start), small: `my hell week: ${w.heaviest.due} things due` });
  if (w.cookedTimes > 0) {
    lines.push({ big: `${w.cookedTimes}×`, small: `said I was cooked. Survived ${w.cookedTimes === 1 ? "it" : "them all"}.` });
  }
  if (w.style) lines.push({ big: w.style, small: "how I get things done" });
  return lines.slice(0, 4);
}

export async function drawWrappedImage(w: Wrapped): Promise<Blob> {
  // The heading font is a web font; wait for it, or the canvas falls back to a system one
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't make the picture.");

  const token = lightTokens();

  const heading = token("--font-heading");
  const body = token("--font-body");
  const ink = token("--ink");
  const accent = token("--accent");

  ctx.fillStyle = token("--bg");
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // A band of the accent color down the left edge, like a course color on the calendar
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 24, HEIGHT);

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = accent;
  ctx.font = `600 44px ${body}`;
  ctx.fillText(APP_NAME, MARGIN, 190);

  ctx.fillStyle = ink;
  ctx.font = `600 104px ${heading}`;
  ctx.fillText(w.term.label, MARGIN, 360);
  ctx.fillStyle = token("--ink-2");
  ctx.font = `400 60px ${heading}`;
  ctx.fillText("wrapped", MARGIN, 440);

  let y = 680;
  for (const line of shareLines(w)) {
    ctx.fillStyle = ink;
    // Names ("Last-minute legend") and week ranges are longer than a number, so they're set smaller
    ctx.font = `600 ${line.big.length > 5 ? 84 : 168}px ${heading}`;
    ctx.fillText(line.big, MARGIN, y, WIDTH - 2 * MARGIN);
    ctx.fillStyle = token("--ink-2");
    ctx.font = `400 46px ${body}`;
    ctx.fillText(line.small, MARGIN, y + 72, WIDTH - 2 * MARGIN);
    y += 270;
  }

  ctx.fillStyle = token("--border-strong");
  ctx.fillRect(MARGIN, HEIGHT - 250, WIDTH - 2 * MARGIN, 2);
  ctx.fillStyle = ink;
  ctx.font = `600 56px ${body}`;
  ctx.fillText(SITE, MARGIN, HEIGHT - 150);
  ctx.fillStyle = token("--ink-3");
  ctx.font = `400 38px ${body}`;
  ctx.fillText("Every deadline from your syllabi, on one calendar.", MARGIN, HEIGHT - 90, WIDTH - 2 * MARGIN);

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the picture."))), "image/png")
  );
}

// Hand the picture to the phone's share sheet (Instagram, Messages...). Where that isn't possible, mostly on
// computers, download it instead. Returns which happened, for the button's message.
export async function shareWrappedImage(w: Wrapped): Promise<"shared" | "saved" | "cancelled"> {
  const blob = await drawWrappedImage(w);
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
