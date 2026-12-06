import { useState } from "react";
import { forwardMessage, type ChatMessage } from "../lib/chatMessages";
import type { ChatKey } from "../lib/studyBuddy";
import Avatar from "./Avatar";
import Sheet from "./Sheet";
import { IconCheck, IconForward, IconUsers } from "./Icons";

// Forward a message to some of my other chats, pair or group, like WhatsApp: tick up to 5 and send. The copy shows
// as "Forwarded", without who wrote it.

// course is null for a friend (lib/friends.ts)
export type ForwardTarget = { id: string; key: ChatKey; name: string; course: string | null; group: boolean };

// WhatsApp's limit, so one message can't be sprayed across everyone at once
const MAX_TARGETS = 5;

type Props = {
  message: ChatMessage;
  targets: ForwardTarget[];
  onClose: () => void;
  onSent: (count: number) => void;
};

export default function ForwardSheet({ message, targets, onClose, onSent }: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function toggle(id: string) {
    setPicked((current) =>
      current.includes(id) ? current.filter((p) => p !== id) : current.length < MAX_TARGETS ? [...current, id] : current
    );
  }

  async function send() {
    setBusy(true);
    setError("");
    try {
      await forwardMessage(
        message,
        targets.filter((t) => picked.includes(t.id)).map((t) => t.key)
      );
      onSent(picked.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't forward.");
      setBusy(false);
    }
  }

  return (
    <Sheet title="Forward to" onClose={busy ? () => {} : onClose}>
      {targets.length === 0 ? (
        <p className="muted">You have no other chats to forward to.</p>
      ) : (
        <ul className="forward-list">
          {targets.map((t) => {
            const on = picked.includes(t.id);
            const full = !on && picked.length >= MAX_TARGETS;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  className="chat-row"
                  aria-pressed={on}
                  disabled={busy || full}
                  onClick={() => toggle(t.id)}
                >
                  {t.group ? (
                    <span className="chat-row-icon is-group">
                      <IconUsers size={16} />
                    </span>
                  ) : (
                    <Avatar name={t.name} size="lg" />
                  )}
                  <span className="row-text">
                    <span className="row-title">{t.name}</span>
                    <span className="row-meta">{t.course ?? "Friend"}</span>
                  </span>
                  <span className={`forward-check${on ? " is-on" : ""}`}>{on && <IconCheck size={14} />}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="error-text mt-2">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn btn-lg flex-1" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary btn-lg flex-1" disabled={busy || picked.length === 0} onClick={send}>
          <IconForward size={16} />
          {picked.length > 1 ? `Send to ${picked.length}` : "Send"}
        </button>
      </div>
    </Sheet>
  );
}
