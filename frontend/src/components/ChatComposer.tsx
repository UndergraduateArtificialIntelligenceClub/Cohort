import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type FocusEvent, type FormEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import {
  MAX_MESSAGE,
  cardsAvailable,
  fileSize,
  messageSummary,
  removeChatFile,
  uploadChatFile,
  type ChatMessage,
  type Draft,
} from "../lib/chatMessages";
import { draftFor, keepDraft } from "../lib/chatDrafts";
import { gifsEnabled } from "../lib/gifs";
import { toggleFormat, type Format } from "../lib/messageText";
import EmojiPicker from "./EmojiPicker";
import GifPicker from "./GifPicker";
import { ShareDeadline } from "./ChatPlanning";
import StickerTray from "./StickerTray";
import {
  IconBold,
  IconCalendar,
  IconCheck,
  IconCode,
  IconEyeOff,
  IconFile,
  IconItalic,
  IconPaperclip,
  IconPencil,
  IconPlus,
  IconSend,
  IconSmile,
  IconSticker,
  IconX,
} from "./Icons";

// The box at the bottom of a study buddy chat. One row: + (attach, share, plan), one rounded field with the message,
// emoji (computers only: phone keyboards have their own), stickers and GIF, and a round Send. Above it, only while they apply: the message being replied to or edited, and
// the file being attached.
// Editing one of my messages puts its text in the box, like WhatsApp: Send becomes Save and Escape cancels. Whatever
// I'd typed before comes back after.
// Enter sends and Shift+Enter starts a new line. On phones, and inside an unfinished ``` code block, Enter
// starts a new line, since code is written over several lines.
// Selecting text shows a small toolbar for bold, italic, code and spoiler, so nobody has to know the ** and || marks
// (the rules are in lib/messageText.ts). Cmd/Ctrl+B and +I work too.
// What's typed and not sent is kept for the chat (draftKey, lib/chatDrafts.ts) while switching to another one.
// Up arrow in an empty box edits my last message. On a computer, starting to type anywhere in the chat types here.

type Attachment =
  | { state: "uploading"; name: string; size: number }
  | { state: "ready"; name: string; size: number; path: string };

type Props = {
  placeholder: string;
  // While the chat is still checking access and loading
  disabled: boolean;
  // Pair chats on a computer start in the box; on phones and in groups the keyboard stays down until tapped
  autoFocus: boolean;
  replyTo: { message: ChatMessage; name: string } | null;
  onCancelReply: () => void;
  // My message being edited, and saving it (throws to keep the text and show the error)
  editing: ChatMessage | null;
  onCancelEdit: () => void;
  onSaveEdit: (message: ChatMessage, body: string) => Promise<void>;
  onSend: (draft: Draft) => Promise<void>;
  // The chat's course, so Share a deadline lists its deadlines first (null for a friend chat)
  course?: string | null;
  // Plan a study session: opened by the chat, which knows the conversation
  onPlanSession?: () => void;
  // The chat whose unsent text this box keeps (lib/chatDrafts.ts)
  draftKey?: number;
  // Typing a message (not an edit) and emptying the box, for "is typing" (lib/typing.ts)
  onType?: () => void;
  onStopTyping?: () => void;
  // Up arrow in the empty box: edit my last message
  onEditLast?: () => void;
};

// Touch keyboards have no Shift+Enter, so Enter is a new line there and the Send button sends
const coarsePointer = () => window.matchMedia("(pointer: coarse)").matches;

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const FORMATS = [
  { format: "bold", label: "Bold", key: "B", Icon: IconBold },
  { format: "italic", label: "Italic", key: "I", Icon: IconItalic },
  { format: "code", label: "Code", key: null, Icon: IconCode },
  { format: "spoiler", label: "Spoiler", key: null, Icon: IconEyeOff },
] as const;

