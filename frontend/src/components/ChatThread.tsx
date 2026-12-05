import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { AvatarLook } from "../lib/avatar";
import {
  DEFAULT_REACTIONS,
  loadQuickReactions,
  loadReactions,
  react,
  saveQuickReactions,
  type ChatMessage as Message,
  type Draft,
  type MessageReaction,
  type Reaction,
} from "../lib/chatMessages";
import type { StudyGroupJoinMarker } from "../lib/studyBuddy";
import { supabase } from "../lib/supabase";
import ChatComposer from "./ChatComposer";
import ChatMessage from "./ChatMessage";
import EmojiPicker, { CustomizeReactions } from "./EmojiPicker";
import ForwardSheet, { type ForwardTarget } from "./ForwardSheet";
import { IconCopy, IconFlag, IconForward, IconPlus, IconReply } from "./Icons";
import { Button, FieldError, MenuItem, MenuList, Sheet } from "./ui";

// The messages and composer of one study buddy chat, pair or group: laying out the messages, the line between days
// and join notices, replies, reactions, forwarding, and the phone menu. StudyChatThread around it owns loading the messages, their live
// updates, access checks, scrolling, marking the chat read, the header and moderation, and hands the messages in.
// The reactions on those messages are loaded and kept live here.

// Each mount gets its own Realtime topic, since the one before may still be unsubscribing
let reactionChannels = 0;

// Their messages are grouped like Discord: the avatar shows on the first of a run, and a pause this long starts
// a new run
const RUN_GAP_MS = 10 * 60 * 1000;

type TimelineRow = { type: "message"; message: Message } | { type: "join"; marker: StudyGroupJoinMarker };

