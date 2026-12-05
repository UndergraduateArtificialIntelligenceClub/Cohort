import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_REACTIONS,
  loadMessages,
  loadQuickReactions,
  loadReactions,
  react,
  saveQuickReactions,
  sendMessage,
  type ChatKey,
  type ChatMessage as Message,
  type MessageReaction,
  type Reaction,
} from "../lib/chatMessages";
import { supabase } from "../lib/supabase";
import ChatComposer from "./ChatComposer";
import ChatMessage from "./ChatMessage";
import EmojiPicker, { CustomizeReactions } from "./EmojiPicker";
import ForwardSheet, { type ForwardTarget } from "./ForwardSheet";
import Sheet from "./Sheet";
import { IconCopy, IconForward, IconPlus, IconReply } from "./Icons";

// The messages and composer of one study buddy chat: loading, live updates, replies, reactions and forwarding.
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
  // Everyone's reactions in this chat, by message
  const [reactions, setReactions] = useState<Map<number, MessageReaction[]>>(new Map());
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  // Phones: the message whose press-and-hold menu is open
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  // The full emoji picker, for reacting with one that isn't in the quick six
  const [emojiFor, setEmojiFor] = useState<{ message: Message; anchor: DOMRect } | null>(null);
  // My six one-tap reactions, and whether I'm changing them
  const [quick, setQuick] = useState(DEFAULT_REACTIONS);
  const [customizing, setCustomizing] = useState(false);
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

  // Load the chat and its reactions, then listen for new messages and reactions while it's open
  useEffect(() => {
    let active = true;
    const key = JSON.parse(chatKey) as ChatKey;
    loadMessages(key)
      .then(async (loaded) => {
        if (!active) return;
        merge(loaded);
        putReactions(await loadReactions(loaded.map((m) => m.id)));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load messages."));
    const channel = supabase
      .channel(`chat-thread-${chatFilter}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "study_messages", filter: chatFilter }, (payload) => {
        const message = payload.new as Message;
        merge([message]);
        if (message.sender !== me) incoming.current(message);
      })
      // Reactions can't be filtered by chat, but Supabase only sends ones on messages I can read, and they're
      // shown by message id, so ones from my other chats are never drawn. Not deletes: reactions are never
      // deleted by the app, and Supabase sends every delete to anyone listening for them.
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "study_message_reactions" }, (payload) =>
        putReactions([payload.new as MessageReaction])
      )
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "study_message_reactions" }, (payload) =>
        putReactions([payload.new as MessageReaction])
      )
      .subscribe();
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [chatKey, chatFilter, me, merge, putReactions]);

  useEffect(() => {
    loadQuickReactions().then(setQuick).catch(console.error);
  }, []);

  // Keep the newest message in view
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length]);

  // Tap the same reaction again to take it back; tap another to switch
  async function toggleReaction(message: Message, emoji: Reaction) {
    const mineNow = reactions.get(message.id)?.find((r) => r.user_id === me);
    const next = mineNow?.emoji === emoji ? null : emoji;
    putReactions([{ message_id: message.id, user_id: me, emoji: next }]);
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
              reactions={reactions.get(m.id) ?? []}
              quick={quick}
              startsRun={startsRun}
              onReact={(emoji) => toggleReaction(m, emoji)}
              onMoreReactions={(anchor) => setEmojiFor({ message: m, anchor })}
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
          <ul className="sheet-list mt-3">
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
            {menuFor.body && (
              <li>
                <button
                  type="button"
                  className="sheet-item"
                  onClick={() => {
                    navigator.clipboard.writeText(menuFor.body ?? "").catch(console.error);
                    setMenuFor(null);
                  }}
                >
                  <IconCopy size={18} />
                  Copy text
                </button>
              </li>
            )}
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
