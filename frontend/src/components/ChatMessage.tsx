import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  fileLink,
  fileSize,
  isImage,
  messageSummary,
  placeOf,
  type ChatMessage as Message,
  type MessageReaction,
  type Reaction,
  type StickerPlace,
} from "../lib/chatMessages";
import { knownGif, loadGif, type GifLook } from "../lib/gifs";
import type { AvatarLook } from "../lib/avatar";
import type { Flair } from "../lib/shop";
import Avatar from "./Avatar";
import { StickerThumb } from "./ChatSticker";
import { StickBar, StuckLayer, type Placing } from "./StuckStickers";
import { FlairName, Framed } from "./Flair";
import MessageText from "./MessageText";
import ImageViewer from "./ImageViewer";
import { IconAlert, IconCopy, IconDownload, IconEyeOff, IconFile, IconForward, IconMore, IconPencil, IconReply, IconSmile, IconSticker, IconTrash } from "./Icons";

// One message in a study buddy chat (components/ChatThread.tsx lays them out).
// Desktop: hovering (or tabbing into) a message shows a small toolbar, like Discord. First the three reactions I use
// most, one click each, then the smiley for any other emoji. Then, on someone else's message: Reply, and ⋯ for Copy
// text, Mark unread and Report message. On mine: Edit, and ⋯ for Reply, Copy text and Delete message.
// Phones: press and hold opens the same actions in a sheet (onMenu), and swiping a message right replies, like
// WhatsApp. Reactions sit just under the bubble; tapping one adds or takes back yours.
// A deleted message keeps its place as "Message deleted", with no actions or reactions.

