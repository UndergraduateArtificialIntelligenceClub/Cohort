import { useEffect, useState } from "react";
import {
  respondToGroupInvite,
  type StudyGroupInvite,
  type StudyGroupInviteStatus,
} from "../lib/studyBuddy";
import { IconCalendar, IconChevronLeft, IconUserCircle, IconUsers } from "./Icons";
import { Button, EmptyState, FieldError, IconButton } from "./ui";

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
      <div className="chat-pane">
        {showBack && (
          <div className="chat-head">
            <IconButton label="Back to your courses" onClick={onBack}>
              <IconChevronLeft size={22} />
            </IconButton>
          </div>
        )}
        <div className="chat-blank">
          <EmptyState
            tone="quiet"
            icon={<IconCalendar size={24} />}
            titleAs="p"
            title={endedText[gone].title}
            text={endedText[gone].text(invite.inviter_name)}
            actions={<Button onClick={onBack}>Back to Study buddy</Button>}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="chat-pane">
      {showBack && (
        <div className="chat-head">
          <IconButton label="Back to your courses" onClick={onBack}>
            <IconChevronLeft size={22} />
          </IconButton>
        </div>
      )}
      <div className="group-invite">
        <span className="chat-row-icon is-group is-big">
          <IconUsers size={24} />
        </span>
        <p className="muted text-sm">Group invitation</p>
        <h2 className="modal-title [overflow-wrap:anywhere]">{invite.label}</h2>
        <p className="muted">{invite.course}</p>
        <ul className="group-invite-facts">
          <li>
            <IconUserCircle size={16} /> Invited by {invite.inviter_name}
          </li>
          <li>
            <IconCalendar size={16} />
            <span>
              Expires <StudyGroupInviteExpiry expiresAt={invite.expires_at} />
            </span>
          </li>
        </ul>
        <div className="group-invite-actions">
          <Button size="lg" loading={busy === false} disabled={busy !== null} onClick={() => void respond(false)}>
            Decline
          </Button>
          <Button
            variant="primary"
            size="lg"
            loading={busy === true}
            disabled={busy !== null}
            onClick={() => void respond(true)}
          >
            Accept invitation
          </Button>
        </div>
        {error && (
          <div role="alert">
            <FieldError>{error}</FieldError>
          </div>
        )}
        <p className="muted text-sm">Join to see messages sent after you accept.</p>
      </div>
    </div>
  );
}
