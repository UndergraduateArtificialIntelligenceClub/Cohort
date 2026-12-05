import { useState } from "react";
import {
  respondToGroupInvite,
  type StudyGroupInvite,
  type StudyGroupInviteStatus,
} from "../lib/studyBuddy";
import Avatar from "./Avatar";

const expiryFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function StudyGroupInviteExpiry({ expiresAt }: { expiresAt: string }) {
  return <time dateTime={expiresAt}>{expiryFormat.format(new Date(expiresAt))}</time>;
}

const outcomeText: Record<Exclude<StudyGroupInviteStatus, "pending">, string> = {
  accepted: "This invitation was already accepted.",
  declined: "Invitation declined.",
  revoked: "The group owner withdrew this invitation.",
  expired: "This invitation has expired.",
  ineligible: "This invitation is no longer available.",
};

type Props = {
  invites: StudyGroupInvite[];
  onChanged: () => void | Promise<void>;
  onAccepted: (conversationId: number) => void;
};

export function StudyGroupInvites({ invites, onChanged, onAccepted }: Props) {
  const [busy, setBusy] = useState<{ id: number; accept: boolean } | null>(null);
  const [handled, setHandled] = useState<number[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const pending = invites.filter((invite) => !handled.includes(invite.invite_id));

  async function respond(invite: StudyGroupInvite, accept: boolean) {
    if (busy !== null) return;
    setBusy({ id: invite.invite_id, accept });
    setNotice("");
    setError("");
    try {
      const status = await respondToGroupInvite(invite.invite_id, accept);
      setHandled((current) => [...current, invite.invite_id]);
      if (status === "accepted" && accept) {
        onAccepted(invite.conversation_id);
      } else {
        setNotice(status === "declined" && accept ? "This invitation was already declined." : outcomeText[status]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't respond to this invitation.");
    } finally {
      setBusy(null);
      void onChanged();
    }
  }

  if (pending.length === 0 && !notice && !error) return null;

  return (
    <section aria-label="Study group invitations" className="mb-4 border-b border-border pb-4">
      <h3 className="section-title mb-2">Group invitations</h3>
      {pending.length > 0 && (
        <ul className="space-y-2">
          {pending.map((invite) => (
            <li key={invite.invite_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border p-3">
              <div className="flex min-w-0 flex-[1_1_10rem] items-start gap-2">
                <Avatar name={invite.inviter_name} />
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-medium">{invite.label}</p>
                  <p className="muted text-sm">{invite.course} · Invited by {invite.inviter_name}</p>
                  <p className="muted text-xs">Expires <StudyGroupInviteExpiry expiresAt={invite.expires_at} /></p>
                </div>
              </div>
              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  className="btn btn-quiet btn-lg"
                  aria-label={`Decline invitation to ${invite.label}`}
                  disabled={busy !== null}
                  onClick={() => void respond(invite, false)}
                >
                  {busy?.id === invite.invite_id && !busy.accept && <span className="spinner" aria-hidden="true" />}
                  Decline
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  aria-label={`Accept invitation to ${invite.label}`}
                  disabled={busy !== null}
                  onClick={() => void respond(invite, true)}
                >
                  {busy?.id === invite.invite_id && busy.accept && <span className="spinner" aria-hidden="true" />}
                  Accept
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {notice && <p role="status" className="muted mt-2 text-sm">{notice}</p>}
      {error && <p role="alert" className="error-text mt-2">{error}</p>}
    </section>
  );
}
