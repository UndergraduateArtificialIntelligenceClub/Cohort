// A chat message's text with Discord-style code: `inline code` and ``` fenced blocks ```, highlighted.
// Parsing is in lib/messageText.ts; this file only draws the parts.
import { useEffect, useMemo, useState } from "react";
import type { HLJSApi } from "highlight.js";
import { GUESSABLE_LANGUAGES, languageBySignature, parseMessageText } from "../lib/messageText";

// highlight.js is big, and most messages have no code, so it's only fetched the first time a message
// with a code block is shown, then kept for every later block.
let hljs: HLJSApi | null = null;
let hljsLoading: Promise<HLJSApi> | null = null;

function loadHljs(): Promise<HLJSApi> {
  hljsLoading ??= import("highlight.js/lib/common").then(
    (mod) => (hljs = mod.default),
    (error: unknown) => {
      hljsLoading = null; // offline or a deploy replaced the file: let the next block try again
      throw error;
    },
  );
  return hljsLoading;
}

type Highlighted = { html: string; lang: string | null };

// Guesses scoring below this are mostly plain words ("the answer is 42"), so they stay uncoloured and unlabelled.
const MIN_GUESS_RELEVANCE = 2;

// Uses the fence's language when highlight.js knows it, otherwise guesses from the code.
// The label keeps the language the person typed, even one highlight.js doesn't know.
function highlight(api: HLJSApi, code: string, lang: string | null): Highlighted {
  const named = lang && api.getLanguage(lang) ? lang : languageBySignature(code);
  if (named) {
    return { html: api.highlight(code, { language: named, ignoreIllegals: true }).value, lang: lang ?? named };
  }
  const guess = api.highlightAuto(code, GUESSABLE_LANGUAGES);
  if (!guess.language || guess.relevance < MIN_GUESS_RELEVANCE) {
    return { html: api.highlight(code, { language: "plaintext" }).value, lang };
  }
  return { html: guess.value, lang: lang ?? guess.language };
}

function CodeBlock({ code, lang }: { code: string; lang: string | null }) {
  // True straight away when an earlier block already fetched highlight.js, so nothing flickers.
  const [loaded, setLoaded] = useState(hljs !== null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (loaded) return;
    let current = true;
    loadHljs().then(
      () => {
        if (current) setLoaded(true);
      },
      () => {}, // couldn't load highlight.js: the code stays plain, which still reads fine
    );
    return () => {
      current = false;
    };
  }, [loaded]);

  // Plain code until highlight.js arrives, then the highlighted version.
  const result = useMemo(() => (loaded && hljs ? highlight(hljs, code, lang) : null), [loaded, code, lang]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  function copy() {
    navigator.clipboard.writeText(code).then(
      () => setCopied(true),
      () => {}, // blocked clipboard (an insecure page or a denied permission): the code can still be selected
    );
  }

  const label = result?.lang ?? lang;
  return (
    <div className="msg-code">
      <div className="msg-code-head">
        <span>{label}</span>
        <button type="button" className="msg-code-copy" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {/* tabIndex so people using a keyboard can scroll long code */}
      <pre tabIndex={0}>
        {result ? (
          // highlight.js escapes the code itself and only adds its own <span> tags, so this is safe
          <code dangerouslySetInnerHTML={{ __html: result.html }} />
        ) : (
          <code>{code}</code>
        )}
      </pre>
    </div>
  );
}

export default function MessageText({ body }: { body: string }) {
  return (
    <>
      {parseMessageText(body).map((part, i) => {
        if (part.kind === "text") return <span key={i}>{part.text}</span>;
        if (part.kind === "inline") return <code key={i} className="msg-inline-code">{part.code}</code>;
        return <CodeBlock key={i} code={part.code} lang={part.lang} />;
      })}
    </>
  );
}
