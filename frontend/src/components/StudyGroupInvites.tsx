import { useEffect, useState } from "react";
import {
  respondToGroupInvite,
  type StudyGroupInvite,
  type StudyGroupInviteStatus,
} from "../lib/studyBuddy";
import { IconCalendar, IconChevronLeft, IconUserCircle, IconUsers } from "./Icons";

const expiryFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function StudyGroupInviteExpiry({ expiresAt }: { expiresAt: string }) {
  return <time dateTime={expiresAt}>{expiryFormat.format(new Date(expiresAt))}</time>;
}

type Ended = Exclude<StudyGroupInviteStatus, "pending" | "accepted">;

const endedText: Record<Ended, { title: string; text: (inviter: string) => string }> = {
  declined: { title: "Invitation declined", text: () => "You won't be added to this group." },
  revoked: { title: "Invitation withdrawn", text: (inviter) => `${inviter} withdrew this invitation.` },
  expired: { title: "Invitation expired", text: (inviter) => `This invitation has expired. Ask ${inviter} for a new one.` },
  ineligible: { title: "Invitation no longer available", text: () => "This group can't add you anymore." },
};

type Props = {
  invite: StudyGroupInvite;
  // Still in my_study_group_invites(). It drops out when it expires or the owner withdraws it.
  open: boolean;
  // On phones the card covers the screen, so it needs its own way back
  showBack?: boolean;
  onBack: () => void;
  onChanged: () => void | Promise<void>;
  onAccepted: (conversationId: number) => void;
};

// One group invitation, opened from its course on the Study buddy page. Accepting opens the group's chat.
export function StudyGroupInvitePane({ invite, open, showBack, onBack, onChanged, onAccepted }: Props) {
  const [busy, setBusy] = useState<boolean | null>(null);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [error, setError] = useState("");
  // Moves on once, when the invitation expires, so an open card can tell "expired" from "withdrawn"
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, Date.parse(invite.expires_at) - Date.now()) + 500);
    return () => window.clearTimeout(timer);
  }, [invite.expires_at]);
  // It left the list without being answered here: it expired, or the owner withdrew it or left. (Accepted on
  // another device never shows here: the Study buddy page opens the group as soon as it's in my chats.)
  const gone: Ended | null = ended ?? (open ? null : Date.parse(invite.expires_at) <= now ? "expired" : "ineligible");

  async function respond(accept: boolean) {
    if (busy !== null) return;
    setBusy(accept);
    setError("");
    try {
      const status = await respondToGroupInvite(invite.invite_id, accept);
      if (status === "accepted") onAccepted(invite.conversation_id);
      else setEnded(status);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't answer this invitation.");
    } finally {
      setBusy(null);
      void onChanged();
    }
  }

  if (gone) {
    return (
      <div className="m-auto flex max-w-sm flex-col items-center p-6 text-center">
        <span className="icon-tile"><IconCalendar /></span>
        <h2 className="page-title text-2xl">{endedText[gone].title}</h2>
        <p className="muted mt-2">{endedText[gone].text(invite.inviter_name)}</p>
        <button type="button" className="btn mt-4" onClick={onBack}>Back to Study buddy</button>
      </div>
    );
  }

  return (
    <div className="m-auto w-full max-w-md p-5">
      {showBack && (
        <button type="button" className="btn btn-quiet btn-sm mb-3" onClick={onBack}>
          <IconChevronLeft size={16} /> Back
        </button>
      )}
      <div className="rounded-lg border border-border p-5">
        <p className="flex items-center gap-2 font-semibold"><IconUsers size={20} /> Group invitation</p>
        <h2 className="page-title mt-3 text-2xl [overflow-wrap:anywhere]">{invite.label}</h2>
        <p className="muted mt-1">{invite.course}</p>
        <p className="mt-3 flex items-center gap-2"><IconUserCircle size={18} /> Invited by {invite.inviter_name}</p>
        <p className="mt-1 flex items-center gap-2">
          <IconCalendar size={18} /> <span>Expires <StudyGroupInviteExpiry expiresAt={invite.expires_at} /></span>
        </p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-lg" disabled={busy !== null} onClick={() => void respond(false)}>
            {busy === false && <span className="spinner" aria-hidden="true" />}
            Decline
          </button>
          <button type="button" className="btn btn-primary btn-lg" disabled={busy !== null} onClick={() => void respond(true)}>
            {busy === true && <span className="spinner" aria-hidden="true" />}
            Accept invitation
          </button>
        </div>
        {error && <p role="alert" className="error-text mt-3">{error}</p>}
        <p className="muted mt-3 text-center text-sm">Join to see messages sent after you accept.</p>
      </div>
    </div>
  );
}
