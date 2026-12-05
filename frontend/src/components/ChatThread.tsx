import { useCallback, useEffect, useRef, useState } from "react";
import { loadMessages, sendMessage, type ChatKey, type ChatMessage as Message } from "../lib/chatMessages";
import { supabase } from "../lib/supabase";
import ChatComposer from "./ChatComposer";
import ChatMessage from "./ChatMessage";
import ForwardSheet, { type ForwardTarget } from "./ForwardSheet";
import Sheet from "./Sheet";
import { IconCopy, IconForward, IconReply } from "./Icons";

// The messages and composer of one study buddy chat: loading, live updates, replies and forwarding.
// The page around it (pages/StudyBuddy.tsx) owns the header, unmatch/block/report and marking the chat read.
// It only knows the chat by its ChatKey, so it works the same for any kind of chat.

// Their messages are grouped like Discord: the avatar shows on the first of a run, and a pause this long starts
// a new run
const RUN_GAP_MS = 10 * 60 * 1000;

type Props = {
  chat: ChatKey;
  me: string;
  // First name of someone in the chat
  nameOf: (userId: string) => string;
  placeholder: string;
  emptyText: string;
  // My other chats, for Forward
  forwardTargets: ForwardTarget[];
  // A message from someone else arrived while the chat is open
  onIncoming: (message: Message) => void;
  onAvatar: () => void;
  onNotice: (text: string) => void;
};

export default function ChatThread({ chat, me, nameOf, placeholder, emptyText, forwardTargets, onIncoming, onAvatar, onNotice }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  // Phones: the message whose press-and-hold menu is open
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  // Live updates take one filter, which is the chat's one key column
  const [keyColumn, keyValue] = Object.entries(chat)[0];
  const chatFilter = `${keyColumn}=eq.${keyValue}`;
  const chatKey = JSON.stringify(chat);
  // The page's callback, without re-subscribing every time the page draws a new one
  const incoming = useRef(onIncoming);
  useEffect(() => {
    incoming.current = onIncoming;
  }, [onIncoming]);

  // Add messages we don't have yet (my own send and the live echo both arrive)
  const merge = useCallback((incoming: Message[]) => {
    setMessages((current) => {
      const seen = new Set(current.map((m) => m.id));
      const added = incoming.filter((m) => !seen.has(m.id));
      if (!added.length) return current;
      return [...current, ...added].sort((a, b) => a.id - b.id);
    });
  }, []);

  // Load the chat, then listen for new messages while it's open
  useEffect(() => {
    let active = true;
    const key = JSON.parse(chatKey) as ChatKey;
    loadMessages(key)
      .then((loaded) => {
        if (active) merge(loaded);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load messages."));
    const channel = supabase
      .channel(`chat-thread-${chatFilter}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "study_messages", filter: chatFilter }, (payload) => {
        const message = payload.new as Message;
        merge([message]);
        if (message.sender !== me) incoming.current(message);
      })
      .subscribe();
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [chatKey, chatFilter, me, merge]);

  // Keep the newest message in view
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length]);

  function jumpTo(messageId: number) {
    const el = document.getElementById(`msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("is-flashing");
    window.setTimeout(() => el.classList.remove("is-flashing"), 1200);
  }

  const byId = new Map(messages.map((m) => [m.id, m]));

  return (
    <>
      <div ref={listRef} aria-live="polite" className="chat-list">
        {messages.length === 0 && <p className="muted m-auto text-xs">{emptyText}</p>}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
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
              onReply={() => setReplyTo(m)}
              onForward={() => setForwarding(m)}
              onMenu={() => setMenuFor(m)}
              onJumpTo={jumpTo}
              onAvatar={onAvatar}
            />
          );
        })}
      </div>

      {error && <p className="error-text px-4 pb-2">{error}</p>}

      <ChatComposer
        placeholder={placeholder}
        replyTo={replyTo && { message: replyTo, name: replyTo.sender === me ? "yourself" : nameOf(replyTo.sender) }}
        onCancelReply={() => setReplyTo(null)}
        onSend={async (draft) => merge([await sendMessage(chat, draft)])}
      />

      {menuFor && (
        <Sheet title="Message actions" showTitle={false} onClose={() => setMenuFor(null)}>
          <ul className="sheet-list">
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
