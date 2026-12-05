import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  MAX_GROUP_MEMBERS,
  MAX_GROUP_TITLE,
  createStudyGroup,
  loadEligibleGroupBuddies,
  type StudyGroupBuddy,
} from "../lib/studyBuddy";
import Avatar from "./Avatar";
import Sheet from "./Sheet";

const MIN_INVITEES = 2;
const MAX_INVITEES = MAX_GROUP_MEMBERS - 1;

type Props = {
  courses: string[];
  initialCourse?: string;
  onClose: () => void;
  onCreated: (conversationId: number) => void;
};

type Eligibility =
  | { course: string; buddies: StudyGroupBuddy[]; error?: never }
  | { course: string; buddies?: never; error: string };

export function StudyGroupCreate({ courses, initialCourse, onClose, onCreated }: Props) {
  const [selectedCourse, setSelectedCourse] = useState(() =>
    initialCourse && courses.includes(initialCourse) ? initialCourse : (courses[0] ?? "")
  );
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [fetchAttempt, setFetchAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const requestId = useRef<string | null>(null);
  const rulesId = useId();

  const course = courses.includes(selectedCourse) ? selectedCourse : "";
  const result = eligibility?.course === course ? eligibility : null;
  const buddies = result?.buddies;
  const canChoose = Boolean(buddies && buddies.length >= MIN_INVITEES);

  useEffect(() => {
    if (!course) return;
    let active = true;
    loadEligibleGroupBuddies(course).then(
      (buddies) => {
        if (active) setEligibility({ course, buddies });
      },
      (err) => {
        if (active) setEligibility({
          course,
          error: err instanceof Error ? err.message : "Couldn't load eligible buddies.",
        });
      }
    );
    return () => {
      active = false;
    };
  }, [course, fetchAttempt]);

  function changeCourse(next: string) {
    setSelectedCourse(next);
    setEligibility(null);
    setSelected([]);
    setError("");
    requestId.current = null;
  }

  function selectBuddy(id: string, checked: boolean) {
    setSelected((current) =>
      checked ? (current.length < MAX_INVITEES ? [...current, id] : current) : current.filter((buddy) => buddy !== id)
    );
    setError("");
    requestId.current = null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !course || !canChoose || selected.length < MIN_INVITEES) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      requestId.current ??= crypto.randomUUID();
      const conversationId = await createStudyGroup(course, name.trim() || null, selected, requestId.current);
      onCreated(conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the group.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Sheet title="Create a study group" onClose={() => { if (!submitting.current) onClose(); }}>
      <form onSubmit={submit} aria-busy={busy}>
        <div className="space-y-4">
          <label className="field">
            <span className="field-label">Course</span>
            <select className="input" value={course} disabled={busy || courses.length === 0}
              onChange={(event) => changeCourse(event.target.value)} autoFocus>
              {!course && <option value="">Choose a course</option>}
              {courses.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Group name (optional)</span>
            <input className="input" value={name} maxLength={MAX_GROUP_TITLE} disabled={busy} onChange={(event) => {
              setName(event.target.value);
              setError("");
              requestId.current = null;
            }} />
          </label>
          <fieldset aria-describedby={rulesId} disabled={busy}>
            <legend className="section-title">Invite study buddies</legend>
            <p id={rulesId} className="muted mt-1 text-sm">
              Choose {MIN_INVITEES} to {MAX_INVITEES} buddies from one course. Invitations reserve seats for seven days.
            </p>
            {courses.length === 0 ? (
              <p className="muted mt-2 text-sm">Find at least {MIN_INVITEES} buddies in the same course to start a group.</p>
            ) : course && !result ? (
              <p role="status" className="muted mt-2 text-sm">Loading eligible buddies…</p>
            ) : result?.error ? (
              <div className="mt-2">
                <p role="alert" className="error-text">{result.error}</p>
                <button type="button" className="btn btn-lg mt-2" onClick={() => {
                  setEligibility(null);
                  setFetchAttempt((attempt) => attempt + 1);
                }}>Try again</button>
              </div>
            ) : buddies && !canChoose ? (
              <p className="muted mt-2 text-sm">You need at least {MIN_INVITEES} eligible buddies in {course}.</p>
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
          </fieldset>
          {canChoose && (
            <p role="status" className="muted text-sm">
              {selected.length} selected · {selected.length + 1} of {MAX_GROUP_MEMBERS} seats including yours
            </p>
          )}
          {error && <p role="alert" className="error-text">{error}</p>}
        </div>
        <div className="modal-actions justify-end">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !canChoose || selected.length < MIN_INVITEES}>
            {busy ? "Creating group…" : "Create group"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
