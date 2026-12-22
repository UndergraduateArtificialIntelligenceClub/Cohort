// Sharing a link or a picture out of Cohort, the same way everywhere.
//
// A phone's share sheet is how people send things there, and it has Copy in it. A computer's isn't the same thing:
// Safari on a Mac opens a small system menu (AirDrop, Mail, Notes...) with no way to copy the link, which is the one
// thing someone at a laptop wants, and other browsers have nothing at all. So the system sheet is only used on touch
// devices. On computers Cohort shows the link itself with a Copy button (components/ShareLink.tsx), or copies it.

export type ShareData = { title: string; text: string; url: string };

// Is this a device whose share sheet is worth opening? Touch first (a phone or tablet), and it has one.
export function hasShareSheet(): boolean {
  return typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
}

// Opens the share sheet. "failed": it couldn't open, so the caller offers the link to copy instead.
export async function openShareSheet(data: ShareData | { files: File[]; title: string }): Promise<"shared" | "cancelled" | "failed"> {
  try {
    await navigator.share(data);
    return "shared";
  } catch (e) {
    // Closing the share sheet isn't an error
    return (e as Error).name === "AbortError" ? "cancelled" : "failed";
  }
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    throw new Error("Couldn't copy. Select the link and copy it yourself.");
  }
}

// The link with its line in front, for pasting into a chat
export const withMessage = ({ text, url }: ShareData) => `${text} ${url}`;