// The line between days in a chat: "Today", "Yesterday", "Wednesday, Dec 2"
function dayLabel(timestamp: string) {
  const date = new Date(timestamp);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === new Date().toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

// Two messages in one run: the same sender, the same day, no long pause
function sameRun(a: Message | undefined, b: Message | undefined) {
  return (
    !!a &&
    !!b &&
    a.sender === b.sender &&
    new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString() &&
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
  // Their avatar's color seed (their user id), so they look the same everywhere
  seedOf: (userId: string) => string | undefined;
  // Someone's picture (lib/avatar.ts), or undefined for their letter
  lookOf?: (userId: string) => AvatarLook | undefined;
  // Opens a sender's profile, or undefined when it can't be opened (someone who left the group)
  avatarAction: (message: Message) => (() => void) | undefined;
  // Group chats: report someone else's message
  onReport?: (message: Message) => void;
  canSend: boolean;
  placeholder: string;
  autoFocus: boolean;
  // What the chat shows with no messages yet, and instead of the messages when they couldn't load
  empty: ReactNode;
  failed: ReactNode;
  // Shown instead of the composer while the chat can't take messages
  closedText: string;
  // Errors and notices, between the messages and the composer
  notices: ReactNode;
  onSend: (draft: Draft) => Promise<void>;
  // My other chats, for Forward
  forwardTargets: ForwardTarget[];
  onNotice: (text: string) => void;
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
  seedOf,
  lookOf,
  avatarAction,
  onReport,
  canSend,
  placeholder,
  autoFocus,
  empty,
  failed,
  closedText,
  notices,
  onSend,
  forwardTargets,
  onNotice,
}: Props) {
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  // Phones: the message whose press-and-hold menu is open
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  // Everyone's reactions in this chat, by message
  const [reactions, setReactions] = useState<Map<number, MessageReaction[]>>(new Map());
  // The full emoji picker, for reacting with one that isn't in the quick six
  const [emojiFor, setEmojiFor] = useState<{ message: Message; anchor: DOMRect } | null>(null);
  // My six one-tap reactions, and whether I'm changing them
  const [quick, setQuick] = useState(DEFAULT_REACTIONS);
  const [customizing, setCustomizing] = useState(false);
  const [error, setError] = useState("");
  // The newest message that was there when the history first loaded: only ones after it pop in, so opening a chat
  // doesn't replay the whole conversation
  const [settledId, setSettledId] = useState<number | null>(null);
  if (ready && settledId === null) setSettledId(messages.at(-1)?.id ?? 0);
  // Messages whose reactions have been asked for, and the ids of the ones shown now (for a reload after
  // reconnecting)
  const reactionsAskedFor = useRef(new Set<number>());
  const shownIds = useRef<number[]>([]);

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

  // Reactions can't be filtered by chat, but Supabase only sends ones on messages I can read (the same rule as the
  // messages, so nothing from before I joined a group), and they're shown by message id, so ones from my other
  // chats are never drawn. Not deletes: reactions are never deleted by the app, and Supabase sends every delete to
  // anyone listening for them. After a reconnect, the shown messages' reactions are loaded again in case some
  // were missed.
  useEffect(() => {
    let active = true;
    let subscribed = false;
    const channel = supabase
      .channel(`study-chat-reactions-${++reactionChannels}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "study_message_reactions" }, (payload) => {
        if (active) putReactions([payload.new as MessageReaction]);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "study_message_reactions" }, (payload) => {
        if (active) putReactions([payload.new as MessageReaction]);
      })
      .subscribe((status) => {
        if (!active || status !== "SUBSCRIBED") return;
        if (subscribed && shownIds.current.length) fetchReactions(shownIds.current);
        subscribed = true;
      });
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [putReactions, fetchReactions]);

  useEffect(() => {
    loadQuickReactions().then(setQuick).catch(console.error);
  }, []);

  // Tap the same reaction again to take it back; tap another to switch
  async function toggleReaction(message: Message, emoji: Reaction) {
    const mineNow = reactions.get(message.id)?.find((r) => r.user_id === me);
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

  function jumpTo(messageId: number) {
    const el = document.getElementById(`msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("is-flashing");
    window.setTimeout(() => el.classList.remove("is-flashing"), 1200);
  }

  const rows = timelineRows(messages, joinMarkers, truncated);
  const byId = new Map(messages.map((m) => [m.id, m]));
  const reportable = (m: Message) => (onReport && m.sender !== me ? () => onReport(m) : undefined);

  return (
    <>
      <div ref={listRef} onScroll={onScroll} role="log" aria-label="Messages" className="chat-log chat-list">
        <p className="chat-safety">Meet somewhere public on campus, and don't share personal details until you're comfortable.</p>
        {loading && (
          <p className="chat-hello" role="status">
            Loading messages…
          </p>
        )}
        {failed}
        {/* Only the newest messages load when a chat opens (#216) */}
        {ready && truncated && (
          <Button variant="quiet" size="sm" className="shrink-0 self-center" loading={loadingOlder} onClick={onShowOlder}>
            {loadingOlder ? "Loading older messages…" : "Show older messages"}
          </Button>
        )}
        {ready && rows.length === 0 && empty}
        {ready &&
          rows.map((row, i) => {
            if (row.type === "join") {
              return (
                <p key={`join-${row.marker.membership_id}`} className="chat-day">
                  {row.marker.is_me ? "You" : row.marker.first_name} joined the group
                </p>
              );
            }
            const m = row.message;
            const prevRow = rows[i - 1];
            const nextRow = rows[i + 1];
            const prev = prevRow?.type === "message" ? prevRow.message : undefined;
            const next = nextRow?.type === "message" ? nextRow.message : undefined;
            const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
            return (
              <Fragment key={m.id}>
                {newDay && <p className="chat-day">{dayLabel(m.created_at)}</p>}
                <ChatMessage
                  message={m}
                  me={me}
                  nameOf={nameOf}
                  seed={seedOf(m.sender)}
                  look={lookOf?.(m.sender)}
                  original={m.reply_to !== null ? byId.get(m.reply_to) : undefined}
                  reactions={reactions.get(m.id) ?? []}
                  quick={quick}
                  startsRun={!sameRun(prev, m)}
                  endsRun={!sameRun(m, next)}
                  isNew={settledId !== null && m.id > settledId}
                  group={group}
                  onReact={canSend ? (emoji) => toggleReaction(m, emoji) : undefined}
                  onMoreReactions={(anchor) => setEmojiFor({ message: m, anchor })}
                  onReply={canSend ? () => setReplyTo(m) : undefined}
                  onForward={() => setForwarding(m)}
                  onMenu={() => setMenuFor(m)}
                  onJumpTo={jumpTo}
                  onAvatar={avatarAction(m)}
                  onReport={reportable(m)}
                />
              </Fragment>
            );
          })}
      </div>

      {notices}
      {error && (
        <div role="alert">
          <FieldError className="chat-error">{error}</FieldError>
        </div>
      )}

      {canSend ? (
        <ChatComposer
          placeholder={placeholder}
          disabled={!ready}
          autoFocus={autoFocus}
          replyTo={replyTo && { message: replyTo, name: replyTo.sender === me ? "yourself" : nameOf(replyTo.sender) }}
          onCancelReply={() => setReplyTo(null)}
          onSend={onSend}
        />
      ) : (
        <p className="composer composer-waiting">{closedText}</p>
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
          <div className={canSend ? "mt-3" : undefined}>
            <MenuList>
              {canSend && (
                <MenuItem
                  icon={<IconReply size={18} />}
                  onClick={() => {
                    setReplyTo(menuFor);
                    setMenuFor(null);
                  }}
                >
                  Reply
                </MenuItem>
              )}
              <MenuItem
                icon={<IconForward size={18} />}
                onClick={() => {
                  setForwarding(menuFor);
                  setMenuFor(null);
                }}
              >
                Forward
              </MenuItem>
              {menuFor.body && (
                <MenuItem
                  icon={<IconCopy size={18} />}
                  onClick={() => {
                    navigator.clipboard.writeText(menuFor.body ?? "").catch(console.error);
                    setMenuFor(null);
                  }}
                >
                  Copy text
                </MenuItem>
              )}
              {reportable(menuFor) && (
                <MenuItem
                  icon={<IconFlag size={18} />}
                  danger
                  onClick={() => {
                    reportable(menuFor)?.();
                    setMenuFor(null);
                  }}
                >
                  Report
                </MenuItem>
              )}
            </MenuList>
          </div>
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

      {forwarding && (
        <ForwardSheet
          message={forwarding}
          targets={forwardTargets}
          onClose={() => setForwarding(null)}
          onSent={(count) => {
            setForwarding(null);
            onNotice(count === 1 ? "Forwarded." : `Forwarded to ${count} chats.`);
          }}
        />
      )}
    </>
  );
}