export default function ChatComposer({
  placeholder,
  disabled,
  autoFocus,
  replyTo,
  onCancelReply,
  editing,
  onCancelEdit,
  onSaveEdit,
  onSend,
  course = null,
  onPlanSession,
  draftKey,
  onType,
  onStopTyping,
  onEditLast,
}: Props) {
  // The + menu (attach, share a deadline, plan a session), the sticker tray and the deadline picker
  const [plusOpen, setPlusOpen] = useState(false);
  const [stickersOpen, setStickersOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const plusRef = useRef<HTMLDivElement>(null);
  const cards = cardsAvailable();
  const [text, setText] = useState(() => (draftKey === undefined ? "" : draftFor(draftKey)));
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [gifOpen, setGifOpen] = useState(false);
  // The emoji picker, open beside the smiley (where it is on screen), for typing emoji into the message
  const [emojiAt, setEmojiAt] = useState<DOMRect | null>(null);
  const emojiRef = useRef<HTMLButtonElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  // The text selected in the box, while there is some and the toolbar is showing for it
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Starting an edit puts the message's text in the box, keeping what I'd typed (draftBeforeEdit); ending it (saved,
  // cancelled, or the message deleted) brings that back. Done while rendering, when the message being edited changes,
  // and keyed on its id, so the message changing while it's open doesn't overwrite what I've typed.
  const editingId = editing?.id ?? null;
  const [editingShown, setEditingShown] = useState<number | null>(null);
  const [draftBeforeEdit, setDraftBeforeEdit] = useState<string | null>(null);
  if (editingId !== editingShown) {
    setEditingShown(editingId);
    setError("");
    if (editingId !== null) {
      if (editingShown === null) setDraftBeforeEdit(text);
      setText(editing?.body ?? "");
    } else {
      setText(draftBeforeEdit ?? "");
      setDraftBeforeEdit(null);
    }
  }

  useEffect(() => {
    if (!plusOpen) return;
    function onDown(e: PointerEvent) {
      if (!plusRef.current?.contains(e.target as Node)) setPlusOpen(false);
    }
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") setPlusOpen(false);
    }
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [plusOpen]);

  // And the cursor goes to the end of it
  useEffect(() => {
    const box = textRef.current;
    if (editingId === null || !box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, [editingId]);

  // Grows with what's typed, up to about eight lines, then scrolls. Sized after React has put the new text in the
  // box, whatever changed it: typing, deleting, or clearing it after a send. Sizing it from the send handler on the
  // next frame measured the old message whenever that frame came before React's update, so the empty box stayed tall.
  useLayoutEffect(() => {
    const box = textRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
  }, [text]);

  // The draft is what I'd typed, not a message being edited (that one is kept aside in draftBeforeEdit)
  useEffect(() => {
    if (draftKey !== undefined) keepDraft(draftKey, editingId === null ? text : (draftBeforeEdit ?? ""));
  }, [draftKey, text, editingId, draftBeforeEdit]);

  // Computers: a letter typed while focus is anywhere but a field goes into the box, like Discord. Not with a
  // shortcut key, and not while a popup or menu is open.
  useEffect(() => {
    if (coarsePointer()) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      const box = textRef.current;
      if (!box || box.disabled || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const at = document.activeElement;
      if (at === box || !(at instanceof HTMLElement)) return;
      if (at.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']")) return;
      // Space on a button or link presses it
      if (e.key === " " && at.closest("button, a")) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      // Focused before the key lands, so the browser types it into the box itself
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function changeText(next: string) {
    setText(next);
    if (editing) return;
    if (next.trim()) onType?.();
    else onStopTyping?.();
  }

  async function attach(file: File) {
    setError("");
    setAttachment({ state: "uploading", name: file.name, size: file.size });
    try {
      const uploaded = await uploadChatFile(file);
      setAttachment({ state: "ready", name: uploaded.name, size: file.size, path: uploaded.path });
    } catch (e) {
      setAttachment(null);
      setError(e instanceof Error ? e.message : "Couldn't attach that file.");
    }
    textRef.current?.focus();
  }

  async function send(draft: Draft, clear: () => void) {
    setSending(true);
    setError("");
    try {
      await onSend({ ...draft, reply_to: replyTo?.message.id ?? null });
      clear();
      onCancelReply();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send.");
    } finally {
      setSending(false);
    }
  }

  async function saveEdit(message: ChatMessage) {
    setSending(true);
    setError("");
    try {
      await onSaveEdit(message, text);
      onCancelEdit();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your edit.");
    } finally {
      setSending(false);
    }
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (editing) {
      if (!sending && !disabled) void saveEdit(editing);
      return;
    }
    if (sending || disabled || attachment?.state === "uploading") return;
    const file = attachment?.state === "ready" ? { path: attachment.path, name: attachment.name } : undefined;
    if (!text.trim() && !file) return;
    send({ body: text, file }, () => {
      setText("");
      setAttachment(null);
    });
  }

  // An emoji picked in the picker goes where the cursor was (or over the selected text), typed through the browser
  // so Cmd+Z undoes it. The picker stays open on a computer, so several can go in a row.
  function insertEmoji(emoji: string) {
    const box = textRef.current;
    if (!box) return;
    const { selectionStart: start, selectionEnd: end, value } = box;
    if (value.length - (end - start) + emoji.length > MAX_MESSAGE) return;
    box.focus();
    box.setSelectionRange(start, end);
    if (!document.execCommand("insertText", false, emoji)) {
      const next = value.slice(0, start) + emoji + value.slice(end);
      flushSync(() => setText(next));
      box.setSelectionRange(start + emoji.length, start + emoji.length);
    }
  }

  function format(kind: Format) {
    const box = textRef.current;
    if (!box) return;
    const old = box.value;
    const edit = toggleFormat(old, box.selectionStart, box.selectionEnd, kind);
    if (edit.text.length > MAX_MESSAGE) return;
    box.focus();
    // Type only the part that changed, through the browser, so Cmd+Z undoes it like anything typed
    let from = 0;
    while (from < old.length && old[from] === edit.text[from]) from += 1;
    let same = 0;
    while (same < old.length - from && same < edit.text.length - from && old.at(-1 - same) === edit.text.at(-1 - same)) {
      same += 1;
    }
    box.setSelectionRange(from, old.length - same);
    const typed = edit.text.slice(from, edit.text.length - same);
    if (!document.execCommand(typed ? "insertText" : "delete", false, typed)) {
      flushSync(() => setText(edit.text)); // a browser that can't type for us: still formatted, just not undoable
    }
    box.setSelectionRange(edit.start, edit.end);
    setSelection(edit.start === edit.end ? null : { start: edit.start, end: edit.end });
  }

  // Lit up when the selection already has that format, since pressing it again takes it off
  function hasFormat(kind: Format): boolean {
    return selection !== null && toggleFormat(text, selection.start, selection.end, kind).text.length < text.length;
  }

  // The browser's own event rather than React's onSelect, which misses selections made by touch handles and by code
  useEffect(() => {
    function onSelectionChange() {
      const box = textRef.current;
      if (!box || document.activeElement !== box) return;
      const { selectionStart: start, selectionEnd: end } = box;
      setSelection((now) => (start === end ? null : now?.start === start && now.end === end ? now : { start, end }));
    }
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  // The toolbar stays while focus is in the box or on the toolbar itself
  function onBlur(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (to !== textRef.current && !toolbarRef.current?.contains(to)) setSelection(null);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    const key = e.key.toLowerCase();
    if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && (key === "b" || key === "i")) {
      e.preventDefault();
      format(key === "b" ? "bold" : "italic");
      return;
    }
    if (e.key === "Escape" && selection) {
      setSelection(null);
      return;
    }
    if (e.key === "Escape" && editing) {
      onCancelEdit();
      return;
    }
    if (e.key === "Escape" && replyTo) {
      onCancelReply();
      return;
    }
    if (e.key === "ArrowUp" && !text && !editing && onEditLast && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      onEditLast();
      return;
    }
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || coarsePointer()) return;
    // An odd number of ``` before the cursor means it's inside a code block
    const before = text.slice(0, e.currentTarget.selectionStart);
    if ((before.match(/```/g)?.length ?? 0) % 2 === 1) return;
    e.preventDefault();
    submit();
  }

  // Pasting a screenshot or a copied file attaches it
  function onPaste(e: ClipboardEvent) {
    const file = e.clipboardData.files[0];
    if (!file || attachment || disabled || editing) return;
    e.preventDefault();
    attach(file);
  }

  // An edit can take a file's caption off, but can't empty a text message
  const canSend = editing
    ? !sending && !disabled && (text.trim() !== "" || editing.file_path !== null)
    : !sending && !disabled && attachment?.state !== "uploading" && (text.trim() !== "" || attachment !== null);

  return (
    <div className="composer chat-bottom">
      {gifOpen && (
        <GifPicker
          onClose={() => setGifOpen(false)}
          onPick={(gif) => {
            setGifOpen(false);
            send({ gif_id: gif.id }, () => {});
          }}
        />
      )}

      {emojiAt && (
        <EmojiPicker
          anchor={emojiAt}
          toggle={emojiRef}
          onPick={insertEmoji}
          onClose={() => setEmojiAt(null)}
        />
      )}

      {stickersOpen && (
        <StickerTray
          onClose={() => setStickersOpen(false)}
          onPick={(id) => {
            setStickersOpen(false);
            send({ sticker_id: id }, () => {});
          }}
        />
      )}

      {sharing && (
        <ShareDeadline
          course={course}
          onClose={() => setSharing(false)}
          onShare={(card) => {
            setSharing(false);
            send({ deadline_card: card }, () => {});
          }}
        />
      )}

      {editing && (
        <div className="composer-reply">
          <span className="msg-quote">
            <span className="msg-quote-name">
              <IconPencil size={12} /> Editing your message
            </span>
            <span className="msg-quote-text">{messageSummary(editing)}</span>
          </span>
          <button type="button" className="icon-btn" aria-label="Cancel editing" title="Cancel (Esc)" onClick={onCancelEdit}>
            <IconX size={16} />
          </button>
        </div>
      )}

      {replyTo && !editing && (
        <div className="composer-reply">
          <span className="msg-quote">
            <span className="msg-quote-name">Replying to {replyTo.name}</span>
            <span className="msg-quote-text">{messageSummary(replyTo.message)}</span>
          </span>
          <button type="button" className="icon-btn" aria-label="Cancel reply" onClick={onCancelReply}>
            <IconX size={16} />
          </button>
        </div>
      )}

      {attachment && (
        <div className="composer-file">
          <span className="msg-file-icon">
            {attachment.state === "uploading" ? <span className="spinner" /> : <IconFile size={18} />}
          </span>
          <span className="msg-file-text">
            <span className="msg-file-name">{attachment.name}</span>
            <span className="msg-file-meta">
              {attachment.state === "uploading" ? "Uploading…" : fileSize(attachment.size)}
            </span>
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Remove ${attachment.name}`}
            disabled={attachment.state === "uploading"}
            onClick={() => {
              if (attachment.state === "ready") removeChatFile(attachment.path).catch(console.error);
              setAttachment(null);
            }}
          >
            <IconX size={16} />
          </button>
        </div>
      )}

      {error && <p className="error-text">{error}</p>}

      <form onSubmit={submit} className="composer-row">
        <input
          ref={fileRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) attach(file);
          }}
        />
        {cards ? (
          <div ref={plusRef} className="composer-plus">
            <button
              type="button"
              className="icon-btn"
              aria-label="More: attach, share a deadline, plan a session"
              aria-expanded={plusOpen}
              title="Attach, share or plan"
              disabled={disabled || editing !== null}
              onClick={() => setPlusOpen((v) => !v)}
            >
              <IconPlus size={20} className={`transition-transform ${plusOpen ? "rotate-45" : ""}`} />
            </button>
            {plusOpen && (
              <div className="plus-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  disabled={attachment !== null}
                  onClick={() => {
                    setPlusOpen(false);
                    fileRef.current?.click();
                  }}
                >
                  <span className="menu-icon">
                    <IconPaperclip size={16} />
                  </span>
                  <span>
                    Attach a file
                    <small>Photos, PDFs, anything up to 25 MB</small>
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    setSharing(true);
                  }}
                >
                  <span className="menu-icon">
                    <IconFile size={16} />
                  </span>
                  <span>
                    Share a deadline
                    <small>They can add it to their calendar</small>
                  </span>
                </button>
                {onPlanSession && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setPlusOpen(false);
                      onPlanSession();
                    }}
                  >
                    <span className="menu-icon">
                      <IconCalendar size={16} />
                    </span>
                    <span>
                      Plan a study session
                      <small>Pick a time, see who's going</small>
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="icon-btn"
            aria-label="Attach a file"
            title="Attach a file"
            disabled={disabled || attachment !== null || editing !== null}
            onClick={() => fileRef.current?.click()}
          >
            <IconPaperclip size={18} />
          </button>
        )}
        {/* One rounded field: the message, then stickers and GIFs. On phones those two step aside while there's
            text, so the message gets the whole width (index.css .composer-field.has-text). */}
        <div className={`composer-field${text.trim() ? " has-text" : ""}`}>
          <textarea
            ref={textRef}
            value={text}
            rows={1}
            onChange={(e) => changeText(e.target.value)}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
            onPaste={onPaste}
            maxLength={MAX_MESSAGE}
            placeholder={placeholder}
            aria-label="Message"
            className="input composer-input"
            disabled={disabled}
            autoFocus={autoFocus}
          />
          <button
            ref={emojiRef}
            type="button"
            className="icon-btn composer-emoji"
            aria-label="Add an emoji"
            aria-expanded={emojiAt !== null}
            title="Emoji"
            disabled={disabled}
            // Keeps the cursor in the box, so the emoji goes where it was
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => setEmojiAt(emojiAt ? null : e.currentTarget.getBoundingClientRect())}
          >
            <IconSmile size={20} />
          </button>
          {cards && (
            <button
              type="button"
              className="icon-btn composer-extra"
              aria-label="Send a sticker"
              title="Stickers"
              disabled={disabled || editing !== null}
              onClick={() => setStickersOpen(true)}
            >
              <IconSticker size={20} />
            </button>
          )}
          {gifsEnabled && (
            <button
              type="button"
              className={`composer-gif composer-extra${gifOpen ? " is-open" : ""}`}
              aria-label="Send a GIF"
              aria-expanded={gifOpen}
              disabled={disabled || editing !== null}
              data-gif-toggle
              onClick={() => setGifOpen(!gifOpen)}
            >
              GIF
            </button>
          )}
        </div>
        {selection && text && !disabled && (
          <div
            ref={toolbarRef}
            className="composer-format"
            role="toolbar"
            aria-label="Formatting"
            // Pressing a button leaves the cursor in the box, so the selection stays (and on phones, the keyboard)
            onMouseDown={(e) => e.preventDefault()}
            onBlur={onBlur}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              setSelection(null);
              textRef.current?.focus();
            }}
          >
            {FORMATS.map(({ format: kind, label, key, Icon }) => (
              <button
                key={kind}
                type="button"
                className="icon-btn"
                aria-label={label}
                aria-pressed={hasFormat(kind)}
                aria-keyshortcuts={key ? `${isMac ? "Meta" : "Control"}+${key}` : undefined}
                title={key ? `${label} (${isMac ? "⌘" : "Ctrl+"}${key})` : label}
                onClick={() => format(kind)}
              >
                <Icon size={16} />
              </button>
            ))}
          </div>
        )}
        {/* Pressing Send leaves focus in the box. Otherwise, on a phone, the box losing focus hides the formatting
            row under it mid-tap, Send moves up out from under the finger and the first tap does nothing. */}
        <button
          type="submit"
          disabled={!canSend}
          className="composer-send"
          aria-label={editing ? "Save" : "Send"}
          title={editing ? "Save" : "Send"}
          onMouseDown={(e) => {
            if (document.activeElement === textRef.current) e.preventDefault();
          }}
        >
          {editing ? <IconCheck size={18} /> : <IconSend size={18} />}
        </button>
      </form>
    </div>
  );
}
