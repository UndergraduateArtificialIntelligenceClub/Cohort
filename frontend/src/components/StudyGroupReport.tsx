import { useState, type FormEvent } from "react";
import { FORMER_MEMBER, MAX_REPORT, reportGroupMessage } from "../lib/studyBuddy";
import { Avatar, Button, Field, FieldError, Sheet, Textarea } from "./ui";

// Reporting one message in a study group (its flag in components/StudyChatThread.tsx). It goes to the Cohort team
// with a few messages around it; blocking the sender as well is a choice here, not automatic like in a buddy chat.

type Props = {
  conversationId: number;
  messageId: number;
  // Null when the sender has left the group and their name isn't known (#60)
  senderName: string | null;
  // Their user id, so their avatar is the same color as in the chat
  senderId?: string;
  messageBody?: string;
  onClose: () => void;
  onReported: (blocked: boolean) => void;
};

export function StudyGroupReport({ conversationId, messageId, senderName, senderId, messageBody, onClose, onReported }: Props) {
  const [reason, setReason] = useState("");
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reason.trim()) return;
    setBusy(true);
    setError("");
    try {
      await reportGroupMessage(conversationId, messageId, reason.trim(), block);
      onReported(block);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the report.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title="Report a message"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit} aria-busy={busy} className="flex flex-col gap-4">
        {messageBody && (
          <div className="report-quote">
            <Avatar name={senderName ?? FORMER_MEMBER} seed={senderId} />
            <div className="min-w-0">
              <p className="font-bold">{senderName ?? FORMER_MEMBER}</p>
              <blockquote>{messageBody}</blockquote>
            </div>
          </div>
        )}
        <p className="muted text-sm">
          The Cohort team will receive this message, your reason and a few nearby messages you can see.
        </p>
        <Field label="Reason">
          <Textarea
            className="min-h-24"
            value={reason}
            maxLength={MAX_REPORT}
            required
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
            autoFocus
          />
        </Field>
        <label className="option">
          <input type="checkbox" checked={block} disabled={busy} onChange={(event) => setBlock(event.target.checked)} />
          <span>
            <span className="option-label">
              {senderName ? `Also block ${senderName}` : "Also block this former member"}
            </span>
            <span className="muted">
              {senderName
                ? `Blocking removes you from every group you share with ${senderName} and prevents future matches with them.`
                : "Blocking removes you from any other group you share with them and prevents future matches with them."}
            </span>
          </span>
        </label>
        {error && (
          <div role="alert">
            <FieldError>{error}</FieldError>
          </div>
        )}
        <div className="modal-actions">
          <span className="flex-1" />
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!reason.trim()}>
            {busy ? "Sending report…" : "Send report"}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
