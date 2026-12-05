// Splits a chat message into plain text, inline code and fenced code blocks, the way Discord does,
// so classmates can paste code to each other and it stays readable. No other markdown: everything
// that isn't code is shown exactly as typed.

export type TextPart =
  | { kind: "text"; text: string }
  | { kind: "inline"; code: string }
  | { kind: "block"; lang: string | null; code: string };

const FENCE = "```";
// A language name on the opening fence line: one word such as "python", "c++", "c#" or "objective-c".
const LANG_NAME = /^[A-Za-z0-9_+#.-]+$/;
// Single backticks around code that stays on one line.
const INLINE_CODE = /`([^`\n]+)`/g;

export function parseMessageText(body: string): TextPart[] {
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

// Adds text, pulling inline `code` out of it.
function pushText(parts: TextPart[], text: string) {
  let last = 0;
  for (const match of text.matchAll(INLINE_CODE)) {
    if (match.index > last) parts.push({ kind: "text", text: text.slice(last, match.index) });
    parts.push({ kind: "inline", code: match[1] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
}

function trimTrailingNewline(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  return text.endsWith("\n") ? text.slice(0, -1) : text;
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
