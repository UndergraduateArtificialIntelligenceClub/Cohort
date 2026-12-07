import { useState, type CSSProperties, type FormEvent } from "react";
import type { Deadline } from "../types";
import { cardOf, upNextIn, useMyDeadlines } from "../lib/chatCalendar";
import type { DeadlineCard } from "../lib/chatMessages";
import { courseLabel, itemName } from "../lib/courses";
import { daysUntil, inEdmonton, isSatExam, longDate, todayISO } from "../lib/planner";
import { MAX_PLACE, MAX_TOPIC, planSession } from "../lib/sessions";
import { IconCalendar, IconMapPin, IconSend } from "./Icons";
import Sheet from "./Sheet";

// Planning together inside a chat (Cohort 2): what's up next in the chat's course, sharing one of my deadlines,
// and planning a study session. Only my own deadlines are read (lib/chatCalendar.ts).

function whenLabel(d: Deadline, today: string): string {
  const days = daysUntil(d.date, today);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 7) return `In ${days} days`;
  return longDate(d.date);
}

// The strip under a chat's header: my next deadlines in this course, each with "Share" and "Plan a session for it"
export function ChatUpNext({
  course,
  onShare,
  onPlan,
}: {
  course: string | null;
  onShare: (card: DeadlineCard) => void;
  onPlan: (topic: string, before: string) => void;
}) {
  const deadlines = useMyDeadlines();
  const today = todayISO();
  const next = deadlines ? upNextIn(deadlines, course, today) : [];
  if (next.length === 0) return null;
  return (
    <div className="chat-upnext" aria-label={`Up next in ${course}`}>
      <span className="eyebrow upnext-label">Up next</span>
      {next.map((d) => (
        <span key={d.id} className={`upnext-chip${daysUntil(d.date, today) <= 1 ? " is-soon" : ""}`}>
          <span className="max-w-[160px] truncate font-medium">{d.title}</span>
          <span className="when">{whenLabel(d, today)}</span>
          <button type="button" aria-label={`Share ${d.title} in this chat`} title="Share in chat" onClick={() => onShare(cardOf(d))}>
            <IconSend size={12} />
          </button>
          <button
            type="button"
            aria-label={`Plan a study session for ${d.title}`}
            title="Plan a session for it"
            onClick={() => onPlan(isSatExam(d) ? `Studying for ${d.title}` : `Working on ${d.title}`, d.date)}
          >
            <IconCalendar size={12} />
          </button>
        </span>
      ))}
    </div>
  );
}

// Pick one of my upcoming deadlines to share as a card. This chat's course first.
export function ShareDeadline({
  course,
  onShare,
  onClose,
}: {
  course: string | null;
  onShare: (card: DeadlineCard) => void;
  onClose: () => void;
}) {
  const deadlines = useMyDeadlines();
  const today = todayISO();
  const upcoming = (deadlines ?? [])
    .filter((d) => !d.done && d.date >= today)
    .sort((a, b) => {
      const ah = course !== null && a.course === course ? 0 : 1;
      const bh = course !== null && b.course === course ? 0 : 1;
      return ah - bh || a.date.localeCompare(b.date);
    })
    .slice(0, 30);

  return (
    <Sheet title="Share a deadline" onClose={onClose}>
      {deadlines === null ? (
        <div className="skel" style={{ height: 160 }} />
      ) : upcoming.length === 0 ? (
        <p className="muted">Nothing coming up on your calendar to share.</p>
      ) : (
        <ul className="sheet-list max-h-[60dvh] overflow-y-auto">
          {upcoming.map((d) => (
            <li key={d.id}>
              <button type="button" className="sheet-item sheet-item-2" onClick={() => onShare(cardOf(d))}>
                <span>{itemName(d)}</span>
                <small>
                  {courseLabel(d)} · {whenLabel(d, today)}
                  {d.weight != null && ` · ${d.weight}%`}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted mt-3 text-xs">They see the course, title, day, time and weight, and can add it to their calendar.</p>
    </Sheet>
  );
}

// Quick picks for when: tonight, tomorrow afternoon, the weekend
function quickTimes(today: string): { label: string; day: string; time: string }[] {
  const d = new Date(`${today}T12:00:00Z`);
  const add = (n: number) => {
    const x = new Date(d);
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };
  const weekday = d.getUTCDay();
  const toSaturday = (6 - weekday + 7) % 7 || 7;
  // Tonight only while it's still before 7 in Edmonton
  const late = inEdmonton(new Date()).hour >= 19;
  return [
    ...(late ? [] : [{ label: "Tonight 7 PM", day: today, time: "19:00" }]),
    { label: "Tomorrow 2 PM", day: add(1), time: "14:00" },
    { label: "Tomorrow 7 PM", day: add(1), time: "19:00" },
    { label: "Saturday 1 PM", day: add(toSaturday), time: "13:00" },
  ];
}

export function PlanSession({
  conversationId,
  initialTopic = "",
  before,
  onPlanned,
  onClose,
}: {
  conversationId: number;
  initialTopic?: string;
  // The deadline's day, when planning for one: sessions after it are flagged
  before?: string;
  onPlanned: () => void;
  onClose: () => void;
}) {
  const today = todayISO();
  const [day, setDay] = useState(today);
  const [time, setTime] = useState("19:00");
  const [place, setPlace] = useState("");
  const [topic, setTopic] = useState(initialTopic);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await planSession(conversationId, day, time, place, topic);
      onPlanned();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title="Plan a study session" onClose={busy ? () => {} : onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {quickTimes(today).map((q) => (
            <button
              key={q.label}
              type="button"
              className="chip"
              aria-pressed={day === q.day && time === q.time}
              style={day === q.day && time === q.time ? ({ borderColor: "var(--ink)" } as CSSProperties) : undefined}
              onClick={() => {
                setDay(q.day);
                setTime(q.time);
              }}
            >
              {q.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="eyebrow">Day</span>
            <input type="date" className="input" value={day} min={today} required onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="eyebrow">Time</span>
            <input type="time" className="input" value={time} required onChange={(e) => setTime(e.target.value)} />
          </label>
        </div>
        {before && day > before && <p className="notice notice-warn text-sm">That's after it's due ({longDate(before)}).</p>}
        <label className="flex flex-col gap-1 text-sm">
          <span className="eyebrow">What for (optional)</span>
          <input className="input" value={topic} maxLength={MAX_TOPIC} placeholder="Midterm review, Lab 4…" onChange={(e) => setTopic(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="eyebrow">
            <IconMapPin size={12} /> Where (optional)
          </span>
          <input className="input" value={place} maxLength={MAX_PLACE} placeholder="Cameron Library, 3rd floor" onChange={(e) => setPlace(e.target.value)} />
        </label>
        <p className="muted text-xs">
          Pick somewhere public on campus. Everyone going gets a reminder an hour before, saying only the course and time.
        </p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy && <span className="spinner" />}
            Post to chat
          </button>
        </div>
      </form>
    </Sheet>
  );
}
