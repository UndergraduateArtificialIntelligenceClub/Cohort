import { useEffect, useState, type FormEvent } from "react";
import {
  MAX_GROUP_MEMBERS,
  MAX_GROUP_TITLE,
  inviteGroupMember,
  leaveStudyGroup,
  loadEligibleGroupBuddies,
  removeGroupMember,
  renameStudyGroup,
  revokeGroupInvite,
  type StudyGroupBuddy,
  type StudyGroupDetails as GroupDetails,
  type StudyGroupInviteStatus,
  type StudyGroupMember,
} from "../lib/studyBuddy";
import Avatar from "./Avatar";
import ConfirmDialog from "./ConfirmDialog";
import Sheet from "./Sheet";
import { StudyGroupInviteExpiry } from "./StudyGroupInvites";

const inviteStatusLabel: Record<StudyGroupInviteStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Revoked",
  expired: "Expired",
  ineligible: "No longer eligible",
};

type Props = {
  conversationId: number;
  details: GroupDetails | null;
  me: string;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
  onLeft: () => void;
  onMemberClick?: (member: StudyGroupMember) => void;
};

export function StudyGroupDetails({ conversationId, details, me, onClose, onChanged, onLeft, onMemberClick }: Props) {
  const [mode, setMode] = useState<"rename" | "invite" | "leave" | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // The member the owner pressed Remove on, waiting for "Remove them?"
  const [removing, setRemoving] = useState<StudyGroupMember | null>(null);

  const nextExpiry = Math.min(...(details?.invites ?? [])
    .filter((invite) => invite.status === "pending")
    .map((invite) => Date.parse(invite.expires_at)));

  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const delay = nextExpiry - Date.now();
    const timer = window.setTimeout(() => void onChanged(), delay > 0 ? delay : 60_000);
    return () => window.clearTimeout(timer);
  }, [details, nextExpiry, onChanged]);

  function changeMode(next: typeof mode) {
    setMode(next);
    setError("");
    setNotice("");
  }

  async function manage(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      setMode(null);
      setNotice(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update the group.");
    } finally {
      try {
        await onChanged();
      } finally {
        setBusy(false);
      }
    }
  }

  async function leave() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await leaveStudyGroup(conversationId);
      onLeft();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't leave the group.");
    } finally {
      setBusy(false);
    }
  }

  if (!details) {
    return (
      <Sheet title="Group details" onClose={onClose}>
        <p role="status" className="muted">Loading group details…</p>
        <div className="modal-actions justify-end">
          <button type="button" className="btn" onClick={onClose} autoFocus>Close</button>
        </div>
      </Sheet>
    );
  }

  if (mode === "leave") {
    return (
      <ConfirmDialog
        title="Leave this group?"
        confirmLabel="Leave group"
        danger
        busy={busy}
        onConfirm={() => void leave()}
        onCancel={() => changeMode(null)}
      >
        <p>
          {details.members.length === 1
            ? "You're the last member. Leaving will delete the group and its chat."
            : "You'll lose access to this group's chat."}
        </p>
        {details.can_manage && details.members.length > 1 && (
          <p className="mt-2">
            The earliest-joined remaining member will become the owner. Your pending invitations will be canceled.
          </p>
        )}
        {error && <p role="alert" className="error-text mt-2">{error}</p>}
      </ConfirmDialog>
    );
  }

  // Owners can take someone out of the group, after a confirm: they lose the chat at once, earlier messages included
  if (removing) {
    return (
      <ConfirmDialog
        title={`Remove ${removing.first_name} from the group?`}
        confirmLabel="Remove"
        danger
        busy={busy}
        onConfirm={() =>
          void manage(async () => {
            const removed = await removeGroupMember(conversationId, removing.user_id);
            return removed ? `${removing.first_name} was removed.` : `${removing.first_name} had already left.`;
          }).finally(() => setRemoving(null))
        }
        onCancel={() => setRemoving(null)}
      >
        <p>They'll lose this group's chat straight away, earlier messages included. You can invite them back later.</p>
      </ConfirmDialog>
    );
  }

  const full = details.available_seats <= 0;
  const seatsTaken = MAX_GROUP_MEMBERS - details.available_seats;
  const pendingCount = seatsTaken - details.members.length;
  const inviting = details.can_manage && mode === "invite" && !full;
  const renaming = details.can_manage && mode === "rename";
  const openInvites = details.invites.filter((invite) => invite.status !== "accepted");

  return (
    <Sheet title="Group details" onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-4 sm:max-h-[65dvh] sm:overflow-y-auto sm:overscroll-contain">
        <div className="[overflow-wrap:anywhere]">
          <p className="modal-title">{details.label}</p>
          <p className="muted text-sm">{details.course}</p>
          <p className="muted mt-2 text-sm">
            {seatsTaken} of {MAX_GROUP_MEMBERS} seats taken · {pendingCount} reserved by invitations
          </p>
          {!details.opened_at && (
            <p className="muted mt-1 text-sm">The chat opens when the first buddy accepts.</p>
          )}
        </div>

        {details.can_manage && (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-lg" disabled={busy || renaming} onClick={() => {
                setName(details.title ?? "");
                changeMode("rename");
              }}>Rename group</button>
              <button type="button" className="btn btn-lg" disabled={busy || full || inviting}
                onClick={() => changeMode("invite")}>Invite a buddy</button>
            </div>
            {full && (
              <p className="muted text-sm">
                This group is full. Members and pending invitations count toward the {MAX_GROUP_MEMBERS} seats.
              </p>
            )}
            {renaming && (
              <form className="space-y-2 rounded-lg border border-border p-3" onSubmit={(event) => {
                event.preventDefault();
                if (name.trim() === (details.title ?? "")) return;
                void manage(async () => {
                  await renameStudyGroup(conversationId, name.trim() || null);
                  return "Group name updated.";
                });
              }}>
                <label className="field">
                  <span className="field-label">Group name (optional)</span>
                  <input className="input" value={name} onChange={(event) => setName(event.target.value)}
                    maxLength={MAX_GROUP_TITLE} disabled={busy} autoFocus />
                </label>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className="btn btn-quiet btn-lg" disabled={busy} onClick={() => changeMode(null)}>
                    Cancel rename
                  </button>
                  <button type="submit" className="btn btn-primary btn-lg" disabled={busy || name.trim() === (details.title ?? "")}>
                    Save name
                  </button>
                </div>
              </form>
            )}
            {inviting && (
              <InviteMemberForm
                details={details}
                busy={busy}
                onCancel={() => changeMode(null)}
                onInvite={(userId) => void manage(async () => {
                  await inviteGroupMember(conversationId, userId);
                  return "Invitation sent.";
                })}
              />
            )}
          </>
        )}

        {error && <p role="alert" className="error-text">{error}</p>}
        {notice && <p role="status" className="muted text-sm">{notice}</p>}
        <section className="border-t border-border pt-3">
          <h3 className="section-title">Members · {details.members.length}</h3>
          <ul className="divide-y divide-border">
            {details.members.map((member) => {
              const content = (
                <>
                  <Avatar name={member.first_name} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {member.first_name}{member.user_id === me && " (you)"}
                  </span>
                  {member.user_id === details.owner_id && <span className="muted shrink-0 text-sm">Owner</span>}
                </>
              );
              return (
                <li key={member.user_id} className="flex items-center gap-1">
                  {onMemberClick && member.user_id !== me ? (
                    <button
                      type="button"
                      className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg p-2 text-left hover:bg-subtle"
                      disabled={busy}
                      onClick={() => onMemberClick(member)}
                    >
                      {content}
                      <span className="sr-only">View profile</span>
                    </button>
                  ) : <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2 p-2">{content}</div>}
                  {details.can_manage && member.user_id !== me && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-lg btn-danger-text shrink-0"
                      aria-label={`Remove ${member.first_name} from the group`}
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setNotice("");
                        setRemoving(member);
                      }}
                    >
                      Remove
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {details.can_manage && (
          <section className="border-t border-border pt-3">
            <h3 className="section-title">Invitations</h3>
            {/* Accepted ones are left out: whoever is still in the group is under Members, and "Accepted" next to
                someone who has since left or been removed read as if they were still a member */}
            {openInvites.length === 0 ? (
              <p className="muted mt-1 text-sm">No open invitations.</p>
            ) : (
              <ul className="divide-y divide-border">
                {[...openInvites]
                  .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"))
                  .map((invite) => (
                    <li key={invite.invite_id} className="flex flex-wrap items-center gap-2 p-2">
                      <Avatar name={invite.first_name} />
                      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <p>{invite.first_name}</p>
                        <p className="muted text-sm">
                          {inviteStatusLabel[invite.status]}
                          {invite.status === "pending" && <> · Expires <StudyGroupInviteExpiry expiresAt={invite.expires_at} /></>}
                        </p>
                      </div>
                      {invite.status === "pending" && (
                        <button
                          type="button"
                          className="btn btn-quiet btn-lg btn-danger-text"
                          aria-label={`Revoke invitation for ${invite.first_name}`}
                          disabled={busy}
                          onClick={() => void manage(async () => {
                            const status = await revokeGroupInvite(invite.invite_id);
                            return status === "revoked"
                              ? "Invitation revoked."
                              : `This invitation's status is ${inviteStatusLabel[status].toLowerCase()}.`;
                          })}
                        >
                          Revoke
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            )}
          </section>
        )}
      </div>
      <div className="modal-actions justify-between">
        <button type="button" className="btn btn-quiet btn-danger-text" disabled={busy} onClick={() => changeMode("leave")}>
          Leave group
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onClose} autoFocus>Close</button>
      </div>
    </Sheet>
  );
}

function InviteMemberForm({ details, busy, onCancel, onInvite }: {
  details: GroupDetails;
  busy: boolean;
  onCancel: () => void;
  onInvite: (userId: string) => void;
}) {
  const [buddies, setBuddies] = useState<StudyGroupBuddy[] | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    loadEligibleGroupBuddies(details.course, details.conversation_id).then(
      (result) => {
        if (active) {
          setBuddies(result);
          setError("");
        }
      },
      (err) => {
        if (active) {
          setBuddies(null);
          setError(err instanceof Error ? err.message : "Couldn't load eligible buddies.");
        }
      }
    );
    return () => {
      active = false;
    };
  }, [details, attempt]);

  const invitee = buddies?.find((buddy) => buddy.user_id === selected);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invitee && !busy) onInvite(invitee.user_id);
  }

  return (
    <form className="space-y-2 rounded-lg border border-border p-3" onSubmit={submit}>
      {error ? (
        <>
          <p role="alert" className="error-text">{error}</p>
          <button type="button" className="btn btn-lg" disabled={busy} onClick={() => {
            setError("");
            setAttempt((current) => current + 1);
          }}>Try again</button>
        </>
      ) : !buddies ? (
        <p role="status" className="muted text-sm">Loading eligible buddies…</p>
      ) : buddies.length === 0 ? (
        <p className="muted text-sm">There are no eligible buddies left to invite in {details.course}.</p>
      ) : (
        <label className="field">
          <span className="field-label">Study buddy</span>
          <select className="input" value={invitee?.user_id ?? ""} onChange={(event) => setSelected(event.target.value)}
            disabled={busy} autoFocus>
            <option value="">Choose a buddy</option>
            {buddies.map((buddy) => <option key={buddy.user_id} value={buddy.user_id}>{buddy.first_name}</option>)}
          </select>
        </label>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-quiet btn-lg" disabled={busy} onClick={onCancel}>Cancel invite</button>
        <button type="submit" className="btn btn-primary btn-lg" disabled={busy || !invitee}>Send invitation</button>
      </div>
    </form>
  );
}
