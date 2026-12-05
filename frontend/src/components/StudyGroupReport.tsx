import { useId, useState, type FormEvent } from "react";
import { FORMER_MEMBER, MAX_REPORT, reportGroupMessage } from "../lib/studyBuddy";
import Avatar from "./Avatar";
import Sheet from "./Sheet";

type Props = {
  conversationId: number;
  messageId: number;
  // Null when the sender has left the group and their name isn't known (#60)
  senderName: string | null;
  messageBody?: string;
  onClose: () => void;
  onReported: (blocked: boolean) => void;
};

export function StudyGroupReport({ conversationId, messageId, senderName, messageBody, onClose, onReported }: Props) {
  const [reason, setReason] = useState("");
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const blockHintId = useId();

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
    <Sheet title="Report a message" onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={submit} aria-busy={busy}>
        <div className="space-y-4">
          {messageBody && (
            <div className="flex items-start gap-2 rounded-lg border border-border bg-subtle p-3">
              <Avatar name={senderName ?? FORMER_MEMBER} />
              <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <p className="font-medium">{senderName ?? FORMER_MEMBER}</p>
                <blockquote className="max-h-32 overflow-y-auto whitespace-pre-wrap">{messageBody}</blockquote>
              </div>
            </div>
          )}
          <p className="muted text-sm">The Cohort team will receive this message, your reason and a few nearby messages you can see.</p>
          <label className="field">
            <span className="field-label">Reason</span>
            <textarea className="input min-h-24" value={reason} maxLength={MAX_REPORT} required disabled={busy}
              onChange={(event) => setReason(event.target.value)} autoFocus />
          </label>
          <div className="rounded-lg border border-border">
            <label className="flex min-h-11 items-center gap-3 px-3 py-2 font-medium">
              <input type="checkbox" className="size-5 shrink-0 accent-accent" checked={block} disabled={busy}
                aria-describedby={blockHintId} onChange={(event) => setBlock(event.target.checked)} />
              <span>{senderName ? `Also block ${senderName}` : "Also block this former member"}</span>
            </label>
            <p id={blockHintId} className="muted px-3 pb-3 text-sm">
              {senderName
                ? `Blocking removes you from every group you share with ${senderName} and prevents future matches with them.`
                : "Blocking removes you from any other group you share with them and prevents future matches with them."}
            </p>
          </div>
          {error && <p role="alert" className="error-text">{error}</p>}
        </div>
        <div className="modal-actions justify-end">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !reason.trim()}>
            {busy ? "Sending report…" : "Send report"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
