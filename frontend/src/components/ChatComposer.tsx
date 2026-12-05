import { useLayoutEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import {
  MAX_MESSAGE,
  fileSize,
  messageSummary,
  removeChatFile,
  uploadChatFile,
  type ChatMessage,
  type Draft,
} from "../lib/chatMessages";
import { gifsEnabled } from "../lib/giphy";
import GifPicker from "./GifPicker";
import { IconFile, IconPaperclip, IconSend, IconX } from "./Icons";

// The box at the bottom of a study buddy chat. One row: attach, the message, GIF, Send. Above it, only while
// they apply: the message being replied to, and the file being attached.
// Enter sends and Shift+Enter starts a new line. On phones, and inside an unfinished ``` code block, Enter
// starts a new line, since code is written over several lines.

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
  onSend: (draft: Draft) => Promise<void>;
};

// Touch keyboards have no Shift+Enter, so Enter is a new line there and the Send button sends
const coarsePointer = () => window.matchMedia("(pointer: coarse)").matches;

export default function ChatComposer({ placeholder, disabled, autoFocus, replyTo, onCancelReply, onSend }: Props) {
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [gifOpen, setGifOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Grows with what's typed, up to about eight lines, then scrolls. Sized after React has put the new text in the
  // box, whatever changed it: typing, deleting, or clearing it after a send. Sizing it from the send handler on the
  // next frame measured the old message whenever that frame came before React's update, so the empty box stayed tall.
  useLayoutEffect(() => {
    const box = textRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
  }, [text]);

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

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (sending || disabled || attachment?.state === "uploading") return;
    const file = attachment?.state === "ready" ? { path: attachment.path, name: attachment.name } : undefined;
    if (!text.trim() && !file) return;
    send({ body: text, file }, () => {
      setText("");
      setAttachment(null);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && replyTo) {
      onCancelReply();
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
    if (!file || attachment || disabled) return;
    e.preventDefault();
    attach(file);
  }

  const canSend =
    !sending && !disabled && attachment?.state !== "uploading" && (text.trim() !== "" || attachment !== null);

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

      {replyTo && (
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
        <button
          type="button"
          className="icon-btn"
          aria-label="Attach a file"
          title="Attach a file"
          disabled={disabled || attachment !== null}
          onClick={() => fileRef.current?.click()}
        >
          <IconPaperclip size={18} />
        </button>
        <textarea
          ref={textRef}
          value={text}
          rows={1}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          maxLength={MAX_MESSAGE}
          placeholder={placeholder}
          aria-label="Message"
          className="input composer-input"
          disabled={disabled}
          autoFocus={autoFocus}
        />
        {gifsEnabled && (
          <button
            type="button"
            className={`composer-gif${gifOpen ? " is-open" : ""}`}
            aria-label="Send a GIF"
            aria-expanded={gifOpen}
            disabled={disabled}
            data-gif-toggle
            onClick={() => setGifOpen(!gifOpen)}
          >
            GIF
          </button>
        )}
        <button type="submit" disabled={!canSend} className="btn btn-primary">
          <IconSend />
          Send
        </button>
      </form>
    </div>
  );
}