// "3:05 PM". The day is on the divider above (ChatThread.tsx), so only the time goes on a message.
function messageTime(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// "Monday, November 19 at 3:05 PM", for hovering any message in a run, since only the last one shows its time
function fullTime(timestamp: string) {
  const date = new Date(timestamp);
  return `${date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} at ${messageTime(timestamp)}`;
}

// How far a swipe has to go before letting go replies, and how long a press counts as press and hold
const SWIPE_REPLY_PX = 56;
const HOLD_MS = 450;

type Props = {
  message: Message;
  me: string;
  nameOf: (userId: string) => string;
  // The sender's picture, or undefined for their grey letter
  look?: AvatarLook;
  // The sender's looks from the shop (frame, name color and font), or undefined for the default
  flair?: Flair;
  // A card message (a sticker, a shared deadline or a study session), drawn by the chat instead of a bubble
  card?: ReactNode;
  // React with one of my stickers
  onStickerReact?: () => void;
  // Sticking one of my stickers on this message (components/StuckStickers.tsx): the draft so far, moving it,
  // and finishing. onUnstick is there when the draft is one already stuck, picked up to move it.
  placing?: Placing;
  onPlace?: (place: StickerPlace) => void;
  onStick?: () => void;
  onCancelPlace?: () => void;
  onUnstick?: () => void;
  // My own stuck sticker, tapped: pick it up again
  onMoveStuck?: (r: MessageReaction) => void;
  // The message this one replies to, if it's loaded. Undefined when it isn't (older than the loaded ones).
  original: Message | undefined;
  reactions: MessageReaction[];
  // The three reactions I use most (topReactions in lib/chatMessages.ts), one click each on the toolbar
  top: string[];
  // Their first message after a pause gets their avatar, like Discord
  startsRun: boolean;
  // The last of a run: it shows the time, and its bubble's corner points at the sender
  endsRun: boolean;
  // Arrived while the chat was open: it slides in (the ones a chat opens with, or older ones loaded, don't)
  fresh: boolean;
  // A group chat: their name shows on the first of a run, and their avatar is a button for screen readers too,
  // since there's no single header that opens everyone's profile
  group: boolean;
  // Missing when the chat can't take messages (the database takes no reactions or replies then)
  onReact?: (emoji: Reaction) => void;
  // The smiley after them: every other emoji, opened beside this button
  onMoreReactions: (anchor: DOMRect) => void;
  onReply?: () => void;
  // My own messages, while the chat can take messages. Edit is only for ones with text (or a file, for its caption).
  onEdit?: () => void;
  onDelete?: () => void;
  onMenu: () => void;
  onJumpTo: (messageId: number) => void;
  // Missing when their profile can't be opened (someone who has left the group)
  onAvatar?: () => void;
  // Someone else's message: the chat shows as unread from here
  onMarkUnread?: () => void;
  // Someone else's message: a group message report, or in a pair chat, reporting them
  onReport?: () => void;
};

function ChatMessage({
  message,
  me,
  nameOf,
  look,
  flair,
  card,
  onStickerReact,
  placing,
  onPlace,
  onStick,
  onCancelPlace,
  onUnstick,
  onMoveStuck,
  original,
  reactions,
  top,
  startsRun,
  endsRun,
  fresh,
  group,
  onReact,
  onMoreReactions,
  onReply,
  onEdit,
  onDelete,
  onMenu,
  onJumpTo,
  onAvatar,
  onMarkUnread,
  onReport,
}: Props) {
  const mine = message.sender === me;
  const deleted = message.deleted_at !== null;
  // The ⋯ menu, open above the toolbar, or below it when the message is near the top of the chat and above would
  // be cut off by the chat's edge
  const [open, setOpen] = useState(false);
  const [menuBelow, setMenuBelow] = useState(false);
  const [swipe, setSwipe] = useState(0);
  const press = useRef<{ x: number; y: number; timer: number; held: boolean } | null>(null);
  // Letting go after press and hold still "clicks" what was under the finger (a sticker opens its own sheet), so
  // that one click is swallowed
  const swallowClick = useRef(false);
  const tools = useRef<HTMLDivElement>(null);

  // The ⋯ menu stays open until something else is pressed or Escape. Not on mouse leave: the way up from the
  // toolbar to it crosses a gap outside the message, which would close it on the way.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!tools.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);
  const name = mine ? "You" : nameOf(message.sender);

  // Each emoji or sticker once, in the order they were first used, with who picked it. Stickers stuck on the
  // message are drawn on it instead (StuckLayer).
  const counts: { emoji: string; sticker: string | null; people: MessageReaction[] }[] = [];
  for (const r of reactions) {
    if (placeOf(r)) continue;
    const key = r.emoji ?? (r.sticker_id ? `sticker:${r.sticker_id}` : null);
    if (!key) continue;
    const same = counts.find((c) => c.emoji === key);
    if (same) same.people.push(r);
    else counts.push({ emoji: key, sticker: r.emoji ? null : r.sticker_id ?? null, people: [r] });
  }

  // On my own message the toolbar's button is Edit, and Reply moves into ⋯. A GIF can't be edited, so Reply stays.
  const replyInMenu = mine && onEdit !== undefined;
  const copy = message.body && !message.content_kind
    ? () => navigator.clipboard.writeText(message.body ?? "").catch(console.error)
    : undefined;
  // The ⋯ menu's items; with none, there's no ⋯
  const more = [
    replyInMenu && onReply && { label: "Reply", Icon: IconReply, run: onReply },
    copy && { label: "Copy text", Icon: IconCopy, run: copy },
    onMarkUnread && { label: "Mark unread", Icon: IconEyeOff, run: onMarkUnread },
    onReport && { label: "Report message", Icon: IconAlert, run: onReport, danger: true },
    onDelete && { label: "Delete message", Icon: IconTrash, run: onDelete, danger: true },
  ].filter((item) => !!item);

  // Touch only: press and hold for the menu, swipe right to reply. A mouse uses the toolbar instead.
  function onPointerDown(e: ReactPointerEvent) {
    if (e.pointerType !== "touch" || deleted) return;
    swallowClick.current = false;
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
    if (p.held) swallowClick.current = true;
    if (!p.held && swipe >= SWIPE_REPLY_PX) onReply?.();
    press.current = null;
    setSwipe(0);
  }

  const media = message.gif_id !== null || (isImage(message.file_type) && !message.body);
  const stuckLayer =
    !deleted && (placing || reactions.some((r) => placeOf(r))) ? (
      <StuckLayer
        reactions={reactions}
        me={me}
        nameOf={nameOf}
        placing={placing}
        onPlace={onPlace}
        onMoveStuck={placing ? undefined : onMoveStuck}
      />
    ) : null;

  return (
    <div
      id={`msg-${message.id}`}
      className={`msg${mine ? " is-mine" : ""}${startsRun ? " starts-run" : ""}${endsRun ? " ends-run" : ""}${fresh ? " is-fresh" : ""}${group ? " group-msg-row" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClickCapture={(e) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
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
            <Framed frame={flair?.frame}>
              <Avatar name={name} look={look} size="lg" />
            </Framed>
          </button>
        ) : startsRun ? (
          <Framed frame={flair?.frame}>
            <Avatar name={name} look={look} size="lg" />
          </Framed>
        ) : (
          // Under the avatar's column: the time, shown while the message is hovered (Discord's gutter)
          <time className="msg-gutter-time" dateTime={message.created_at} aria-hidden="true">
            {messageTime(message.created_at)}
          </time>
        ))}

      <div className="msg-main">
        {swipe > 0 && (
          <span className="msg-swipe-hint" style={{ opacity: Math.min(1, swipe / SWIPE_REPLY_PX) }}>
            <IconReply size={16} />
          </span>
        )}
        <div className="msg-line" title={fullTime(message.created_at)}>
          {card && !deleted ? (
            <div className={`msg-card${mine ? " mine" : ""}${stuckLayer ? " has-stuck" : ""}`}>
              {group && !mine && startsRun && <FlairName name={name} flair={flair} className="block text-xs font-semibold" />}
              {card}
              {stuckLayer}
              {endsRun && <time dateTime={message.created_at}>{messageTime(message.created_at)}</time>}
            </div>
          ) : (
          <div className={`bubble${mine ? " mine" : ""}${media ? " is-media" : ""}${stuckLayer ? " has-stuck" : ""}`}>
            {stuckLayer}
            {group && !mine && startsRun && <FlairName name={name} flair={flair} className="block text-xs font-semibold" />}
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
            {message.gif_id && <ChatGif id={message.gif_id} />}
            {message.file_path && message.file_name && <FileContent message={message} />}
            {message.body && <MessageText body={message.body} />}
            {deleted && <span className="msg-deleted">Message deleted</span>}
            {/* Only the last of a run shows its time; an edited one always says so */}
            {(endsRun || message.edited_at) && (
              <time dateTime={message.created_at}>
                {endsRun && messageTime(message.created_at)}
                {message.edited_at && (
                  <span className="msg-edited" title={`Edited ${fullTime(message.edited_at)}`}>
                    {endsRun ? " · Edited" : "Edited"}
                  </span>
                )}
              </time>
            )}
          </div>
          )}

          {!deleted && (
          <div ref={tools} className={`msg-tools${open ? " is-open" : ""}`} role="toolbar" aria-label="Message actions">
            {onReact && (
              <>
                {top.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="msg-tool-emoji"
                    aria-label={`React ${emoji}`}
                    title={`React ${emoji}`}
                    onClick={() => onReact(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
                <span className="msg-tools-divider" aria-hidden="true" />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Choose another reaction"
                  title="More reactions"
                  onClick={(e) => onMoreReactions(e.currentTarget.getBoundingClientRect())}
                >
                  <IconSmile size={16} />
                </button>
                {onStickerReact && (
                  <button type="button" className="icon-btn" aria-label="React with a sticker" title="React with a sticker" onClick={onStickerReact}>
                    <IconSticker size={16} />
                  </button>
                )}
              </>
            )}
            {replyInMenu && onEdit ? (
              <button type="button" className="icon-btn" aria-label="Edit" title="Edit" onClick={onEdit}>
                <IconPencil size={16} />
              </button>
            ) : (
              onReply && (
                <button type="button" className="icon-btn" aria-label="Reply" title="Reply" onClick={onReply}>
                  <IconReply size={16} />
                </button>
              )
            )}
            {open && (
              <ul className={`msg-menu sheet-list${menuBelow ? " is-below" : ""}`} aria-label="More actions">
                {more.map(({ label, Icon, run, danger }) => (
                  <li key={label}>
                    <button
                      type="button"
                      className={`sheet-item${danger ? " text-danger" : ""}`}
                      onClick={() => {
                        setOpen(false);
                        run();
                      }}
                    >
                      <Icon size={16} />
                      {label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {more.length > 0 && (
              <button
                type="button"
                className="icon-btn"
                aria-label={`More actions on ${mine ? "your" : `${name}'s`} message`}
                aria-haspopup="true"
                aria-expanded={open}
                title="More"
                onClick={(e) => {
                  // Nearer the top of the chat than the menu is tall, it opens below the toolbar
                  setMenuBelow(nearTop(e.currentTarget, 40 * more.length + 16));
                  setOpen(!open);
                }}
              >
                <IconMore size={16} />
              </button>
            )}
          </div>
          )}
        </div>

        {placing && onPlace && onStick && onCancelPlace && (
          <StickBar placing={placing} onPlace={onPlace} onStick={onStick} onCancel={onCancelPlace} onUnstick={onUnstick} />
        )}

        {counts.length > 0 && !deleted && (
          <div className="msg-reactions">
            {counts.map(({ emoji, sticker, people }) => {
              const minePicked = people.some((r) => r.user_id === me);
              const who = people.map((r) => (r.user_id === me ? "You" : nameOf(r.user_id))).join(", ");
              return (
                <button
                  key={emoji}
                  type="button"
                  className={`reaction-chip${minePicked ? " is-mine" : ""}`}
                  title={who}
                  aria-label={
                    sticker
                      ? `A sticker from ${who}`
                      : onReact
                        ? `${emoji} from ${who}. ${minePicked ? "Take back yours" : "Add yours"}`
                        : `${emoji} from ${who}`
                  }
                  // A sticker chip can only take back my own (others' stickers aren't in my tray)
                  disabled={!onReact || (!!sticker && !minePicked)}
                  onClick={() => onReact?.(emoji)}
                >
                  {sticker ? <StickerThumb id={sticker} className="reaction-sticker" /> : emoji}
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

// Whether there's less than `room` px between this button and the top of the chat, so what it opens should go below
function nearTop(button: HTMLElement, room: number): boolean {
  const list = button.closest(".chat-list")?.getBoundingClientRect();
  return list !== undefined && button.getBoundingClientRect().top - list.top < room;
}

// A file in a message. Pictures show in the chat (a fixed box, so loading one doesn't push the chat around) and
// open big in the page when tapped (ImageViewer), not in a new tab; anything else is a row with its name, size and a
// download button.
function FileContent({ message }: { message: Message }) {
  const path = message.file_path ?? "";
  const name = message.file_name ?? "File";
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState(false);
  const picture = isImage(message.file_type);

  useEffect(() => {
    if (!picture) return;
    let active = true;
    fileLink(path, name, false)
      .then((url) => active && setPreview(url))
      .catch((e: unknown) => active && setError(e instanceof Error ? e.message : "Couldn't load it."));
    return () => {
      active = false;
    };
  }, [picture, path, name]);

  async function download() {
    setError("");
    try {
      const link = document.createElement("a");
      link.href = await fileLink(path, name, true);
      link.rel = "noopener";
      link.click();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't download it.");
    }
  }

  if (picture && !error) {
    return (
      <>
        <button
          type="button"
          className="msg-image"
          aria-label={`Open ${name}`}
          disabled={!preview}
          onClick={() => setViewing(true)}
        >
          {preview ? <img src={preview} alt={name} draggable={false} /> : <span className="spinner" />}
        </button>
        {viewing && preview && (
          <ImageViewer src={preview} name={name} onDownload={download} onClose={() => setViewing(false)} />
        )}
      </>
    );
  }

  const ext = /\.([A-Za-z0-9]{1,12})$/.exec(name)?.[1]?.toUpperCase();
  return (
    <span className="msg-file">
      <span className="msg-file-icon">
        <IconFile size={18} />
      </span>
      <span className="msg-file-text">
        <span className="msg-file-name">{name}</span>
        <span className="msg-file-meta">{error || [fileSize(message.file_size), ext].filter(Boolean).join(" · ")}</span>
      </span>
      <button type="button" className="icon-btn" aria-label={`Download ${name}`} title="Download" onClick={download}>
        <IconDownload size={16} />
      </button>
    </span>
  );
}

// A GIF message. It only shows once it's been looked up and checked (lib/gifs.ts), so an explicit GIF sent around
// the picker never appears. Until then an empty box holds its place so the chat doesn't jump.
function ChatGif({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<{ id: string; look: GifLook } | null>(null);
  const look = knownGif(id) ?? (loaded?.id === id ? loaded.look : undefined);

  useEffect(() => {
    if (knownGif(id)) return;
    let live = true;
    void loadGif(id).then((look) => live && setLoaded({ id, look }));
    return () => {
      live = false;
    };
  }, [id]);

  if (look === "hidden") return <span className="msg-gif-hidden">GIF hidden</span>;
  if (look === "unavailable") return <span className="msg-gif-hidden">GIF didn't load</span>;
  if (look === undefined) return <span className="msg-gif is-checking" aria-label="GIF" />;
  return <img className="msg-gif" src={look.url} alt="GIF" loading="lazy" draggable={false} />;
}

// A chat re-draws when anything in it changes (a reaction arrives, the flair or sessions load, a menu opens), and
// redrawing every message each time made opening and using a long chat feel slow on phones. A message only redraws
// when something it shows changed. Its callbacks are made fresh on every draw, but they only set state or act on the
// page, so the ones it already has do the same thing: only whether each is there is compared. Names come from
// nameOf, which is also new each draw, so the names it shows are compared instead. A card (sticker, deadline,
// session) is a new element each draw, so cards always redraw; there are few of them.
function sameProps(a: Props, b: Props): boolean {
  const keys = Object.keys(b) as (keyof Props)[];
  if (keys.length !== Object.keys(a).length) return false;
  for (const key of keys) {
    const x = a[key];
    const y = b[key];
    if (typeof x === "function" || typeof y === "function") {
      if (typeof x !== typeof y) return false;
      continue;
    }
    if (x !== y) return false;
  }
  const shown = [b.message.sender, b.original?.sender, ...b.reactions.map((r) => r.user_id)];
  return shown.every((id) => !id || a.nameOf(id) === b.nameOf(id));
}

export default memo(ChatMessage, sameProps);
