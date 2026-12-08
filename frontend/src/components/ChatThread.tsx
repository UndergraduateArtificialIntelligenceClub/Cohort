import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { AvatarLook } from "../lib/avatar";
import {
  DEFAULT_REACTIONS,
  deleteMessage,
  editMessage,
  loadQuickReactions,
  topReactions,
  loadReactions,
  react,
  reactSticker,
  stickSticker,
  stickingAvailable,
  cardsAvailable,
  saveQuickReactions,
  type ChatMessage as Message,
  type Draft,
  type MessageReaction,
  type Reaction,
  type PendingMessage,
  type StickerPlace,
} from "../lib/chatMessages";
import type { StudyGroupJoinMarker } from "../lib/studyBuddy";
import { listenLive, reloadQueue } from "../lib/live";
import type { Flair } from "../lib/shop";
import { loadSessions, type Rsvp, type StudySession } from "../lib/sessions";
import { loadHiddenStickers, reportSticker, saveSticker } from "../lib/stickers";
import { DeadlineCardView, SessionCard } from "./ChatCards";
import ChatSticker from "./ChatSticker";
import StickerTray from "./StickerTray";
import type { Placing } from "./StuckStickers";
import ChatComposer from "./ChatComposer";
import ChatMessage from "./ChatMessage";
import MessageText from "./MessageText";
import ConfirmDialog from "./ConfirmDialog";
import EmojiPicker, { CustomizeReactions } from "./EmojiPicker";
import Sheet from "./Sheet";
import { IconAlert, IconArrowDown, IconCopy, IconEyeOff, IconPencil, IconPlus, IconReply, IconSticker, IconTrash } from "./Icons";
import { SkeletonMessages } from "./Skeleton";

// One shared empty list, so a message with no reactions isn't redrawn just because [] is new (ChatMessage is memo)
const NO_REACTIONS: MessageReaction[] = [];

// The messages and composer of one study buddy chat, pair or group: laying out the messages and join notices,
// replies, reactions, editing and deleting my own messages, and the phone menu. StudyChatThread around it owns loading the messages, their live
// updates, access checks, scrolling, marking the chat read, the header and moderation, and hands the messages in.
// The reactions on those messages are loaded and kept live here.

// Their messages are grouped like Discord: the avatar shows on the first of a run, and a pause this long starts
// a new run
const RUN_GAP_MS = 10 * 60 * 1000;

type TimelineRow = { type: "message"; message: Message } | { type: "join"; marker: StudyGroupJoinMarker };

// The day a message was sent, on this device's clock like the times on the messages, for the dividers between days
function dayOf(timestamp: string): string {
  return new Date(timestamp).toDateString();
}

