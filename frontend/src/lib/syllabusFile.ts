// Any file dropped on the Upload page, sorted by what can be done with it. A PDF goes to the backend as it is
// (POST /parse-pdf). A calendar export goes to the calendar import (lib/calendarImport.ts). Everything else
// is turned into text here in the browser and sent like pasted text (POST /parse), so Word documents, slides,
// web pages and plain text files work without the backend having to know about them.
import { isCalendarFile } from "./calendarImport";

export type SyllabusFile =
  | { kind: "pdf"; file: File }
  | { kind: "calendar"; file: File }
  | { kind: "text"; file: File; text: string };

// Same as the backend's limit for a PDF. Bigger than any syllabus, and reading it would freeze the page.
const MAX_FILE_SIZE = 10_000_000;

const PASTE_INSTEAD = "Try saving it as a PDF, or paste the text.";

export async function readSyllabusFile(file: File): Promise<SyllabusFile> {
  const name = file.name.toLowerCase();
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";

  if (isCalendarFile(file)) return { kind: "calendar", file };
  if (file.size > MAX_FILE_SIZE) throw new Error(`That file is too big. ${PASTE_INSTEAD}`);
  if (ext === "pdf" || file.type === "application/pdf") return { kind: "pdf", file };

  const text = await toText(file, ext);
  if (!text.trim()) throw new Error(`Couldn't find any text in that file. ${PASTE_INSTEAD}`);
  return { kind: "text", file, text };
}

async function toText(file: File, ext: string): Promise<string> {
  if (file.type.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp"].includes(ext)) {
    throw new Error("Pictures can't be read yet. Upload the PDF, or paste the text.");
  }
  // Word, PowerPoint and their OpenDocument versions are zip files of XML; only the parts with the words are read
  switch (ext) {
    case "docx":
    case "docm":
    case "dotx":
      return officeText(file, /^word\/(document|footnotes|endnotes)\.xml$/);
    case "pptx":
      return officeText(file, /^ppt\/slides\/slide\d+\.xml$/);
    case "odt":
    case "odp":
      return officeText(file, /^content\.xml$/);
    case "doc":
      throw new Error(`Old Word files (.doc) can't be read. ${PASTE_INSTEAD}`);
    case "xls":
    case "xlsx":
    case "ods":
    case "numbers":
      throw new Error("Spreadsheets can't be read. Save it as a PDF or CSV, or paste the text.");
    case "pages":
    case "key":
      throw new Error(`Pages and Keynote files can't be read. ${PASTE_INSTEAD}`);
  }

  const raw = await plainText(file);
  if (raw === null) throw new Error(`Can't read that kind of file. ${PASTE_INSTEAD}`);
  if (["html", "htm", "xhtml"].includes(ext) || file.type === "text/html") return htmlText(raw);
  if (ext === "rtf" || raw.startsWith("{\\rtf")) return rtfText(raw);
  return raw;
}

// The file's text, or null when it isn't text (a NUL byte, or bytes that aren't valid UTF-8). This is what lets
// any text file through, whatever its extension: .txt, .md, .csv, .tex and so on.
async function plainText(file: File): Promise<string | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function officeText(file: File, parts: RegExp): Promise<string> {
  const { unzipSync, strFromU8 } = await import("fflate");
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => parts.test(f.name) });
  } catch {
    throw new Error(`Couldn't open that file. ${PASTE_INSTEAD}`);
  }
  // Slides in order: slide10 after slide9, not after slide1
  const names = Object.keys(files).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return names.map((n) => xmlText(strFromU8(files[n]))).join("\n\n");
}

// Word's XML keeps each paragraph in <w:p>, PowerPoint's in <a:p>, OpenDocument's in <text:p> and <text:h>.
// Each ends a line. Schedules are usually tables, and a table cell holds paragraphs too, so cells are joined
// first: each table row becomes one line ("Quiz 1, Sept 25, 5%"), not one line per cell, which split a date
// from what's due on it.
const PARAGRAPH_END = /<\/(w:p|a:p|text:p|text:h)>/g;
function xmlText(xml: string): string {
  const text = xml
    // Field codes (the address behind a link) and deleted tracked changes aren't part of what's on the page
    .replace(/<w:(instrText|delText)\b[^>]*>[\s\S]*?<\/w:\1>/g, "")
    // (?<!\/) skips empty cells written as <table:table-cell/>, which have no closing tag
    .replace(/<(w:tc|a:tc|table:table-cell)\b[^>]*(?<!\/)>([\s\S]*?)<\/\1>/g, (_, _tag, cell: string) =>
      `${cell.replace(PARAGRAPH_END, " ").trim()}\t`,
    )
    .replace(/<\/(w:tr|a:tr|table:table-row)>/g, "\n")
    .replace(PARAGRAPH_END, "\n")
    .replace(/<(w:tab|text:tab)\b[^>]*\/>/g, "\t")
    .replace(/<(w:br|w:cr|a:br|text:line-break)\b[^>]*\/>/g, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(text);
}

function htmlText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript, template").forEach((el) => el.remove());
  // textContent runs block elements together, so mark where each one ends first
  doc.querySelectorAll("br, p, div, li, tr, h1, h2, h3, h4, h5, h6, section, article").forEach((el) => el.append("\n"));
  doc.querySelectorAll("td, th").forEach((el) => el.append("\t"));
  return (doc.body?.textContent ?? "").replace(/\n{3,}/g, "\n\n");
}

// Rough, but enough for dates and titles: drop the font and colour tables, turn paragraph marks into new lines,
// and remove the remaining control words and braces. Line breaks in the file itself mean nothing in RTF, except
// after a backslash, where they're a paragraph mark (that's how TextEdit writes them).
const windows1252 = new TextDecoder("windows-1252");
function rtfText(rtf: string): string {
  return rtf
    .replace(/\{\\(\*|fonttbl|colortbl|stylesheet|info)[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, "")
    .replace(/\\\r?\n/g, "\\par ")
    .replace(/\r?\n/g, "")
    .replace(/\\(par|line)\b ?/g, "\n")
    // A table cell ends with \cell and a row with \row
    .replace(/\\(tab|cell)\b ?/g, "\t")
    .replace(/\\row\b ?/g, "\n")
    // Characters outside plain ASCII, like the dash in "Assignment 1 — due", in the Windows character set
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex: string) => windows1252.decode(new Uint8Array([parseInt(hex, 16)])))
    .replace(/\\u(-?\d+)\??/g, (_, n: string) => String.fromCharCode((Number(n) + 65536) % 65536))
    .replace(/\\([{}\\])/g, "$1")
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "");
}

function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (e[0] !== "#") return named[e.toLowerCase()];
    return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}
