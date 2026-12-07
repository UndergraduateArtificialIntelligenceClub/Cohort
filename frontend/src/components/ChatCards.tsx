import { useState, type CSSProperties } from "react";
import type { DeadlineCard } from "../lib/chatMessages";
import { addFromCard, haveCard, useMyDeadlines } from "../lib/chatCalendar";
import { PALETTE } from "../lib/courseColors";
import { cancelSession, rsvp, sessionWhen, type Rsvp, type StudySession } from "../lib/sessions";
import { IconCalendar, IconCheck, IconListCheck, IconMapPin, IconPlus } from "./Icons";

// The cards a chat message can be (supabase/migrations/20261216120000_chat_cards.sql): a shared deadline, with
// "Add to my calendar", and a study session, with Going / Can't.

// A course's color in someone else's chat: from its name, so it's the same everywhere without reading anyone's
// saved colors
function courseTint(course: string | null): string {
  if (!course) return "var(--ink-3)";
  let h = 0;
  for (const ch of course) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length].hex;
}

function dayParts(date: string) {
  const d = new Date(`${date}T12:00:00Z`);
  return {
    day: d.getUTCDate(),
    month: d.toLocaleDateString("en-CA", { month: "short", timeZone: "UTC" }),
    weekday: d.toLocaleDateString("en-CA", { weekday: "long", timeZone: "UTC" }),
  };
}

function timeText(time: string | null) {
  if (!time) return null;
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function DeadlineCardView({ card, mine }: { card: DeadlineCard; mine: boolean }) {
  const deadlines = useMyDeadlines();
  const [state, setState] = useState<"idle" | "adding" | "added" | string>("idle");
  const have = deadlines ? haveCard(deadlines, card) : false;
  const { day, month, weekday } = dayParts(card.date);
  const time = timeText(card.time);

  return (
    <div className="card-deadline" style={{ "--c": courseTint(card.course) } as CSSProperties}>
      <div className="card-top">
        <span className="card-date" aria-hidden="true">
          <span>{month}</span>
          <b>{day}</b>
        </span>
        <span className="min-w-0">
          <span className="eyebrow">{card.course ?? "Personal"}</span>
          <span className="card-title block">{card.title}</span>
          <span className="card-meta">
            {weekday}
            {time && ` · ${time}`}
            {card.weight != null && ` · ${card.weight}%`}
          </span>
        </span>
      </div>
      {!mine &&
        (have || state === "added" ? (
          <span className="btn btn-sm pointer-events-none self-start text-accent">
            <IconCheck size={14} /> On your calendar
          </span>
        ) : (
          <button
            type="button"
            className="btn btn-sm btn-primary self-start"
            disabled={state === "adding" || deadlines === null}
            onClick={async () => {
              setState("adding");
              try {
                await addFromCard(card);
                setState("added");
              } catch (e) {
                setState((e as Error).message);
              }
            }}
          >
            <IconPlus size={14} />
            Add to my calendar
          </button>
        ))}
      {state !== "idle" && state !== "adding" && state !== "added" && <p className="error-text text-xs">{state}</p>}
    </div>
  );
}

export function SessionCard({
  session,
  rsvps,
  me,
  nameOf,
  canAnswer,
  onChanged,
}: {
  session: StudySession | undefined;
  rsvps: Rsvp[];
  me: string;
  nameOf: (userId: string) => string;
  canAnswer: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // When the card was drawn, for "over". Fixed per mount, so drawing stays pure.
  const [now] = useState(() => Date.now());
  if (!session) return <div className="card-session is-cancelled">Loading session…</div>;

  const { day, time } = sessionWhen(session.starts_at);
  const going = rsvps.filter((r) => r.session_id === session.id && r.going);
  const myAnswer = rsvps.find((r) => r.session_id === session.id && r.user_id === me);
  const over = Date.parse(session.starts_at) < now - 2 * 3600 * 1000;
  const cancelled = !!session.cancelled_at;

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`card-session${cancelled ? " is-cancelled" : ""}`}>
      <span className="eyebrow">
        <IconCalendar size={12} /> {cancelled ? "Cancelled" : over ? "Study session · over" : "Study session"}
      </span>
      <div className="session-when">
        {day}
        <br />
        {time}
      </div>
      {(session.place || session.topic) && (
        <div className="flex flex-col gap-1">
          {session.topic && (
            <span className="session-line">
              <IconListCheck size={14} /> {session.topic}
            </span>
          )}
          {session.place && (
            <span className="session-line">
              <IconMapPin size={14} /> {session.place}
            </span>
          )}
        </div>
      )}
      <div className="session-going">
        <span className="session-faces" aria-hidden="true">
          {going.slice(0, 5).map((r) => (
            <span key={r.user_id}>{(r.user_id === me ? "You" : nameOf(r.user_id)).slice(0, 1)}</span>
          ))}
        </span>
        <span>
          {going.length === 0
            ? "No one going yet"
            : `${going
                .slice(0, 3)
                .map((r) => (r.user_id === me ? "You" : nameOf(r.user_id)))
                .join(", ")}${going.length > 3 ? ` and ${going.length - 3} more` : ""} going`}
        </span>
      </div>
      {!cancelled && !over && canAnswer && (
        <div className="session-actions">
          <button type="button" aria-pressed={myAnswer?.going === true} disabled={busy} onClick={() => act(() => rsvp(session.id, true))}>
            Going
          </button>
          <button type="button" aria-pressed={myAnswer?.going === false} disabled={busy} onClick={() => act(() => rsvp(session.id, false))}>
            Can't
          </button>
          {session.created_by === me && (
            <button type="button" disabled={busy} onClick={() => act(() => cancelSession(session.id))}>
              Cancel
            </button>
          )}
        </div>
      )}
      {error && <p className="text-xs">{error}</p>}
    </div>
  );
}
