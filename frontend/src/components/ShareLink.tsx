import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { copyText, hasShareSheet, openShareSheet, type ShareData } from "../lib/share";
import { IconCheck, IconCopy } from "./Icons";

// A button that shares a link (lib/share.ts). On a phone it opens the phone's share sheet. On a computer it opens
// a small box under the button with the link in it and a Copy button, instead of the Mac's system menu, which has
// no "Copy link" and looks nothing like Cohort. Escape, or a click anywhere else, closes it.
//
// inline: on a computer, show the link and its Copy button in place, with no button to press first. For inside a
// popup, where there's room and a box hanging off a button would be cut off.

type Props = {
  share: ShareData;
  // The button: what's in it, how it looks, and its name when that's only an icon
  children: ReactNode;
  className?: string;
  label?: string;
  // Under the link: where to paste it
  hint?: string;
  inline?: boolean;
};

function ShareLink({ share, children, className = "btn", label, hint, inline = false }: Props) {
  const wrap = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  // Lined up with the button's right edge, or its left when that would run off the screen
  const [alignLeft, setAlignLeft] = useState(false);
  const sheet = hasShareSheet();

  useLayoutEffect(() => {
    if (!open || inline) return;
    const edge = box.current?.getBoundingClientRect();
    if (edge && edge.left < 8) setAlignLeft(true);
    field.current?.select();
  }, [open, inline]);

  useEffect(() => {
    if (!open || inline) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      // Only this box: inside a popup, Escape shouldn't close that too
      e.stopPropagation();
      setOpen(false);
      wrap.current?.querySelector("button")?.focus();
    }
    function onPointerDown(e: PointerEvent) {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, inline]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function press() {
    if (!sheet) {
      setOpen((was) => !was);
      return;
    }
    // The sheet couldn't open (some in-app browsers): the link to copy, after all
    if ((await openShareSheet(share)) === "failed") setOpen(true);
  }

  async function copy() {
    setError("");
    try {
      await copyText(share.url);
      setCopied(true);
    } catch (e) {
      setError((e as Error).message);
      field.current?.select();
    }
  }

  const link = (
    <>
      <div className="share-link-row">
        <input
          ref={field}
          className="input share-link-url"
          readOnly
          value={share.url}
          aria-label={`Link: ${share.title}`}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" className="btn btn-primary" onClick={copy}>
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      {(error || hint) && (
        <p className={error ? "error-text text-sm" : "muted text-sm"} role={error ? "alert" : undefined}>
          {error || hint}
        </p>
      )}
    </>
  );

  // In a popup on a computer: the link is just there
  if (inline && !sheet) return <div className="share-link-inline">{link}</div>;

  return (
    <span ref={wrap} className="share-link">
      <button type="button" className={className} aria-label={label} title={label} aria-expanded={sheet ? undefined : open} aria-controls={open ? id : undefined} onClick={press}>
        {children}
      </button>
      {open && (
        <div ref={box} id={id} role="dialog" aria-label={share.title} className={`share-pop${alignLeft ? " is-left" : ""}`}>
          <p className="share-pop-title">{share.title}</p>
          {link}
        </div>
      )}
    </span>
  );
}

export default ShareLink;
