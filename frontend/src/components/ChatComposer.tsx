import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { MAX_MESSAGE, messageSummary, type ChatMessage, type Draft } from "../lib/chatMessages";
import { gifsEnabled } from "../lib/giphy";
import GifPicker from "./GifPicker";
import { IconSend, IconX } from "./Icons";

// The box at the bottom of a study buddy chat. One row: the message, GIF, Send. Above it, while replying: the
// message being replied to.
// Enter sends and Shift+Enter starts a new line.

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
  const [gifOpen, setGifOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);

  // Grows with what's typed, up to about eight lines, then scrolls
  function resize() {
    const box = textRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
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
    if (sending || disabled || !text.trim()) return;
    send({ body: text }, () => {
      setText("");
      requestAnimationFrame(resize);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && replyTo) {
      onCancelReply();
      return;
    }
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || coarsePointer()) return;
    e.preventDefault();
    submit();
  }

  const canSend = !sending && !disabled && text.trim() !== "";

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

      {error && <p className="error-text">{error}</p>}

      <form onSubmit={submit} className="composer-row">
        <textarea
          ref={textRef}
          value={text}
          rows={1}
          onChange={(e) => {
            setText(e.target.value);
            resize();
          }}
          onKeyDown={onKeyDown}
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
