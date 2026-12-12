import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { DEFAULT_REACTIONS } from "../lib/chatMessages";
import { useIsPhone } from "../lib/useIsPhone";
import Sheet from "./Sheet";

// Every emoji, for reacting with one that isn't in my quick six, and for changing the six, like Instagram:
// "+" opens this with my six on top and Customize beside them. The composer's smiley opens it without the six, to
// type emoji into a message (components/ChatComposer.tsx).
// emoji-mart draws the grid (search, categories, skin tones) with the device's own emoji, and its data is
// bundled, so opening it sends nothing to anyone else. Both load the first time it's opened.
// Desktop: a popover next to the button that opened it. Phones: a sheet from the bottom.

// emoji-mart's size at 8 per line, plus the "Your reactions" row, so the popover can be kept on screen before
// it has drawn
const WIDTH = 316;
const HEIGHT = 435 + 76;

let loading: Promise<[typeof import("emoji-mart"), unknown]> | null = null;
const loadPicker = () =>
  (loading ??= Promise.all([import("emoji-mart"), import("@emoji-mart/data").then((m) => m.default)]).catch(
    (error: unknown) => {
      // Offline, or a deploy replaced the file: the next open tries again instead of failing until a reload
      loading = null;
      throw error;
    },
  ));

// emoji-mart's grid, in an element React doesn't manage
function EmojiGrid({ onPick }: { onPick: (emoji: string) => void }) {
  const isPhone = useIsPhone();
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  // The latest callback, so the grid isn't rebuilt every time the chat draws
  const pick = useRef(onPick);
  useLayoutEffect(() => {
    pick.current = onPick;
  });

  useEffect(() => {
    let active = true;
    loadPicker()
      .then(([{ Picker }, data]) => {
        if (!active || !host.current) return;
        const picker = new Picker({
          data,
          onEmojiSelect: (emoji: { native: string }) => pick.current(emoji.native),
          autoFocus: !isPhone,
          theme: "light",
          set: "native",
          previewPosition: "none",
          skinTonePosition: "search",
          // Its default of 9 per line leaves the last column under the scrollbar. Bigger on phones, for fingers.
          perLine: 8,
          emojiButtonSize: isPhone ? 40 : 36,
          emojiSize: isPhone ? 28 : 24,
        });
        host.current.replaceChildren(picker as unknown as Node);
        setReady(true);
      })
      .catch(() => active && setError("Couldn't load emoji. Check your connection and try again."));
    return () => {
      active = false;
    };
  }, [isPhone]);

  return (
    <div className="emoji-picker">
      {error ? <p className="error-text p-4">{error}</p> : !ready && <span className="spinner m-auto" />}
      <div ref={host} />
    </div>
  );
}

// Escape, and on desktop a press anywhere outside `inside`, call onClose. Not emoji-mart's onClickOutside: it
// keeps listening after the picker is gone, so the next one opened would close itself straight away.
function useDismiss(
  inside: RefObject<HTMLElement | null>,
  onClose: () => void,
  outsideCloses: boolean,
  toggle?: RefObject<HTMLElement | null>,
) {
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") close.current();
    }
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (outsideCloses && !inside.current?.contains(target) && !toggle?.current?.contains(target)) close.current();
    }
    // Capture: emoji-mart's search box stops Escape from reaching the page
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [inside, outsideCloses, toggle]);
}

type PickerProps = {
  // Where the button that opened it is, so the desktop popover sits beside it
  anchor: DOMRect;
  // My six reactions, on top with Customize. Left out when typing emoji into a message.
  quick?: string[];
  onPick: (emoji: string) => void;
  onCustomize?: () => void;
  onClose: () => void;
  // Presses on this element don't close the popover: the button that opened it, which toggles it itself
  toggle?: RefObject<HTMLElement | null>;
};

export default function EmojiPicker({ anchor, quick, onPick, onCustomize, onClose, toggle }: PickerProps) {
  const isPhone = useIsPhone();
  const popover = useRef<HTMLDivElement>(null);
  useDismiss(popover, onClose, !isPhone, toggle);
  const height = quick ? HEIGHT : HEIGHT - 76;

  const body = (
    <div className="emoji-panel">
      {quick && onCustomize && (
      <div className="emoji-quick">
        <div className="emoji-quick-head">
          <span>Your reactions</span>
          <button type="button" className="link" onClick={onCustomize}>
            Customize
          </button>
        </div>
        <div className="emoji-quick-row">
          {quick.map((emoji, i) => (
            <button key={i} type="button" aria-label={`React ${emoji}`} onClick={() => onPick(emoji)}>
              {emoji}
            </button>
          ))}
        </div>
      </div>
      )}
      <EmojiGrid onPick={onPick} />
    </div>
  );

  if (isPhone) {
    return (
      <Sheet title="Pick an emoji" showTitle={false} onClose={onClose}>
        {body}
      </Sheet>
    );
  }

  // Below the button if it fits, otherwise above it, and never off the side of the screen
  const margin = 8;
  const below = anchor.bottom + margin + height <= window.innerHeight;
  const top = below ? anchor.bottom + margin : Math.max(margin, anchor.top - margin - height);
  const left = Math.min(Math.max(margin, anchor.left - WIDTH / 2), window.innerWidth - WIDTH - margin);
  return createPortal(
    <div ref={popover} className="emoji-popover" style={{ top, left }}>
      {body}
    </div>,
    document.body
  );
}

type CustomizeProps = {
  quick: string[];
  onSave: (emojis: string[]) => Promise<void>;
  onClose: () => void;
};

// Customize: tap one of the six, then pick the emoji to put in its place. Save keeps them; Reset goes back to
// the defaults.
export function CustomizeReactions({ quick, onSave, onClose }: CustomizeProps) {
  const [draft, setDraft] = useState(quick);
  const [slot, setSlot] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    try {
      await onSave(draft);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
      setBusy(false);
    }
  }

  return (
    <Sheet title="Customize reactions" onClose={busy ? () => {} : onClose}>
      <div className="emoji-slots" role="radiogroup" aria-label="Your reactions">
        {draft.map((emoji, i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={slot === i}
            aria-label={`Reaction ${i + 1}: ${emoji}`}
            onClick={() => setSlot(i)}
          >
            {emoji}
          </button>
        ))}
      </div>
      <EmojiGrid
        onPick={(emoji) => {
          setDraft((current) => current.map((e, i) => (i === slot ? emoji : e)));
          // On to the next one, so changing several is one tap each
          setSlot((current) => (current + 1) % draft.length);
        }}
      />
      {error && <p className="error-text mt-2">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="btn btn-lg flex-1"
          disabled={busy || draft.join() === DEFAULT_REACTIONS.join()}
          onClick={() => setDraft(DEFAULT_REACTIONS)}
        >
          Reset
        </button>
        <button
          type="button"
          className="btn btn-primary btn-lg flex-1"
          disabled={busy || draft.join() === quick.join()}
          onClick={save}
        >
          Save
        </button>
      </div>
    </Sheet>
  );
}
