// Splits a chat message into plain text, formatting and code, the way Discord does: ``` fenced blocks ```,
// `inline code`, **bold**, *italic* and ||spoilers||. Classmates paste code to each other and stress a word, and the
// message box's toolbar (components/ChatComposer.tsx) writes these markers for them. No other markdown, and the rules
// are strict so ordinary text stays exactly as typed: a pair of markers sits on one line, hugs the words it wraps
// ("a || b" and a lone "*" stay text) and never starts or ends inside a word ("2*3*4" stays maths). Anything
// inside code is code.

export type Style = "bold" | "italic" | "spoiler";

export type InlinePart =
  | { kind: "text"; text: string }
  | { kind: "inline"; code: string }
  | { kind: Style; parts: InlinePart[] };

export type TextPart = InlinePart | { kind: "block"; lang: string | null; code: string };

const FENCE = "```";
// A language name on the opening fence line: one word such as "python", "c++", "c#" or "objective-c".
const LANG_NAME = /^[A-Za-z0-9_+#.-]+$/;

export function parseMessageText(body: string): TextPart[] {
  pairSteps = PAIR_STEPS;
  const parts: TextPart[] = [];
  let pos = 0;

  while (pos < body.length) {
    const open = body.indexOf(FENCE, pos);
    if (open === -1) {
      pushText(parts, body.slice(pos));
      break;
    }

    // The newline that ends the line before a block belongs to the fence, not the text, otherwise the
    // bubble shows an empty line above the block.
    pushText(parts, trimTrailingNewline(body.slice(pos, open)));

    let start = open + FENCE.length;
    let lang: string | null = null;
    // "```python\n" names a language and "```\n" names none; either way the code starts on the next line.
    // "```print(1)```" on one line is all code.
    const lineEnd = body.indexOf("\n", start);
    if (lineEnd !== -1) {
      const firstLine = body.slice(start, lineEnd).trim();
      if (firstLine === "" || LANG_NAME.test(firstLine)) {
        lang = firstLine === "" ? null : firstLine.toLowerCase();
        start = lineEnd + 1;
      }
    }

    // A fence nobody closed runs to the end of the message, so a half-pasted snippet still shows as code.
    const close = body.indexOf(FENCE, start);
    const end = close === -1 ? body.length : close;
    parts.push({ kind: "block", lang, code: trimTrailingNewline(body.slice(start, end)) });

    pos = close === -1 ? body.length : close + FENCE.length;
    // Same as above: the newline after the closing fence would be an empty line under the block.
    if (body[pos] === "\n") pos += 1;
    else if (body.startsWith("\r\n", pos)) pos += 2;
  }

  return parts;
}

// Adds text a line at a time, since formatting never runs from one line onto the next
function pushText(parts: TextPart[], text: string) {
  text.split("\n").forEach((line, i) => {
    if (i > 0) pushPlain(parts, "\n");
    for (const part of parseLine(line, 0, line.length)) {
      if (part.kind === "text") pushPlain(parts, part.text);
      else parts.push(part);
    }
  });
}

function pushPlain(parts: TextPart[], text: string) {
  const last = parts[parts.length - 1];
  if (last?.kind === "text") last.text += text;
  else if (text) parts.push({ kind: "text", text });
}

// line[from, to) as text, `inline code` and formatting, which can nest: ||**bold** inside a spoiler||
function parseLine(line: string, from: number, to: number): InlinePart[] {
  const parts: InlinePart[] = [];
  let i = from;
  let plainFrom = from;
  while (i < to) {
    const found = codeAt(line, i, to) ?? styleAt(line, i, to);
    if (!found) {
      // A run of stars that pairs with nothing stays text as a whole, so "***" can't half-match later
      i += line[i] === "*" ? starRun(line, i, to) : 1;
      continue;
    }
    if (i > plainFrom) pushPlain(parts, line.slice(plainFrom, i));
    parts.push(found.part);
    i = plainFrom = found.end;
  }
  if (to > plainFrom) pushPlain(parts, line.slice(plainFrom, to));
  return parts;
}

type Found = { part: InlinePart; end: number };

// Finding a marker's partner can mean reading the rest of the line, once for every marker, so a message of nothing
// but markers ("*a *a *a ..." to 4000 characters) took about 85 ms to draw on a laptop, longer on a phone. A
// classmate could send one to freeze the chat. Past this many steps, the rest of the message shows as typed. A long
// message with ordinary formatting uses a few thousand.
const PAIR_STEPS = 50_000;
let pairSteps = PAIR_STEPS;

// `code` on one line. Checked before formatting, so markers inside code stay as typed.
function codeAt(line: string, i: number, to: number): Found | null {
  if (line[i] !== "`" || i + 1 >= to || line[i + 1] === "`") return null;
  const close = line.indexOf("`", i + 1);
  if (close === -1 || close >= to) return null;
  return { part: { kind: "inline", code: line.slice(i + 1, close) }, end: close + 1 };
}

function styleAt(line: string, i: number, to: number): Found | null {
  if (line.startsWith("||", i)) return pairAt(line, i, to, "||");
  if (line[i] !== "*") return null;
  const run = starRun(line, i, to);
  // "***" is bold and italic at once. When it doesn't close as one, "***a* b**" is bold around an italic.
  if (run === 3) return pairAt(line, i, to, "***") ?? pairAt(line, i, to, "**");
  return run <= 2 ? pairAt(line, i, to, "*".repeat(run)) : null;
}

// The marker at line[i] and the first one that closes it, with what's between parsed again
function pairAt(line: string, i: number, to: number, mark: string): Found | null {
  const inner = i + mark.length;
  if (isWordChar(line[i - 1]) || inner >= to || /\s/.test(line[inner])) return null;
  const star = mark[0] === "*";
  let j = inner;
  while (j < to) {
    if (--pairSteps < 0) return null;
    const code = codeAt(line, j, to);
    if (code) {
      j = code.end;
      continue;
    }
    if (star && line[j] === "*") {
      const run = starRun(line, j, to);
      // A longer run can close this and something inside it: "**a *b***"
      const close = j + run - mark.length;
      const fits = run === mark.length || (run > mark.length && OPENS_STARS.test(line.slice(inner, close)));
      if (fits && close > inner && closes(line, j, j + run)) return styled(line, inner, close, mark);
      j += run;
      continue;
    }
    if (!star && line.startsWith(mark, j) && j > inner && j + mark.length <= to && closes(line, j, j + mark.length)) {
      return styled(line, inner, j, mark);
    }
    j += 1;
  }
  return null;
}

// A closing marker comes straight after a word, not a space, and isn't followed by more of the word
function closes(line: string, start: number, end: number): boolean {
  return !/\s/.test(line[start - 1]) && !isWordChar(line[end]);
}

function styled(line: string, from: number, to: number, mark: string): Found {
  const parts = parseLine(line, from, to);
  const end = to + mark.length;
  if (mark === "||") return { part: { kind: "spoiler", parts }, end };
  if (mark === "*") return { part: { kind: "italic", parts }, end };
  if (mark === "**") return { part: { kind: "bold", parts }, end };
  return { part: { kind: "bold", parts: [{ kind: "italic", parts }] }, end };
}

// A star run that could open formatting: not inside a word, and followed by a word
const OPENS_STARS = /(?<![\p{L}\p{N}*])\*{1,2}[^\s*]/u;

function starRun(line: string, i: number, to: number): number {
  let end = i;
  while (end < to && line[end] === "*") end += 1;
  return end - i;
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

function trimTrailingNewline(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

// A message on one line, for a reply's quote, the chat list and the report sheet. Markers are dropped, and so are code
// fences, since those only show a line or two and the ``` marks would take up most of them. A spoiler never shows,
// not even half of one: the chat list gets the first 140 characters, which can cut a spoiler before it closes.
export function oneLine(body: string): string {
  let text = "";
  let cut = false;
  const add = (parts: TextPart[]) => {
    for (const part of parts) {
      if (cut) return;
      if (part.kind === "text") {
        // The same test as opening a spoiler, so "a||b" (code typed without backticks) isn't taken for one
        const open = part.text.search(/(?<![\p{L}\p{N}])\|\|\S/u);
        text += open === -1 ? part.text : part.text.slice(0, open) + SPOILER_PREVIEW;
        cut = open !== -1;
      } else if (part.kind === "inline") text += `\`${part.code}\``;
      else if (part.kind === "block") text += ` ${part.code} `;
      else if (part.kind === "spoiler") text += SPOILER_PREVIEW;
      else add(part.parts);
    }
  };
  add(parseMessageText(body));
  return text.replace(/\s+/g, " ").trim();
}

const SPOILER_PREVIEW = "(spoiler)";

// The message box's toolbar and shortcuts: wrap the selected text in a format's markers, or take them off when it
// already has them, so pressing a button twice undoes it. Returns the new text and the range to select, which is the
// same words, so pressing Bold then Italic makes them both.
export type Format = "bold" | "italic" | "code" | "spoiler";
export type FormatEdit = { text: string; start: number; end: number };

const MARKS: Record<Format, string> = { bold: "**", italic: "*", code: "`", spoiler: "||" };

export function toggleFormat(text: string, start: number, end: number, format: Format): FormatEdit {
  // "**word **" wouldn't count as bold, and double-clicking a word on Windows also selects the space after it
  while (start < end && /\s/.test(text[start])) start += 1;
  while (end > start && /\s/.test(text[end - 1])) end -= 1;
  const before = text.slice(0, start);
  const after = text.slice(end);
  let selected = text.slice(start, end);

  if (format === "code") {
    // A selection with a backtick in it can't go between single backticks, unless it's `code` being unwrapped
    const fenced = /```[^`\n]*\n?$/.test(before) && /^\n?```/.test(after);
    if (fenced || selected.includes("\n") || !/^`[^`]+`$|^[^`]*$/.test(selected)) return toggleFence(before, selected, after);
    return toggleInline(text, start, end, format);
  }

  if (selected.includes("\n")) {
    // Formatting stays on one line, so each line of the selection gets its own pair
    const mark = MARKS[format];
    const lines = selected.split("\n").map((line) => /^(\s*)(.*?)(\s*)$/.exec(line)!);
    const unwrap = lines.every(([, , words]) => !words || wrapsItself(words, format));
    selected = lines
      .map(([, lead, words, trail]) => {
        if (!words) return lead + trail;
        return lead + (unwrap ? words.slice(mark.length, -mark.length) : mark + words + mark) + trail;
      })
      .join("\n");
    return { text: before + selected + after, start, end: start + selected.length };
  }

  // Markers can't start or end inside a word, so a selection that does takes in the whole word
  while (start > 0 && isWordChar(text[start - 1]) && isWordChar(text[start])) start -= 1;
  while (end < text.length && isWordChar(text[end]) && isWordChar(text[end - 1])) end += 1;
  return toggleInline(text, start, end, format);
}

function toggleInline(text: string, start: number, end: number, format: Format): FormatEdit {
  const before = text.slice(0, start);
  const selected = text.slice(start, end);
  const after = text.slice(end);
  const mark = MARKS[format];
  // Already formatted, with the markers just outside the selection (where the toolbar leaves it), maybe outside
  // another format's: in "**||quiz||**" the word is bold, so pressing Bold takes the outer ** off
  const peeled = format === "code" ? (marked(before, after, format) ? 0 : null) : peel(before, after, format);
  if (peeled !== null) {
    const n = mark.length;
    const left = before.length - peeled;
    const right = after.slice(0, peeled) + after.slice(peeled + n);
    return { text: before.slice(0, left - n) + before.slice(left) + selected + right, start: start - n, end: end - n };
  }
  // ...or with the markers selected too
  if (wrapsItself(selected, format)) {
    const n = MARKS[format].length;
    const inner = selected.slice(n, selected.length - n);
    return { text: before + inner + after, start, end: start + inner.length };
  }
  return { text: before + mark + selected + mark + after, start: start + mark.length, end: end + mark.length };
}

// Code over several lines goes in a ``` block, with the fences on their own lines
function toggleFence(before: string, selected: string, after: string): FormatEdit {
  const open = /```[^`\n]*\n?$/.exec(before);
  const close = /^\n?```/.exec(after);
  if (open && close) {
    const head = before.slice(0, open.index);
    return { text: head + selected + after.slice(close[0].length), start: head.length, end: head.length + selected.length };
  }
  const inside = /^```[^`\n]*\n?([\s\S]*?)\n?```$/.exec(selected);
  if (inside) {
    return { text: before + inside[1] + after, start: before.length, end: before.length + inside[1].length };
  }
  const head = `${before}${before && !before.endsWith("\n") ? "\n" : ""}\`\`\`\n`;
  const tail = `\n\`\`\`${after && !after.startsWith("\n") ? "\n" : ""}${after}`;
  return { text: head + selected + tail, start: head.length, end: head.length + selected.length };
}

// Whether `before` ends and `after` starts with the format's marker. Stars count as a run: "***" is bold and italic.
function marked(before: string, after: string, format: Format): boolean {
  if (format === "bold" || format === "italic") {
    const left = /\**$/.exec(before)![0].length;
    const right = /^\**/.exec(after)![0].length;
    return format === "bold" ? left >= 2 && right >= 2 : left % 2 === 1 && right % 2 === 1;
  }
  return before.endsWith(MARKS[format]) && after.startsWith(MARKS[format]);
}

// How many characters of other formats' markers sit between the selection and this format's markers, stepping out
// through pairs of them ("||" both sides, or the same run of stars both sides), or null when it isn't this format
function peel(before: string, after: string, format: Format): number | null {
  let peeled = 0;
  for (let depth = 0; depth < 4; depth += 1) {
    const b = before.slice(0, before.length - peeled);
    const a = after.slice(peeled);
    if (marked(b, a, format)) return peeled;
    const stars = /\**$/.exec(b)![0].length;
    if (stars && stars === /^\**/.exec(a)![0].length) peeled += stars;
    else if (b.endsWith("||") && a.startsWith("||")) peeled += 2;
    else return null;
  }
  return null;
}

function wrapsItself(words: string, format: Format): boolean {
  const n = MARKS[format].length;
  if (words.length <= 2 * n) return false;
  if (format === "bold" || format === "italic") return marked(/^\**/.exec(words)![0], /\**$/.exec(words)![0], format);
  return marked(words.slice(0, n), words.slice(-n), format);
}

// Languages to guess between when a block doesn't name one, most likely first: highlight.js keeps this
// order when two languages score the same. Leaving out ones students rarely paste (SCSS, PHP, Perl, VB.NET...)
// stops a Python snippet being called SCSS. A block that names any language highlight.js knows still works.
export const GUESSABLE_LANGUAGES = [
  "python", "java", "c", "cpp", "javascript", "typescript", "sql", "r", "bash", "xml",
  "json", "csharp", "go", "rust", "kotlin", "swift", "ruby", "yaml",
];

// highlight.js scores the classic first-year Java and C programs as TypeScript and C++, so these
// unmistakable lines decide before it guesses.
const SIGNATURES: [RegExp, string][] = [
  [/\bSystem\.(out|err)\.print|\bpublic\s+static\s+void\s+main\s*\(/, "java"],
  [/#include\s*<(stdio|stdlib|string|math|stdbool|stdint)\.h>/, "c"],
];

export function languageBySignature(code: string): string | null {
  return SIGNATURES.find(([pattern]) => pattern.test(code))?.[1] ?? null;
}
