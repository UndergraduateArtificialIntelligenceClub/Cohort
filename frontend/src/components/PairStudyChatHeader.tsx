import { useState, type FormEvent } from "react";
import type { AvatarLook } from "../lib/avatar";
import { befriendBuddy, cancelFriendRequest } from "../lib/friends";
import { MAX_BUDDIES_PER_COURSE, MAX_REPORT, block, report, unmatch } from "../lib/studyBuddy";
import type { Flair } from "../lib/shop";
import Avatar from "./Avatar";
import { FlairName, Framed } from "./Flair";
import BuddyProfile from "./BuddyProfile";
import ConfirmDialog from "./ConfirmDialog";
import { IconChevronLeft, IconMore, IconPin } from "./Icons";
import Sheet from "./Sheet";

type Props = {
  matchId: number;
  name: string;
  // Their picture, if they've picked one (lib/avatar.ts)
  look: AvatarLook | undefined;
  // null for a friend (lib/friends.ts): "Remove friend" instead of Unmatch, with no course rules
  course: string | null;
  // Their looks from the shop (lib/shop.ts)
  flair?: Flair;
  // Pinned to the top of my chat list
  pinned: boolean;
  onPin: (pinned: boolean) => void;
  // "Add as friend" (a course chat only): sent = I asked, received = they asked me
  friendRequest?: "sent" | "received";
  // After asking, cancelling or becoming friends, so the list and this header catch up
  onFriendChange: () => Promise<void>;
  // We're already friends in another chat: open that one
  onOpenChat: (conversationId: number) => void;
  onNotice: (notice: string) => void;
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
  flair,
  pinned,
  onPin,
  friendRequest,
  onFriendChange,
  onOpenChat,
  onNotice,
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
  const [asking, setAsking] = useState<"unmatch" | "block" | "friend" | null>(null);
  // "Not now" on their friend request: hidden until the chat is opened again. They can still say yes from the menu.
  const [askHidden, setAskHidden] = useState(false);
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

  // Add as friend, or say yes to their request. Both have to ask; the second one moves the chat to Friends.
  async function addFriend() {
    setBusy(true);
    setError("");
    try {
      const result = await befriendBuddy(matchId);
      if (result.status === "already" && result.conversationId !== null) {
        onOpenChat(result.conversationId);
        onNotice(`You and ${name} are already friends, so here's your friend chat.`);
      } else if (result.status === "friends") {
        onNotice(`You and ${name} are friends now. This chat is under Friends and stays open after ${course} ends.`);
      } else {
        onNotice(`Asked ${name} to be friends. This chat moves to Friends once they say yes.`);
      }
      await onFriendChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelAsk() {
    setBusy(true);
    setError("");
    try {
      await cancelFriendRequest(matchId);
      await onFriendChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  // They asked first: saying yes needs no second "are you sure", the banner already explains it
  const startFriend = () => (friendRequest === "received" ? void addFriend() : setAsking("friend"));
  const friendLabel = friendRequest === "sent" ? "Cancel friend request" : "Add as friend";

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
          <button type="button" className="chat-profile looks-live" onClick={() => setProfileOpen(true)}>
            <Framed frame={flair?.frame}>
              <Avatar name={name} look={look} size="lg" />
            </Framed>
            <span className="row-text">
              <span className="row-title">
                <FlairName name={name} flair={flair} />
              </span>
              <span className="row-meta">{meta}</span>
            </span>
            <span className="sr-only">View profile</span>
          </button>
          <PinButton pinned={pinned} onPin={onPin} />
          <button type="button" className="icon-btn" aria-label="Chat options" disabled={busy} onClick={() => setMenuOpen(true)}>
            <IconMore size={22} />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1 border-b border-border px-4 py-3">
          <button type="button" className="chat-profile looks-live" onClick={() => setProfileOpen(true)}>
            <Framed frame={flair?.frame}>
              <Avatar name={name} look={look} size="lg" />
            </Framed>
            <span className="row-text">
              <span className="row-title">
                <FlairName name={name} flair={flair} />
              </span>
              <span className="row-meta">{meta}</span>
            </span>
            <span className="sr-only">View profile</span>
          </button>
          <PinButton pinned={pinned} onPin={onPin} />
          {!friend && (
            <button
              type="button"
              disabled={busy}
              onClick={friendRequest === "sent" ? () => void cancelAsk() : startFriend}
              className="btn btn-quiet btn-sm"
            >
              {friendLabel}
            </button>
          )}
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

      {asking === "friend" && (
        <ConfirmDialog
          title={`Add ${name} as a friend?`}
          confirmLabel="Ask"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            void addFriend();
          }}
        >
          Once {name} says yes, this chat moves to Friends and stays open after {course} ends. It frees one of your{" "}
          {MAX_BUDDIES_PER_COURSE} buddy spots in {course}, and you can't invite each other to {course} group chats
          anymore. Your messages stay.
        </ConfirmDialog>
      )}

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
          Your chats with {name} will end and you’ll leave every group chat you share. You won't be paired with them
          again unless you unblock them from Manage account.
        </ConfirmDialog>
      )}

      {profileOpen && (
        <BuddyProfile
          matchId={matchId}
          name={name}
          look={look}
          course={course}
          flair={flair}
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
            {!friend && (
              <li>
                <button
                  type="button"
                  className="sheet-item sheet-item-2"
                  onClick={() => {
                    setMenuOpen(false);
                    if (friendRequest === "sent") void cancelAsk();
                    else startFriend();
                  }}
                >
                  {friendLabel}
                  <small>
                    {friendRequest === "sent"
                      ? `Waiting for ${name} to say yes.`
                      : friendRequest === "received"
                        ? `${name} asked. Say yes to move this chat to Friends.`
                        : "Keep chatting after the course. The chat moves to Friends once they say yes."}
                  </small>
                </button>
              </li>
            )}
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

      {!friend && friendRequest === "received" && !askHidden && (
        <div className="friend-ask" role="status">
          <p>
            {name} wants to add you as a friend. This chat would move to Friends and stay open after {course} ends.
          </p>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void addFriend()}>
            Add friend
          </button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setAskHidden(true)}>
            Not now
          </button>
        </div>
      )}

      {reporting && (
        <form onSubmit={sendReport} className="flex flex-col gap-2 border-b border-border bg-danger-subtle px-4 py-3">
          <label className="field">
            <span className="field-label">
              What happened? The Cohort team receives your reason and a copy of this chat. Reporting blocks {name}
              and removes you from every group chat you share.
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

// Pin or unpin a chat (pair or group) to the top of the Study buddy list. Filled in while pinned.
export function PinButton({ pinned, onPin }: { pinned: boolean; onPin: (pinned: boolean) => void }) {
  const label = pinned ? "Unpin chat" : "Pin chat";
  return (
    <button
      type="button"
      className={`icon-btn pin-btn${pinned ? " is-pinned" : ""}`}
      aria-pressed={pinned}
      aria-label={label}
      title={pinned ? "Unpin from the top of your chats" : "Pin to the top of your chats"}
      onClick={() => onPin(!pinned)}
    >
      <IconPin size={18} />
    </button>
  );
}

export default PairStudyChatHeader;
