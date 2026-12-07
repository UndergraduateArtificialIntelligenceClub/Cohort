import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  MAX_GROUP_MEMBERS,
  MAX_GROUP_TITLE,
  createStudyGroup,
  loadEligibleGroupBuddies,
  type StudyGroupBuddy,
} from "../lib/studyBuddy";
import Avatar from "./Avatar";

const MIN_INVITEES = 2;
const MAX_INVITEES = MAX_GROUP_MEMBERS - 1;

type Props = {
  course: string;
  onClose: () => void;
  onCreated: (conversationId: number) => void;
};

type Eligibility = { buddies: StudyGroupBuddy[]; error?: never } | { buddies?: never; error: string };

// "Start a study group" from a course on the Study buddy page. It opens where the chat goes (Omer's mockup,
// #137), with the course already chosen, so a group is always started from the course it belongs to.
export function StudyGroupCreate({ course, onClose, onCreated }: Props) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [fetchAttempt, setFetchAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const requestId = useRef<string | null>(null);
  const rulesId = useId();

  const buddies = eligibility?.buddies;
  const canChoose = Boolean(buddies && buddies.length >= MIN_INVITEES);

  useEffect(() => {
    let active = true;
    loadEligibleGroupBuddies(course).then(
      (buddies) => {
        if (active) setEligibility({ buddies });
      },
      (err) => {
        if (active) setEligibility({ error: err instanceof Error ? err.message : "Couldn't load your buddies." });
      }
    );
    return () => {
      active = false;
    };
  }, [course, fetchAttempt]);

  function selectBuddy(id: string, checked: boolean) {
    setSelected((current) =>
      checked ? (current.length < MAX_INVITEES ? [...current, id] : current) : current.filter((buddy) => buddy !== id)
    );
    setError("");
    requestId.current = null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !canChoose || selected.length < MIN_INVITEES) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      // The same ID on a retry, so a slow connection can't make the group twice
      requestId.current ??= crypto.randomUUID();
      const conversationId = await createStudyGroup(course, name.trim() || null, selected, requestId.current);
      onCreated(conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the group chat.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-busy={busy} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <div className="border-b border-border pb-3">
          <h2 className="page-title text-2xl">Create a group chat</h2>
          <p className="muted mt-1">{course}</p>
        </div>
        <label className="field">
          <span className="field-label">Group name (optional)</span>
          <input className="input" value={name} maxLength={MAX_GROUP_TITLE} disabled={busy} autoFocus onChange={(event) => {
            setName(event.target.value);
            setError("");
            requestId.current = null;
          }} />
        </label>
        <fieldset aria-describedby={rulesId} disabled={busy}>
          <legend className="section-title">Invite your study buddies</legend>
          {!eligibility ? (
            <p role="status" className="muted mt-2 text-sm">Loading your buddies.</p>
          ) : eligibility.error ? (
            <div className="mt-2">
              <p role="alert" className="error-text">{eligibility.error}</p>
              <button type="button" className="btn mt-2" onClick={() => {
                setEligibility(null);
                setFetchAttempt((attempt) => attempt + 1);
              }}>Try again</button>
            </div>
          ) : !canChoose ? (
            <p className="muted mt-2 text-sm">You need at least {MIN_INVITEES} buddies in {course} to create a group chat.</p>
          ) : null}
          {buddies && buddies.length > 0 && (
            <ul className="mt-2 space-y-1">
              {buddies.map((buddy) => {
                const checked = selected.includes(buddy.user_id);
                return (
                  <li key={buddy.user_id}>
                    <label className="flex min-h-11 items-center gap-3 rounded-lg border border-border px-3 py-2 has-checked:bg-accent-subtle">
                      <input
                        type="checkbox"
                        className="size-5 shrink-0 accent-accent"
                        checked={checked}
                        disabled={!canChoose || (!checked && selected.length >= MAX_INVITEES)}
                        onChange={(event) => selectBuddy(buddy.user_id, event.target.checked)}
                      />
                      <Avatar name={buddy.first_name} />
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{buddy.first_name}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <p id={rulesId} className="muted mt-2 text-sm">
            Choose {MIN_INVITEES} to {MAX_INVITEES} buddies from this course. Each person decides whether to join, and
            an invitation holds their place for 7 days.
          </p>
        </fieldset>
        {canChoose && (
          <p role="status" className="font-medium">
            {selected.length + 1} of {MAX_GROUP_MEMBERS} places reserved, including you
          </p>
        )}
        {error && <p role="alert" className="error-text">{error}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-border p-4 pb-[calc(var(--space-4)+env(safe-area-inset-bottom))]">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !canChoose || selected.length < MIN_INVITEES}>
          {busy ? "Creating the group chat." : "Create and send invites"}
        </button>
      </div>
    </form>
  );
}
