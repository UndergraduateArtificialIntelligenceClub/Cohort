import { useState, type ReactNode, type RefObject } from "react";
import type { ChatMessage as Message, Draft } from "../lib/chatMessages";
import type { StudyGroupJoinMarker } from "../lib/studyBuddy";
import ChatComposer from "./ChatComposer";
import ChatMessage from "./ChatMessage";
import ForwardSheet, { type ForwardTarget } from "./ForwardSheet";
import Sheet from "./Sheet";
import { IconAlert, IconCopy, IconForward, IconReply } from "./Icons";

// The messages and composer of one study buddy chat, pair or group: laying out the messages and join notices,
// replies, forwarding, and the phone menu. StudyChatThread around it owns loading, live updates, access checks, scrolling,
// marking the chat read, the header and moderation, and hands the messages in.

// Their messages are grouped like Discord: the avatar shows on the first of a run, and a pause this long starts
// a new run
const RUN_GAP_MS = 10 * 60 * 1000;

type TimelineRow = { type: "message"; message: Message } | { type: "join"; marker: StudyGroupJoinMarker };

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
  // Access is checked and the messages are loaded
  ready: boolean;
  // Still loading, with nothing gone wrong
  loading: boolean;
  listRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  // First name of someone in the chat
  nameOf: (userId: string) => string;
  // Opens a sender's profile, or undefined when it can't be opened (someone who left the group)
  avatarAction: (message: Message) => (() => void) | undefined;
  // Group chats: report someone else's message
  onReport?: (message: Message) => void;
  canSend: boolean;
  placeholder: string;
  autoFocus: boolean;
  emptyText: string;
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
  ready,
  loading,
  listRef,
  onScroll,
  nameOf,
  avatarAction,
  onReport,
  canSend,
  placeholder,
  autoFocus,
  emptyText,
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
      <div ref={listRef} onScroll={onScroll} role="log" aria-label="Messages" className="chat-list">
        {loading && <p className="muted m-auto text-xs">Loading messages.</p>}
        {ready && rows.length === 0 && <p className="muted m-auto text-center text-xs">{emptyText}</p>}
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
            const prev = prevRow?.type === "message" ? prevRow.message : undefined;
            const startsRun =
              !prev || prev.sender !== m.sender || Date.parse(m.created_at) - Date.parse(prev.created_at) > RUN_GAP_MS;
            return (
              <ChatMessage
                key={m.id}
                message={m}
                me={me}
                nameOf={nameOf}
                original={m.reply_to !== null ? byId.get(m.reply_to) : undefined}
                startsRun={startsRun}
                group={group}
                onReply={canSend ? () => setReplyTo(m) : undefined}
                onForward={() => setForwarding(m)}
                onMenu={() => setMenuFor(m)}
                onJumpTo={jumpTo}
                onAvatar={avatarAction(m)}
                onReport={reportable(m)}
              />
            );
          })}
      </div>

      {notices}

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
        <p className="chat-bottom muted border-t border-border px-4 py-3 text-sm">{closedText}</p>
      )}

      {menuFor && (
        <Sheet title="Message actions" showTitle={false} onClose={() => setMenuFor(null)}>
          <ul className="sheet-list">
            {canSend && (
              <li>
                <button
                  type="button"
                  className="sheet-item"
                  onClick={() => {
                    setReplyTo(menuFor);
                    setMenuFor(null);
                  }}
                >
                  <IconReply size={18} />
                  Reply
                </button>
              </li>
            )}
            <li>
              <button
                type="button"
                className="sheet-item"
                onClick={() => {
                  setForwarding(menuFor);
                  setMenuFor(null);
                }}
              >
                <IconForward size={18} />
                Forward
              </button>
            </li>
            <li>
              <button
                type="button"
                className="sheet-item"
                onClick={() => {
                  navigator.clipboard.writeText(menuFor.body).catch(console.error);
                  setMenuFor(null);
                }}
              >
                <IconCopy size={18} />
                Copy text
              </button>
            </li>
            {reportable(menuFor) && (
              <li>
                <button
                  type="button"
                  className="sheet-item"
                  onClick={() => {
                    reportable(menuFor)?.();
                    setMenuFor(null);
                  }}
                >
                  <IconAlert size={18} />
                  Report
                </button>
              </li>
            )}
          </ul>
        </Sheet>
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
