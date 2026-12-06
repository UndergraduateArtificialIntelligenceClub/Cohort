import { useState, type FormEvent } from "react";
import type { AvatarLook } from "../lib/avatar";
import { MAX_REPORT, block, report, unmatch } from "../lib/studyBuddy";
import Avatar from "./Avatar";
import BuddyProfile from "./BuddyProfile";
import ConfirmDialog from "./ConfirmDialog";
import { IconChevronLeft, IconMore } from "./Icons";
import Sheet from "./Sheet";

type Props = {
  matchId: number;
  name: string;
  // Their picture, if they've picked one (lib/avatar.ts)
  look: AvatarLook | undefined;
  // null for a friend (lib/friends.ts): "Remove friend" instead of Unmatch, with no course rules
  course: string | null;
  onLeave: (notice: string) => void;
  onBack?: () => void;
  profileOpen: boolean;
  setProfileOpen: (open: boolean) => void;
  // The report form under the header. Kept by the chat, since "Report message" on one of their messages opens it too.
  reporting: boolean;
  setReporting: (open: boolean) => void;
};

function PairStudyChatHeader({
  matchId,
  name,
  look,
  course,
  onLeave,
  onBack,
  profileOpen,
  setProfileOpen,
  reporting,
  setReporting,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [asking, setAsking] = useState<"unmatch" | "block" | null>(null);
  const friend = course === null;
  const endLabel = friend ? "Remove friend" : "Unmatch";
  // Under the course name in the header
  const meta = course ?? "Friend";

  // Run unmatch, block or report, then close the chat with a message
  async function run(action: () => Promise<void>, notice: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      onLeave(notice);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  function confirmUnmatch() {
    setAsking("unmatch");
  }

  function confirmBlock() {
    setAsking("block");
  }

  function sendReport(e: FormEvent) {
    e.preventDefault();
    run(() => report(matchId, reason), `Thanks for telling us. The Cohort team will look at your report, and ${name} is blocked.`);
  }

  return (
    <>
      {onBack ? (
        <div className="chat-top">
          <button type="button" className="icon-btn" aria-label="Back to inbox" onClick={onBack}>
            <IconChevronLeft size={22} />
          </button>
          <button type="button" className="chat-profile" onClick={() => setProfileOpen(true)}>
            <Avatar name={name} look={look} size="lg" />
            <span className="row-text">
              <span className="row-title">{name}</span>
              <span className="row-meta">{meta}</span>
            </span>
            <span className="sr-only">View profile</span>
          </button>
          <button type="button" className="icon-btn" aria-label="Chat options" disabled={busy} onClick={() => setMenuOpen(true)}>
            <IconMore size={22} />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1 border-b border-border px-4 py-3">
          <button type="button" className="chat-profile" onClick={() => setProfileOpen(true)}>
            <Avatar name={name} look={look} size="lg" />
            <span className="row-text">
              <span className="row-title">{name}</span>
              <span className="row-meta">{meta}</span>
            </span>
            <span className="sr-only">View profile</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={confirmUnmatch}
            className="btn btn-quiet btn-sm"
          >
            {endLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={confirmBlock}
            className="btn btn-quiet btn-sm btn-danger-text"
          >
            Block
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setReporting(!reporting)}
            className="btn btn-quiet btn-sm btn-danger-text"
          >
            Report
          </button>
        </div>
      )}

      {asking === "unmatch" && (friend ? (
        <ConfirmDialog
          title={`Remove ${name} as a friend?`}
          confirmLabel="Remove"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            run(() => unmatch(matchId), `You removed ${name} as a friend.`);
          }}
        >
          The chat closes for both of you. To be friends again, one of you sends a new invite link. To stop {name}
          from adding you, block them instead.
        </ConfirmDialog>
      ) : (
        <ConfirmDialog
          title={`Unmatch with ${name}?`}
          confirmLabel="Unmatch"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            run(() => unmatch(matchId), `You unmatched with ${name}. You won't be paired again in ${course} for a day.`);
          }}
        >
          The chat closes for both of you, and you won't be paired again in {course} for a day. To never be
          paired with {name} again, block them instead.
        </ConfirmDialog>
      ))}

      {asking === "block" && (
        <ConfirmDialog
          title={`Block ${name}?`}
          confirmLabel="Block"
          danger
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            run(() => block(matchId), `You blocked ${name}. You won't be paired with them again. You can undo this on the Manage account page.`);
          }}
        >
          Your chats with {name} will end and you’ll leave every study group you share. You won't be paired with them
          again unless you unblock them from Manage account.
        </ConfirmDialog>
      )}

      {profileOpen && (
        <BuddyProfile
          matchId={matchId}
          name={name}
          look={look}
          course={course}
          onClose={() => setProfileOpen(false)}
          onBlock={() => {
            setProfileOpen(false);
            confirmBlock();
          }}
          onReport={() => {
            setProfileOpen(false);
            setReporting(true);
          }}
        />
      )}

      {menuOpen && (
        <Sheet title={`Chat with ${name}`} showTitle={false} onClose={() => setMenuOpen(false)}>
          <ul className="sheet-list">
            <li>
              <button
                type="button"
                className="sheet-item sheet-item-2"
                onClick={() => {
                  setMenuOpen(false);
                  confirmUnmatch();
                }}
              >
                {endLabel}
                <small>
                  {friend ? "End the chat. You'd need a new invite link to be friends again." : `End the chat. You won't be paired again in ${course} for a day.`}
                </small>
              </button>
            </li>
            <li>
              <button
                type="button"
                className="sheet-item sheet-item-2 text-danger"
                onClick={() => {
                  setMenuOpen(false);
                  confirmBlock();
                }}
              >
                Block {name}
                <small>
                  {friend
                    ? "They can't add you as a friend or be paired with you again unless you unblock them."
                    : "You won't be paired with them again, in any course, unless you unblock them."}
                </small>
              </button>
            </li>
            <li>
              <button
                type="button"
                className="sheet-item sheet-item-2 text-danger"
                onClick={() => {
                  setMenuOpen(false);
                  setReporting(true);
                }}
              >
                Report {name}
                <small>Goes to the Cohort team with a copy of this chat. Also blocks them.</small>
              </button>
            </li>
          </ul>
          <button type="button" className="btn btn-lg btn-block mt-3" onClick={() => setMenuOpen(false)}>
            Cancel
          </button>
        </Sheet>
      )}

      {reporting && (
        <form onSubmit={sendReport} className="flex flex-col gap-2 border-b border-border bg-danger-subtle px-4 py-3">
          <label className="field">
            <span className="field-label">
              What happened? The Cohort team receives your reason and a copy of this chat. Reporting blocks {name}
              and removes you from every study group you share.
            </span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={MAX_REPORT}
              className="input h-20"
              autoFocus
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !reason.trim()}
              className="btn btn-danger btn-sm"
            >
              Send report and block
            </button>
            <button
              type="button"
              onClick={() => setReporting(false)}
              className="btn btn-quiet btn-sm"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="error-text px-4 py-2">{error}</p>}
    </>
  );
}

export default PairStudyChatHeader;
