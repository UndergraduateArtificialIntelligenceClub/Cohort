import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  messageSummary,
  type ChatMessage as Message,
  type MessageReaction,
  type Reaction,
} from "../lib/chatMessages";
import { gifUrl } from "../lib/giphy";
import Avatar from "./Avatar";
import { IconForward, IconMore, IconPlus, IconReply, IconSmile } from "./Icons";

// One message in a study buddy chat (components/ChatThread.tsx lays them out).
// Desktop: hovering (or tabbing into) a message shows a small toolbar, like Discord: react, reply, forward, and in a
// group, report.
// Phones: press and hold opens the same actions in a sheet (onMenu), and swiping a message right replies, like
// WhatsApp. Reactions sit just under the bubble; tapping one adds or takes back yours.

// "Nov 19"
function shortDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// "3:05 PM" today, "Nov 19, 3:05 PM" on other days
function messageTime(timestamp: string) {
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? time : `${shortDate(timestamp)}, ${time}`;
}

// How far a swipe has to go before letting go replies, and how long a press counts as press and hold
const SWIPE_REPLY_PX = 56;
const HOLD_MS = 450;

type Props = {
  message: Message;
  me: string;
  nameOf: (userId: string) => string;
  // The message this one replies to, if it's loaded. Undefined when it isn't (older than the loaded ones).
  original: Message | undefined;
  reactions: MessageReaction[];
  // My six one-tap reactions
  quick: string[];
  // Their first message after a pause gets their avatar, like Discord
  startsRun: boolean;
  // A group chat: their name shows on the first of a run, and their avatar is a button for screen readers too,
  // since there's no single header that opens everyone's profile
  group: boolean;
  // Missing when the chat can't take messages (the database takes no reactions or replies then)
  onReact?: (emoji: Reaction) => void;
  // "+" after the quick reactions: every other emoji, opened beside this button
  onMoreReactions: (anchor: DOMRect) => void;
  onReply?: () => void;
  onForward: () => void;
  onMenu: () => void;
  onJumpTo: (messageId: number) => void;
  // Missing when their profile can't be opened (someone who has left the group)
  onAvatar?: () => void;
  // Group chats, someone else's message
  onReport?: () => void;
};

