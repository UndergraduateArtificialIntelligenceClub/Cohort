import { useEffect, useState, type ReactNode } from "react";
import {
  MAX_GROUP_MEMBERS,
  MAX_GROUP_TITLE,
  inviteGroupMember,
  leaveStudyGroup,
  loadEligibleGroupBuddies,
  renameStudyGroup,
  revokeGroupInvite,
  type StudyGroupBuddy,
  type StudyGroupDetails as GroupDetails,
  type StudyGroupInviteStatus,
  type StudyGroupMember,
} from "../lib/studyBuddy";
import ConfirmDialog from "./ConfirmDialog";
import { StudyGroupInviteExpiry } from "./StudyGroupInvites";
import { Avatar, Button, Field, FieldError, FieldLabel, Input, Sheet } from "./ui";

// A study group's details, from its chat's header (components/StudyChatThread.tsx): who's in it and, for the owner,
// renaming it, inviting more buddies and withdrawing invitations. Anyone can leave.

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
        <p role="status" className="muted">
          Loading group details…
        </p>
        <div className="modal-actions">
          <span className="flex-1" />
          <Button onClick={onClose} autoFocus>
            Close
          </Button>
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
        {error && <ErrorLine className="mt-2">{error}</ErrorLine>}
      </ConfirmDialog>
    );
  }

  const full = details.available_seats <= 0;
  const seatsTaken = MAX_GROUP_MEMBERS - details.available_seats;
  const pendingCount = seatsTaken - details.members.length;
  const inviting = details.can_manage && mode === "invite" && !full;
  const renaming = details.can_manage && mode === "rename";

  return (
    <Sheet
      title="Group details"
      showTitle={false}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="group-details">
        <div className="[overflow-wrap:anywhere]">
          <p className="modal-title">{details.label}</p>
          <p className="muted text-sm">{details.course}</p>
          <p className="muted mt-2 text-sm">
            {seatsTaken} of {MAX_GROUP_MEMBERS} seats taken · {pendingCount} reserved by invitations
          </p>
          {!details.opened_at && <p className="muted mt-1 text-sm">The chat opens when the first buddy accepts.</p>}
        </div>

        {details.can_manage && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy || renaming}
                onClick={() => {
                  setName(details.title ?? "");
                  changeMode("rename");
                }}
              >
                Rename group
              </Button>
              <Button disabled={busy || full || inviting} onClick={() => changeMode("invite")}>
                Invite a buddy
              </Button>
            </div>
            {full && (
              <p className="muted text-sm">
                This group is full. Members and pending invitations count toward the {MAX_GROUP_MEMBERS} seats.
              </p>
            )}
            {renaming && (
              <form
                className="group-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (name.trim() === (details.title ?? "")) return;
                  void manage(async () => {
                    await renameStudyGroup(conversationId, name.trim() || null);
                    return "Group name updated.";
                  });
                }}
              >
                <Field label="Group name (optional)">
                  <Input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={MAX_GROUP_TITLE}
                    disabled={busy}
                    autoFocus
                  />
                </Field>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="quiet" disabled={busy} onClick={() => changeMode(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" disabled={busy || name.trim() === (details.title ?? "")}>
                    Save name
                  </Button>
                </div>
              </form>
            )}
            {inviting && (
              <InviteMemberForm
                details={details}
                busy={busy}
                onCancel={() => changeMode(null)}
                onInvite={(userId) =>
                  void manage(async () => {
                    await inviteGroupMember(conversationId, userId);
                    return "Invitation sent.";
                  })
                }
              />
            )}
          </>
        )}

        {error && <ErrorLine>{error}</ErrorLine>}
        {notice && (
          <p role="status" className="muted text-sm">
            {notice}
          </p>
        )}
        <section>
          <FieldLabel as="h3" className="mb-1">
            Members · {details.members.length}
          </FieldLabel>
          <ul className="group-people">
            {details.members.map((member) => {
              const content = (
                <>
                  <Avatar name={member.first_name} seed={member.user_id} size="lg" />
                  <span className="row-title flex-1">
                    {member.first_name}
                    {member.user_id === me && " (you)"}
                  </span>
                  {member.user_id === details.owner_id && <span className="row-meta">Owner</span>}
                </>
              );
              return (
                <li key={member.user_id}>
                  {onMemberClick && member.user_id !== me ? (
                    <button type="button" className="chat-row" disabled={busy} onClick={() => onMemberClick(member)}>
                      {content}
                      <span className="sr-only">View profile</span>
                    </button>
                  ) : (
                    <div className="chat-row">{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {details.can_manage && (
          <section>
            <FieldLabel as="h3" className="mb-1">
              Invitations
            </FieldLabel>
            {details.invites.length === 0 ? (
              <p className="muted text-sm">No invitations yet.</p>
            ) : (
              <ul className="group-people">
                {[...details.invites]
                  .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"))
                  .map((invite) => (
                    <li key={invite.invite_id} className="chat-row">
                      <Avatar name={invite.first_name} size="lg" />
                      <span className="row-text">
                        <span className="row-title">{invite.first_name}</span>
                        <span className="row-meta">
                          {inviteStatusLabel[invite.status]}
                          {invite.status === "pending" && (
                            <>
                              {" "}
                              · Expires <StudyGroupInviteExpiry expiresAt={invite.expires_at} />
                            </>
                          )}
                        </span>
                      </span>
                      {invite.status === "pending" && (
                        <Button
                          variant="quiet-danger"
                          size="sm"
                          aria-label={`Revoke invitation for ${invite.first_name}`}
                          disabled={busy}
                          onClick={() =>
                            void manage(async () => {
                              const status = await revokeGroupInvite(invite.invite_id);
                              return status === "revoked"
                                ? "Invitation revoked."
                                : `This invitation's status is ${inviteStatusLabel[status].toLowerCase()}.`;
                            })
                          }
                        >
                          Revoke
                        </Button>
                      )}
                    </li>
                  ))}
              </ul>
            )}
          </section>
        )}
      </div>
      <div className="modal-actions">
        <Button variant="quiet-danger" disabled={busy} onClick={() => changeMode("leave")}>
          Leave group
        </Button>
        <span className="flex-1" />
        <Button disabled={busy} onClick={onClose} autoFocus>
          Close
        </Button>
      </div>
    </Sheet>
  );
}

// An error read out as soon as it shows
function ErrorLine({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div role="alert" className={className}>
      <FieldError>{children}</FieldError>
    </div>
  );
}

// The owner's Invite a buddy: the buddies from this course who aren't in the group or invited yet, each one tap away
function InviteMemberForm({
  details,
  busy,
  onCancel,
  onInvite,
}: {
  details: GroupDetails;
  busy: boolean;
  onCancel: () => void;
  onInvite: (userId: string) => void;
}) {
  const [buddies, setBuddies] = useState<StudyGroupBuddy[] | null>(null);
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

  return (
    <div className="group-form">
      {error ? (
        <>
          <ErrorLine>{error}</ErrorLine>
          <Button
            disabled={busy}
            onClick={() => {
              setError("");
              setAttempt((current) => current + 1);
            }}
          >
            Try again
          </Button>
        </>
      ) : !buddies ? (
        <p role="status" className="muted text-sm">
          Loading eligible buddies…
        </p>
      ) : buddies.length === 0 ? (
        <p className="muted text-sm">There are no eligible buddies left to invite in {details.course}.</p>
      ) : (
        <ul className="group-people" aria-label="Study buddies you can invite">
          {buddies.map((buddy) => (
            <li key={buddy.user_id} className="chat-row">
              <Avatar name={buddy.first_name} seed={buddy.user_id} size="lg" />
              <span className="row-title flex-1">{buddy.first_name}</span>
              <Button size="sm" disabled={busy} onClick={() => onInvite(buddy.user_id)}>
                Invite
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button variant="quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