// "Today", "Yesterday", "Monday, December 7", or with the year once it isn't this year
function dayLabel(timestamp: string): string {
  const date = new Date(timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  if (date.toDateString() === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

// Two messages in a row from the same person, close together on the same day, share a run: one avatar and name at
// the top, one time at the bottom
function sameRun(a: Message | undefined, b: Message | undefined): boolean {
  return (
    !!a && !!b && a.sender === b.sender && dayOf(a.created_at) === dayOf(b.created_at) &&
    Math.abs(Date.parse(b.created_at) - Date.parse(a.created_at)) <= RUN_GAP_MS
  );
}

// Messages in order, with each "Ada joined the group" line where it happened. When older messages were cut off,
// join lines from before the oldest loaded message are left out too.
function timelineRows(messages: Message[], markers: StudyGroupJoinMarker[], truncated: boolean): TimelineRow[] {
  const oldest = messages[0];
  const visibleMarkers = truncated && oldest ? markers.filter((marker) => marker.after_position >= oldest.position - 1) : markers;
  const rows: TimelineRow[] = [];
  let nextMarker = 0;
  for (const message of messages) {
    while (nextMarker < visibleMarkers.length && visibleMarkers[nextMarker].after_position < message.position) {
      rows.push({ type: "join", marker: visibleMarkers[nextMarker++] });
    }
    rows.push({ type: "message", message });
  }
  for (const marker of visibleMarkers.slice(nextMarker)) rows.push({ type: "join", marker });
  return rows;
}

type Props = {
  me: string;
  group: boolean;
  messages: Message[];
  joinMarkers: StudyGroupJoinMarker[];
  // Older messages weren't loaded
  truncated: boolean;
  // Loads the page of messages before the oldest one shown, and whether that's running
  onShowOlder: () => void;
  loadingOlder: boolean;
  // Access is checked and the messages are loaded
  ready: boolean;
  // Still loading, with nothing gone wrong
  loading: boolean;
  listRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  // First name of someone in the chat
  nameOf: (userId: string) => string;
  // Someone's picture (lib/avatar.ts), or undefined for their grey letter
  lookOf?: (userId: string) => AvatarLook | undefined;
  // Opens a sender's profile, or undefined when it can't be opened (someone who left the group)
  avatarAction: (message: Message) => (() => void) | undefined;
  // Someone else's message: a group message report, or in a pair chat, reporting them
  onReport?: (message: Message) => void;
  // Someone else's message: the chat shows as unread from there
  onMarkUnread?: (message: Message) => void;
  canSend: boolean;
  placeholder: string;
  autoFocus: boolean;
  emptyText: string;
  // Shown instead of the composer while the chat can't take messages
  closedText: string;
  // Errors and notices, between the messages and the composer
  notices: ReactNode;
  onSend: (draft: Draft) => Promise<void>;
  // My messages on their way (lib/chatMessages.ts), under the loaded ones, and what to do with one that failed
  pending: PendingMessage[];
  onRetry: (key: number) => void;
  onRemovePending: (key: number) => void;
  // An edit or delete went through: the saved message, to show straight away (Realtime brings it to everyone else)
  onMessageChanged: (message: Message) => void;
  // Someone's looks from the shop (lib/shop.ts), for their frame and name
  flairOf?: (userId: string) => Flair | undefined;
  // The chat's course (null for a friend chat), for sharing deadlines from it first
  course?: string | null;
  // Opens "Plan a study session" (StudyChatThread owns it, since it needs the conversation)
  onPlanSession?: () => void;
  // Bumped by StudyChatThread after a session is planned, so the cards load again
  sessionRevision?: number;
  // The top of the history (who the chat is with, the safety tip), shown once the oldest message is loaded
  intro?: ReactNode;
  // The "New messages" line goes above the first message from someone else at or after this position
  unreadFrom?: number | null;
  // Messages after this position arrived while the chat was open, and slide in
  freshAfter?: number | null;
  // "Ada is typing", or empty
  typingText?: string;
  // Scrolled up: how many new messages from others arrived since, and the way back down (undefined: not offered)
  unseen?: number;
  onJumpToLatest?: () => void;
  // Typing in the box, for "is typing" (lib/typing.ts), and the chat the box keeps its draft for
  onType?: () => void;
  onStopTyping?: () => void;
  draftKey?: number;
};

export default function ChatThread({
  me,
  group,
  messages,
  joinMarkers,
  truncated,
  onShowOlder,
  loadingOlder,
  ready,
  loading,
  listRef,
  onScroll,
  nameOf,
  lookOf,
  avatarAction,
  onReport,
  onMarkUnread,
  canSend,
  placeholder,
  autoFocus,
  emptyText,
  closedText,
  notices,
  onSend,
  pending,
  onRetry,
  onRemovePending,
  onMessageChanged,
  flairOf,
  course = null,
  onPlanSession,
  sessionRevision = 0,
  intro,
  unreadFrom = null,
  freshAfter = null,
  typingText = "",
  unseen = 0,
  onJumpToLatest,
  onType,
  onStopTyping,
  draftKey,
}: Props) {
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  // My message being edited in the composer, and the one waiting for "Delete it?"
  const [editing, setEditing] = useState<Message | null>(null);
  const [deleting, setDeleting] = useState<Message | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  // Phones: the message whose press-and-hold menu is open
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  // Everyone's reactions in this chat, by message
  const [reactions, setReactions] = useState<Map<number, MessageReaction[]>>(new Map());
  // The full emoji picker, for reacting with one that isn't in the quick six
  const [emojiFor, setEmojiFor] = useState<{ message: Message; anchor: DOMRect } | null>(null);
  // My six one-tap reactions, and whether I'm changing them
  const [quick, setQuick] = useState(DEFAULT_REACTIONS);
  // The three I use most, on the desktop toolbar. Counted once when the chat opens.
  const [top, setTop] = useState(DEFAULT_REACTIONS.slice(0, 3));
  const [customizing, setCustomizing] = useState(false);
  const [error, setError] = useState("");
  // Messages whose reactions have been asked for, and the ids of the ones shown now (for a reload after
  // reconnecting)
  const reactionsAskedFor = useRef(new Set<number>());
  const shownIds = useRef<number[]>([]);
  // Stickers: which message I'm reacting to with one, the sticker opened for Save / Report, and the ones I reported
  const [stickerReactFor, setStickerReactFor] = useState<Message | null>(null);
  // A sticker being stuck on a message, iMessage style (components/StuckStickers.tsx): picked from the tray, or
  // my stuck one picked up again. Nothing is saved until Stick.
  const [placing, setPlacing] = useState<(Placing & { message: Message }) | null>(null);
  const placingRef = useRef(placing);
  useEffect(() => {
    placingRef.current = placing;
  });
  const [stickerOpen, setStickerOpen] = useState<{ id: string; mine: boolean; message: Message } | null>(null);
  const [hiddenStickers, setHiddenStickers] = useState<Set<string>>(new Set());
  // Study sessions planned in this chat, and who's going
  const [sessions, setSessions] = useState<{ byId: Map<number, StudySession>; rsvps: Rsvp[] }>({ byId: new Map(), rsvps: [] });
  const [sessionLoads, setSessionLoads] = useState(0);
  const sessionIds = messages.flatMap((m) => (m.session_id ? [m.session_id] : [])).join(",");

  useEffect(() => {
    if (!cardsAvailable()) return;
    loadHiddenStickers().then(setHiddenStickers);
  }, []);

  useEffect(() => {
    const ids = sessionIds ? sessionIds.split(",").map(Number) : [];
    if (ids.length === 0) return;
    let live = true;
    loadSessions(ids)
      .then(({ sessions: loaded, rsvps }) => {
        if (live) setSessions({ byId: new Map(loaded.map((x) => [x.id, x])), rsvps });
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [sessionIds, sessionLoads, sessionRevision]);

  const putReactions = useCallback((rows: MessageReaction[]) => {
    setReactions((current) => {
      const next = new Map(current);
      for (const row of rows) {
        const others = (next.get(row.message_id) ?? []).filter((r) => r.user_id !== row.user_id);
        next.set(row.message_id, [...others, row]);
      }
      return next;
    });
  }, []);

  const fetchReactions = useCallback(
    (ids: number[]) => {
      for (const id of ids) reactionsAskedFor.current.add(id);
      loadReactions(ids)
        .then(putReactions)
        .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load reactions."));
    },
    [putReactions]
  );

  // Reactions on messages as they arrive
  useEffect(() => {
    shownIds.current = messages.map((m) => m.id);
    const fresh = shownIds.current.filter((id) => !reactionsAskedFor.current.has(id));
    if (fresh.length) fetchReactions(fresh);
  }, [messages, fetchReactions]);

  // A reaction ping (lib/live.ts) only names the message, and only reaches people who can read it, so its
  // reactions are loaded again through their read policy. Pings for messages that aren't shown here are skipped.
  // After a reconnect, or coming back to a hidden tab, the shown messages' reactions are loaded again in case some
  // were missed.
  useEffect(() => {
    let active = true;
    const changed = reloadQueue(async (ids) => {
      const rows = await loadReactions(ids);
      if (active) putReactions(rows);
    });
    const stop = listenLive(me, (ping) => {
      if (ping.kind === "reaction" && shownIds.current.includes(ping.messageId)) changed.ask([ping.messageId]);
      else if (ping.kind === "connected" && ping.after !== "first") changed.ask(shownIds.current);
    });
    return () => {
      active = false;
      changed.stop();
      stop();
    };
  }, [me, putReactions]);

  useEffect(() => {
    loadQuickReactions()
      .then((mine) => {
        setQuick(mine);
        return topReactions(mine);
      })
      .then(setTop)
      .catch(console.error);
  }, []);

  // Tap the same reaction again to take it back; tap another to switch
  async function toggleReaction(message: Message, emoji: Reaction) {
    const mineNow = reactions.get(message.id)?.find((r) => r.user_id === me);
    // A sticker chip (ChatMessage names them "sticker:<id>"): only mine can be taken back
    if (emoji.startsWith("sticker:")) return setStickerReaction(message, null);
    const next = mineNow?.emoji === emoji ? null : emoji;
    putReactions([{ message_id: message.id, user_id: me, emoji: next }]);
    setError("");
    try {
      await react(message.id, next);
    } catch (e) {
      putReactions([mineNow ?? { message_id: message.id, user_id: me, emoji: null }]);
      setError(e instanceof Error ? e.message : "Couldn't react.");
    }
  }

  // React with one of my stickers, or take mine back with null
  async function setStickerReaction(message: Message, stickerId: string | null) {
    const mineNow = reactions.get(message.id)?.find((r) => r.user_id === me);
    putReactions([{ message_id: message.id, user_id: me, emoji: null, sticker_id: stickerId }]);
    setError("");
    try {
      await reactSticker(message.id, stickerId);
    } catch (e) {
      putReactions([mineNow ?? { message_id: message.id, user_id: me, emoji: null, sticker_id: null }]);
      setError(e instanceof Error ? e.message : "Couldn't react.");
    }
  }

  // Where a newly picked sticker starts: near the message's top corner on the side away from its sender, tilted a
  // little, the way people slap one on in iMessage
  const firstPlace = (m: Message): StickerPlace => ({ x: m.sender === me ? 0.12 : 0.88, y: 0.15, size: 1, turn: m.sender === me ? -8 : 8 });

  const placeSticker = useCallback((place: StickerPlace) => {
    setPlacing((now) => (now ? { ...now, place } : now));
  }, []);

  // Stick: shown at once, put back if saving fails
  async function stick() {
    const now = placingRef.current;
    if (!now) return;
    setPlacing(null);
    const message = now.message;
    const mineNow = reactions.get(message.id)?.find((r) => r.user_id === me);
    putReactions([
      {
        message_id: message.id,
        user_id: me,
        emoji: null,
        sticker_id: now.sticker,
        sticker_x: now.place.x,
        sticker_y: now.place.y,
        sticker_size: now.place.size,
        sticker_turn: now.place.turn,
      },
    ]);
    setError("");
    try {
      await stickSticker(message.id, now.sticker, now.place);
    } catch (e) {
      putReactions([mineNow ?? { message_id: message.id, user_id: me, emoji: null, sticker_id: null }]);
      setError(e instanceof Error ? e.message : "Couldn't stick it.");
    }
  }

  // Escape puts it away without sticking
  useEffect(() => {
    if (!placing) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setPlacing(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [placing]);

  // What a card message shows instead of a bubble
  function cardFor(m: Message): ReactNode {
    if (m.content_kind === "sticker") {
      return (
        <ChatSticker
          id={m.sticker_id}
          seed={m.id}
          hidden={!!m.sticker_id && hiddenStickers.has(m.sticker_id)}
          onOpen={m.sticker_id ? () => setStickerOpen({ id: m.sticker_id!, mine: m.sender === me, message: m }) : undefined}
        />
      );
    }
    if (m.content_kind === "deadline" && m.deadline_card) return <DeadlineCardView card={m.deadline_card} mine={m.sender === me} />;
    if (m.content_kind === "session" && m.session_id) {
      return (
        <SessionCard
          session={sessions.byId.get(m.session_id)}
          rsvps={sessions.rsvps}
          me={me}
          nameOf={nameOf}
          canAnswer={canSend}
          onChanged={() => setSessionLoads((n) => n + 1)}
        />
      );
    }
    return undefined;
  }

  function jumpTo(messageId: number) {
    const el = document.getElementById(`msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("is-flashing");
    window.setTimeout(() => el.classList.remove("is-flashing"), 1200);
  }

  // The composer throws this back to keep the text and show the error
  async function saveEdit(message: Message, body: string) {
    onMessageChanged(await editMessage(message, body));
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    setError("");
    try {
      onMessageChanged(await deleteMessage(deleting));
      if (editing?.id === deleting.id) setEditing(null);
      if (replyTo?.id === deleting.id) setReplyTo(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete it.");
    } finally {
      setDeleteBusy(false);
      setDeleting(null);
    }
  }

  const rows = timelineRows(messages, joinMarkers, truncated);
  // The day of the last message drawn, while drawing them, for the dividers between days
  let shownDay: string | undefined;
  // The message the "New messages" line goes above: the first from someone else from where it's unread
  const newLineAt = unreadFrom === null ? null : (messages.find((m) => m.position >= unreadFrom && m.sender !== me)?.id ?? null);
  const byId = new Map(messages.map((m) => [m.id, m]));
  const reportable = (m: Message) => (onReport && m.sender !== me ? () => onReport(m) : undefined);
  // Only my own messages, while the chat can take messages (the database's rule too). A GIF has no text to edit;
  // a file's caption can be edited.
  const editable = (m: Message) => canSend && m.sender === me && !m.deleted_at && !m.gif_id && !m.content_kind;
  const deletable = (m: Message) => canSend && m.sender === me && !m.deleted_at;
  const startEdit = (m: Message) => {
    setReplyTo(null);
    setEditing(m);
  };
  const reply = (m: Message) => {
    setEditing(null);
    setReplyTo(m);
  };
  // Up arrow in an empty box edits my last message, like Discord and Slack
  const lastEditable = messages.findLast(editable);

  // The phone's press-and-hold menu, in the desktop toolbar's order. Mine: Edit, Reply, Copy text, Delete message.
  // Someone else's: Reply, Copy text, Mark unread, Report message.
  function sheetItems(m: Message) {
    const report = reportable(m);
    return [
      editable(m) && { label: "Edit", Icon: IconPencil, run: () => startEdit(m) },
      canSend && { label: "Reply", Icon: IconReply, run: () => reply(m) },
      m.body && !m.content_kind && { label: "Copy text", Icon: IconCopy, run: () => void navigator.clipboard.writeText(m.body ?? "").catch(console.error) },
      onMarkUnread && m.sender !== me && { label: "Mark unread", Icon: IconEyeOff, run: () => onMarkUnread(m) },
      report && { label: "Report message", Icon: IconAlert, run: report, danger: true },
      deletable(m) && { label: "Delete message", Icon: IconTrash, run: () => setDeleting(m), danger: true },
    ].filter((item) => !!item);
  }

  return (
    <>
      <div className="chat-stage">
      <div ref={listRef} onScroll={onScroll} role="log" aria-label="Messages" className="chat-list">
        {loading && <SkeletonMessages label="Loading messages." />}
        {ready && truncated && (
          <button type="button" className="btn btn-quiet btn-sm shrink-0 self-center" disabled={loadingOlder} onClick={onShowOlder}>
            {loadingOlder ? "Loading older messages." : "Show older messages"}
          </button>
        )}
        {ready && !truncated && intro}
        {ready && rows.length === 0 && pending.length === 0 && <p className="chat-empty">{emptyText}</p>}
        {ready &&
          rows.map((row, i) => {
            if (row.type === "join") {
              return (
                <p key={`join-${row.marker.membership_id}`} className="muted shrink-0 py-0.5 text-center text-xs">
                  {row.marker.is_me ? "You" : row.marker.first_name} joined the group
                </p>
              );
            }
            const m = row.message;
            const prevRow = rows[i - 1];
            const nextRow = rows[i + 1];
            const prev = prevRow?.type === "message" ? prevRow.message : undefined;
            const next = nextRow?.type === "message" ? nextRow.message : undefined;
            // The "New messages" line breaks a run, like a new day does
            const lineHere = m.id === newLineAt;
            const startsRun = !sameRun(prev, m) || lineHere;
            // My last loaded message still ends its run when one of mine is on its way under it
            const endsRun = !sameRun(m, next) || (next !== undefined && next.id === newLineAt);
            // The first message of each day gets the day above it. Not before the oldest one loaded when older ones
            // weren't, since that day may have started further up.
            const day = dayOf(m.created_at);
            const newDay = shownDay === undefined ? !truncated : shownDay !== day;
            shownDay = day;
            const divider = newDay && (
              <p key={`day-${m.id}`} className="chat-day" role="separator">
                <span>{dayLabel(m.created_at)}</span>
              </p>
            );
            const newLine = lineHere && (
              <p key="new-line" className="chat-new-line" role="separator">
                <span>New messages</span>
              </p>
            );
            return [
              divider,
              newLine,
              <ChatMessage
                key={m.id}
                message={m}
                me={me}
                nameOf={nameOf}
                look={lookOf?.(m.sender)}
                flair={flairOf?.(m.sender)}
                card={m.content_kind ? cardFor(m) : undefined}
                onStickerReact={canSend && cardsAvailable() ? () => setStickerReactFor(m) : undefined}
                placing={placing?.message.id === m.id ? placing : undefined}
                onPlace={placeSticker}
                onStick={stick}
                onCancelPlace={() => setPlacing(null)}
                onUnstick={() => {
                  setPlacing(null);
                  setStickerReaction(m, null);
                }}
                onMoveStuck={
                  canSend
                    ? (r) =>
                        r.sticker_id &&
                        setPlacing({
                          message: m,
                          sticker: r.sticker_id,
                          editing: true,
                          place: {
                            x: r.sticker_x ?? 0.5,
                            y: r.sticker_y ?? 0.5,
                            size: r.sticker_size ?? 1,
                            turn: r.sticker_turn ?? 0,
                          },
                        })
                    : undefined
                }
                original={m.reply_to !== null ? byId.get(m.reply_to) : undefined}
                reactions={reactions.get(m.id) ?? NO_REACTIONS}
                top={top}
                startsRun={startsRun}
                endsRun={endsRun}
                fresh={freshAfter !== null && m.position > freshAfter}
                group={group}
                onReact={canSend ? (emoji) => toggleReaction(m, emoji) : undefined}
                onMoreReactions={(anchor) => setEmojiFor({ message: m, anchor })}
                onReply={canSend ? () => reply(m) : undefined}
                onEdit={editable(m) ? () => startEdit(m) : undefined}
                onDelete={deletable(m) ? () => setDeleting(m) : undefined}
                onMenu={() => setMenuFor(m)}
                onJumpTo={jumpTo}
                onAvatar={avatarAction(m)}
                onReport={reportable(m)}
                onMarkUnread={onMarkUnread && m.sender !== me ? () => onMarkUnread(m) : undefined}
              />,
            ];
          })}
        {ready &&
          pending.map((p) => (
            <div key={`pending-${p.key}`} className={`msg is-mine is-pending is-fresh${p.failed ? " is-failed" : ""}`}>
              <div className="msg-main">
                <div className="msg-line">
                  <div className="bubble mine">
                    {p.draft.body?.trim() ? (
                      <MessageText body={p.draft.body.trim()} />
                    ) : p.draft.file ? (
                      <span>📎 {p.draft.file.name}</span>
                    ) : p.draft.sticker_id ? (
                      <span>Sticker</span>
                    ) : p.draft.deadline_card ? (
                      <span>📅 {p.draft.deadline_card.title}</span>
                    ) : (
                      <span>GIF</span>
                    )}
                  </div>
                </div>
                {p.failed ? (
                  <p className="msg-status" role="alert">
                    <IconAlert size={14} />
                    Not sent.
                    <button type="button" className="link" onClick={() => onRetry(p.key)}>
                      Retry
                    </button>
                    <button type="button" className="link" onClick={() => onRemovePending(p.key)}>
                      Remove
                    </button>
                  </p>
                ) : (
                  <p className="msg-status">Sending…</p>
                )}
              </div>
            </div>
          ))}
      </div>

      {/* Over the bottom of the messages, so neither pushes them around: who's typing, and the way back down */}
      <div className="chat-float">
        <p className={`chat-typing${typingText ? " is-on" : ""}`} aria-live="polite">
          {typingText && (
            <>
              <span className="typing-dots" aria-hidden="true"><span /><span /><span /></span>
              {typingText}…
            </>
          )}
        </p>
        {onJumpToLatest && (
          <button type="button" className="chat-jump" onClick={onJumpToLatest}>
            {unseen > 0 ? `${unseen} new` : "Latest"}
            <IconArrowDown size={14} />
          </button>
        )}
      </div>
      </div>

      {notices}
      {error && <p role="alert" className="error-text px-4 pb-2">{error}</p>}

      {canSend ? (
        <ChatComposer
          placeholder={placeholder}
          disabled={!ready}
          autoFocus={autoFocus}
          replyTo={replyTo && { message: replyTo, name: replyTo.sender === me ? "yourself" : nameOf(replyTo.sender) }}
          onCancelReply={() => setReplyTo(null)}
          editing={editing}
          onCancelEdit={() => setEditing(null)}
          onSaveEdit={saveEdit}
          onSend={onSend}
          course={course}
          onPlanSession={onPlanSession}
          draftKey={draftKey}
          onType={onType}
          onStopTyping={onStopTyping}
          onEditLast={lastEditable ? () => startEdit(lastEditable) : undefined}
        />
      ) : (
        <p className="chat-bottom muted border-t border-border px-4 py-3 text-sm">{closedText}</p>
      )}

      {menuFor && (
        <Sheet title="Message actions" showTitle={false} onClose={() => setMenuFor(null)}>
          {canSend && (
            <div className="reaction-picker is-sheet">
              {quick.map((emoji, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`React ${emoji}`}
                  onClick={() => {
                    toggleReaction(menuFor, emoji);
                    setMenuFor(null);
                  }}
                >
                  {emoji}
                </button>
              ))}
              {cardsAvailable() && (
                <button
                  type="button"
                  className="reaction-more"
                  aria-label="React with a sticker"
                  onClick={() => {
                    setStickerReactFor(menuFor);
                    setMenuFor(null);
                  }}
                >
                  <IconSticker size={20} />
                </button>
              )}
              <button
                type="button"
                className="reaction-more"
                aria-label="More emoji"
                onClick={(e) => {
                  setEmojiFor({ message: menuFor, anchor: e.currentTarget.getBoundingClientRect() });
                  setMenuFor(null);
                }}
              >
                <IconPlus size={20} />
              </button>
            </div>
          )}
          <ul className={`sheet-list${canSend ? " mt-3" : ""}`}>
            {sheetItems(menuFor).map(({ label, Icon, run, danger }) => (
              <li key={label}>
                <button
                  type="button"
                  className={`sheet-item${danger ? " text-danger" : ""}`}
                  onClick={() => {
                    setMenuFor(null);
                    run();
                  }}
                >
                  <Icon size={18} />
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}

      {emojiFor && (
        <EmojiPicker
          anchor={emojiFor.anchor}
          quick={quick}
          onCustomize={() => {
            setEmojiFor(null);
            setCustomizing(true);
          }}
          onClose={() => setEmojiFor(null)}
          onPick={(emoji) => {
            const mine = reactions.get(emojiFor.message.id)?.find((r) => r.user_id === me);
            // Picking the one I already have keeps it, rather than taking it back
            if (mine?.emoji !== emoji) toggleReaction(emojiFor.message, emoji);
            setEmojiFor(null);
          }}
        />
      )}

      {stickerReactFor && (
        <StickerTray
          title={stickingAvailable() ? "Stick a sticker on it" : "React with a sticker"}
          onClose={() => setStickerReactFor(null)}
          onPick={(id) => {
            // Stuck on the message where I put it, or (before the stuck stickers migration) a chip under it
            if (stickingAvailable()) {
              setPlacing({ message: stickerReactFor, sticker: id, editing: false, place: firstPlace(stickerReactFor) });
            } else {
              setStickerReaction(stickerReactFor, id);
            }
            setStickerReactFor(null);
          }}
        />
      )}

      {stickerOpen && (
        <StickerActions
          sticker={stickerOpen}
          onClose={() => setStickerOpen(null)}
          onHidden={(id) => setHiddenStickers((h) => new Set([...h, id]))}
          onDelete={deletable(stickerOpen.message) ? () => setDeleting(stickerOpen.message) : undefined}
        />
      )}

      {customizing && (
        <CustomizeReactions
          quick={quick}
          onClose={() => setCustomizing(false)}
          onSave={async (emojis) => {
            await saveQuickReactions(emojis);
            setQuick(emojis);
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete this message?"
          confirmLabel="Delete"
          danger
          busy={deleteBusy}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        >
          It's deleted for everyone in this chat, and "Message deleted" shows where it was. This can't be undone.
        </ConfirmDialog>
      )}
    </>
  );
}

// Tapping a sticker: save it to my tray, or report it (which hides it for me at once). One I sent can be deleted
// from here too, since tapping it is what people try first (press and hold works as well).
function StickerActions({
  sticker,
  onClose,
  onHidden,
  onDelete,
}: {
  sticker: { id: string; mine: boolean };
  onClose: () => void;
  onHidden: (id: string) => void;
  onDelete?: () => void;
}) {
  const [state, setState] = useState<"idle" | "busy" | "saved" | "reporting">("idle");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  async function run(work: () => Promise<void>, after: () => void) {
    setError("");
    const before = state;
    setState("busy");
    try {
      await work();
      after();
    } catch (e) {
      setError((e as Error).message);
      setState(before);
    }
  }

  return (
    <Sheet title="Sticker" onClose={onClose}>
      <div className="flex flex-col items-center gap-4">
        <div className="h-40 w-40">
          <ChatSticker id={sticker.id} seed={0} />
        </div>
        {state === "reporting" ? (
          <form
            className="flex w-full flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!reason.trim()) return;
              run(() => reportSticker(sticker.id, reason), () => {
                onHidden(sticker.id);
                onClose();
              });
            }}
          >
            <textarea
              className="input min-h-20 py-2"
              value={reason}
              maxLength={1000}
              placeholder="What's wrong with it?"
              aria-label="What's wrong with it?"
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
            <p className="muted text-xs">The Cohort team sees the sticker and your reason. It's hidden for you right away.</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-quiet" onClick={() => setState("idle")}>
                Back
              </button>
              <button type="submit" className="btn btn-danger" disabled={!reason.trim()}>
                Report
              </button>
            </div>
          </form>
        ) : (
          <div className="flex w-full flex-col gap-2">
            {!sticker.mine && (
              <button
                type="button"
                className="btn btn-primary btn-lg btn-block"
                disabled={state !== "idle"}
                onClick={() => run(() => saveSticker(sticker.id), () => setState("saved"))}
              >
                {state === "saved" ? "Saved to your stickers" : "Save sticker"}
              </button>
            )}
            {!sticker.mine && (
              <button type="button" className="btn btn-quiet btn-block text-danger" onClick={() => setState("reporting")}>
                Report sticker
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                className="btn btn-quiet btn-block text-danger"
                onClick={() => {
                  onClose();
                  onDelete();
                }}
              >
                <IconTrash size={16} />
                Delete message
              </button>
            )}
            {sticker.mine && (
              <p className="muted text-center text-sm">
                To take it out of your stickers, open the sticker button in any chat and press Edit.
              </p>
            )}
          </div>
        )}
        {error && <p className="error-text">{error}</p>}
      </div>
    </Sheet>
  );
}