export default function ChatMessage({
  message,
  me,
  nameOf,
  original,
  reactions,
  quick,
  startsRun,
  group,
  onReact,
  onMoreReactions,
  onReply,
  onForward,
  onMenu,
  onJumpTo,
  onAvatar,
  onReport,
}: Props) {
  const mine = message.sender === me;
  const [picking, setPicking] = useState(false);
  // The quick reactions open above the toolbar, or below it when the message is at the top of the chat and
  // above would be cut off by the chat's edge
  const [pickBelow, setPickBelow] = useState(false);
  const [swipe, setSwipe] = useState(0);
  const press = useRef<{ x: number; y: number; timer: number; held: boolean } | null>(null);
  const tools = useRef<HTMLDivElement>(null);

  // The quick reactions stay open until something else is pressed or Escape. Not on mouse leave: the way up from
  // the toolbar to them crosses a gap outside the message, which used to close them on the way.
  useEffect(() => {
    if (!picking) return;
    function onPointerDown(e: PointerEvent) {
      if (!tools.current?.contains(e.target as Node)) setPicking(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setPicking(false);
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [picking]);
  const name = mine ? "You" : nameOf(message.sender);

  // Each emoji once, in the order they were first used, with who picked it
  const counts: { emoji: string; people: MessageReaction[] }[] = [];
  for (const r of reactions) {
    if (!r.emoji) continue;
    const same = counts.find((c) => c.emoji === r.emoji);
    if (same) same.people.push(r);
    else counts.push({ emoji: r.emoji, people: [r] });
  }

  // Touch only: press and hold for the menu, swipe right to reply. A mouse uses the toolbar instead.
  function onPointerDown(e: ReactPointerEvent) {
    if (e.pointerType !== "touch") return;
    const timer = window.setTimeout(() => {
      if (press.current) press.current.held = true;
      setSwipe(0);
      onMenu();
    }, HOLD_MS);
    press.current = { x: e.clientX, y: e.clientY, timer, held: false };
  }

  function onPointerMove(e: ReactPointerEvent) {
    const p = press.current;
    if (!p || p.held) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    // Moving at all means it isn't a hold; mostly sideways and to the right is a swipe
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) window.clearTimeout(p.timer);
    if (Math.abs(dy) > Math.abs(dx)) {
      setSwipe(0);
      return;
    }
    if (onReply) setSwipe(Math.max(0, Math.min(dx, SWIPE_REPLY_PX + 16)));
  }

  function onPointerEnd() {
    const p = press.current;
    if (!p) return;
    window.clearTimeout(p.timer);
    if (!p.held && swipe >= SWIPE_REPLY_PX) onReply?.();
    press.current = null;
    setSwipe(0);
  }

  const media = message.gif_id !== null;

  return (
    <div
      id={`msg-${message.id}`}
      className={`msg${mine ? " is-mine" : ""}${startsRun ? " starts-run" : ""}${group ? " group-msg-row" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      // A long press on Android also opens the browser's own menu; ours replaces it
      onContextMenu={(e) => {
        if (press.current) e.preventDefault();
      }}
      style={swipe ? { transform: `translateX(${swipe}px)` } : undefined}
    >
      {!mine &&
        (startsRun && onAvatar ? (
          // In a pair chat, out of the tab order and hidden from screen readers: the chat's header opens the same
          // profile
          <button
            type="button"
            className="msg-avatar"
            tabIndex={group ? undefined : -1}
            aria-hidden={group ? undefined : true}
            aria-label={`View ${name}'s profile`}
            title={`${name}'s profile`}
            onClick={onAvatar}
          >
            <Avatar name={name} size="lg" />
          </button>
        ) : startsRun ? (
          <Avatar name={name} size="lg" />
        ) : (
          <span className="w-8 flex-none" />
        ))}

      <div className="msg-main">
        {swipe > 0 && (
          <span className="msg-swipe-hint" style={{ opacity: Math.min(1, swipe / SWIPE_REPLY_PX) }}>
            <IconReply size={16} />
          </span>
        )}
        <div className="msg-line">
          <div className={`bubble${mine ? " mine" : ""}${media ? " is-media" : ""}`}>
            {group && !mine && startsRun && <span className="block text-xs font-semibold">{name}</span>}
            {message.forwarded && (
              <span className="msg-forwarded">
                <IconForward size={12} />
                Forwarded
              </span>
            )}
            {message.reply_to !== null && (
              <button
                type="button"
                className="msg-quote"
                disabled={!original}
                onClick={() => original && onJumpTo(original.id)}
              >
                {original ? (
                  <>
                    <span className="msg-quote-name">{original.sender === me ? "You" : nameOf(original.sender)}</span>
                    <span className="msg-quote-text">{messageSummary(original)}</span>
                  </>
                ) : (
                  <span className="msg-quote-text">Original message isn't loaded</span>
                )}
              </button>
            )}
            {message.gif_id && (
              <img className="msg-gif" src={gifUrl(message.gif_id)} alt="GIF" loading="lazy" draggable={false} />
            )}
            {message.body && <span>{message.body}</span>}
            <time dateTime={message.created_at}>{messageTime(message.created_at)}</time>
          </div>

          <div ref={tools} className={`msg-tools${picking ? " is-open" : ""}`} role="toolbar" aria-label="Message actions">
            {picking && onReact && (
              <div className={`reaction-picker${pickBelow ? " is-below" : ""}`}>
                {quick.map((emoji, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`React ${emoji}`}
                    onClick={() => {
                      setPicking(false);
                      onReact(emoji);
                    }}
                  >
                    {emoji}
                  </button>
                ))}
                <button
                  type="button"
                  className="reaction-more"
                  aria-label="More emoji"
                  title="More emoji"
                  onClick={(e) => {
                    setPicking(false);
                    onMoreReactions(e.currentTarget.getBoundingClientRect());
                  }}
                >
                  <IconPlus size={16} />
                </button>
              </div>
            )}
            {onReact && (
              <button
                type="button"
                className="icon-btn"
                aria-label="React"
                title="React"
                onClick={(e) => {
                  const list = e.currentTarget.closest(".chat-list")?.getBoundingClientRect();
                  setPickBelow(list !== undefined && e.currentTarget.getBoundingClientRect().top - list.top < 56);
                  setPicking(!picking);
                }}
              >
                <IconSmile size={16} />
              </button>
            )}
            {onReply && (
              <button type="button" className="icon-btn" aria-label="Reply" title="Reply" onClick={onReply}>
                <IconReply size={16} />
              </button>
            )}
            <button type="button" className="icon-btn" aria-label="Forward" title="Forward" onClick={onForward}>
              <IconForward size={16} />
            </button>
            {onReport && (
              <button
                type="button"
                className="icon-btn"
                aria-label={`Report message from ${name}`}
                title="Report message"
                onClick={onReport}
              >
                <IconMore size={16} />
              </button>
            )}
          </div>
        </div>

        {counts.length > 0 && (
          <div className="msg-reactions">
            {counts.map(({ emoji, people }) => {
              const minePicked = people.some((r) => r.user_id === me);
              const who = people.map((r) => (r.user_id === me ? "You" : nameOf(r.user_id))).join(", ");
              return (
                <button
                  key={emoji}
                  type="button"
                  className={`reaction-chip${minePicked ? " is-mine" : ""}`}
                  title={who}
                  aria-label={onReact ? `${emoji} from ${who}. ${minePicked ? "Take back yours" : "Add yours"}` : `${emoji} from ${who}`}
                  disabled={!onReact}
                  onClick={() => onReact?.(emoji)}
                >
                  {emoji}
                  {people.length > 1 && <span>{people.length}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

