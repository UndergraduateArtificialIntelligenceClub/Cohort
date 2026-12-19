import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link, useSearchParams } from "react-router";
import Avatar from "../components/Avatar";
import FriendInvite from "../components/FriendInvite";
import { IconCheck, IconEyeOff, IconFlame, IconPlus, IconShare, IconTimer, IconUserPlus, IconUsers } from "../components/Icons";
import ShareCards from "../components/ShareCards";
import { useCachedState } from "../lib/cache";
import { courseLabel, isPersonal } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import {
  LENGTHS,
  MIN_COUNTED,
  STREAK_MINUTES,
  canExtend,
  clock,
  endLockIn,
  extendLockIn,
  forgetLockIn,
  markFinishSeen,
  previewAllowed,
  refreshLockIn,
  saveHidden,
  saveLength,
  savedHidden,
  savedLength,
  showSample,
  spoken,
  startLockIn,
  unseenFinish,
  useLockIn,
  type LivePerson,
  type LockInState,
  type Session,
} from "../lib/lockIn";
import { momentsFrom } from "../lib/moments";
import { addDays, bySchedule, dayLabel, daysUntil, todayISO, whenLabel } from "../lib/planner";
import type { Card } from "../lib/shareCard";
import { supabaseConfigured } from "../lib/supabase";
import type { Deadline } from "../types";
import "./lockin.css";

// The Lock in tab: start a timer on something you're working on, see who's at it right now, and where you stand
// this week among the people you chat with. The rules (who sees what, the limits, how a streak counts) are in
// supabase/migrations/20270116100000_lock_in.sql and shown here through lib/lockIn.ts.
//
// Three screens in one page: the start panel with the board under it; the timer while a session runs; and
// "Session complete" with a card to share, once per session.

// What someone is locking in on
type Pick = { type: "deadline"; id: string } | { type: "course"; course: string } | { type: "none" };

// The picker offers what's due in this many days, and at most this many of them
const SOON_DAYS = 14;
const SOON_MAX = 3;

// Re-renders every second while `on`, and returns the time
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

// Keeps the screen awake while the timer is showing, like a clock on the desk. Where the browser can't, or says
// no (low battery), the timer still runs: it's counted from the start time, not by the page.
function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((got) => {
          if (gone) void got.release();
          else lock = got;
        })
        .catch(() => {});
    };
    ask();
    // The browser lets go of it whenever the tab is hidden
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, [on]);
}

// Made-up deadlines for a local copy with no Supabase keys, so the picker has something in it
function sampleDeadlines(today: string): Deadline[] {
  return [
    { id: "s1", course: "CMPUT 204", title: "Assignment 3", date: addDays(today, 1), time: "23:59", category: "assignment", source_text: "" },
    { id: "s2", course: "STAT 151", title: "Lab 4", date: addDays(today, 2), time: null, category: "lab", source_text: "" },
    { id: "s3", course: "MATH 125", title: "Midterm", date: addDays(today, 6), time: "09:00", category: "midterm", source_text: "" },
  ];
}

function LockIn({ userId }: { userId: string | undefined }) {
  const [params] = useSearchParams();
  // ?preview=1 on a preview deploy or a local copy: the page with made-up people on it (lib/lockIn.ts)
  const preview = (params.get("preview") === "1" && previewAllowed()) || !supabaseConfigured;
  useEffect(() => {
    if (!preview) return;
    showSample();
    // Leaving the preview: the tab badge and the next visit go back to the real thing
    return () => {
      forgetLockIn();
      void refreshLockIn();
    };
  }, [preview]);
  const { state, error, sample } = useLockIn(preview ? undefined : userId);

  const today = todayISO();
  const [deadlines, setDeadlines] = useCachedState<Deadline[] | null>("lockin:deadlines", null);
  useEffect(() => {
    if (preview) {
      setDeadlines(sampleDeadlines(todayISO()));
      return;
    }
    let stale = false;
    // Without them the picker only offers "Just studying", which still works
    loadDeadlines()
      .then((list) => !stale && setDeadlines(list))
      .catch(() => !stale && setDeadlines((had) => had ?? []));
    return () => {
      stale = true;
    };
  }, [preview, setDeadlines]);

  // The session whose "complete" screen is up: one I just ended, or one that ran out while I was away
  const [finished, setFinished] = useState<(Session & { minutes: number }) | null>(null);
  // The last one dismissed here, so its screen goes at once (lib/lockIn.ts remembers it for the next visit)
  const [seenId, setSeenId] = useState(0);
  const unseen = state && !finished ? unseenFinish(state) : null;
  const done = finished ?? (unseen && unseen.id !== seenId ? unseen : null);
  const [sharing, setSharing] = useState<Card[] | null>(null);
  const [inviting, setInviting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setProblem("");
    try {
      await action();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const start = (pick: Pick, minutes: number, hidden: boolean) =>
    run(async () => {
      if (done) seen(done.id);
      setFinished(null);
      await startLockIn({
        minutes,
        deadlineId: pick.type === "deadline" ? pick.id : null,
        course: pick.type === "course" ? pick.course : null,
        hidden,
      });
    });

  const end = () =>
    run(async () => {
      const ended = await endLockIn();
      if (ended) setFinished(ended);
    });

  function seen(id: number) {
    markFinishSeen(id);
    setSeenId(id);
  }

  function dismiss() {
    if (done) seen(done.id);
    setFinished(null);
  }

  const mineDeadline = (session: Session | null) => deadlines?.find((d) => d.id && d.id === session?.deadline_id) ?? null;

  if (!state) {
    return (
      <main className="page lock-page">
        <div className="page-head">
          <h1 className="page-title">Lock in</h1>
        </div>
        {error ? <p className="notice notice-error">{error}</p> : <div className="skel" style={{ height: 320 }} role="status" aria-label="Loading" />}
      </main>
    );
  }

  return (
    <main className={`page lock-page${state.mine ? " is-live" : ""}`}>
      {sample && <p className="lock-preview">Preview with made-up people. Starting and ending work, on this device only.</p>}
      {(problem || error) && <p className="notice notice-error mb-4">{problem || error}</p>}

      {state.mine ? (
        <Focus
          state={state}
          session={state.mine}
          deadline={mineDeadline(state.mine)}
          today={today}
          busy={busy}
          onEnd={end}
          onExtend={() => run(() => extendLockIn())}
        />
      ) : done ? (
        <Finished
          session={done}
          state={state}
          deadline={mineDeadline(done)}
          busy={busy}
          onShare={() => setSharing([sessionCard(done, state), ...momentsFrom(deadlines ?? [], today)])}
          onAgain={() =>
            start(
              done.deadline_id ? { type: "deadline", id: done.deadline_id } : done.course ? { type: "course", course: done.course } : { type: "none" },
              savedLength(),
              done.hidden
            )
          }
          onDone={dismiss}
        />
      ) : (
        <Start deadlines={deadlines ?? []} today={today} busy={busy} live={state.live} wanted={params.get("on")} onStart={start} />
      )}

      <LiveNow state={state} mine={state.mine} busy={busy} onJoin={(person) => start(joinPick(person, deadlines ?? []), savedLength(), savedHidden())} />

      <Board
        state={state}
        onInvite={() => setInviting(true)}
        onShare={state.my.week >= 30 ? () => setSharing([weekCard(state), ...momentsFrom(deadlines ?? [], today)]) : undefined}
      />

      <p className="lock-fine muted">
        The people you chat with see your first name, the course and how long you've been at it. Classmates only ever see
        a count for the course. Nobody sees which deadline it is. Sessions under {MIN_COUNTED} minutes don't count, and
        a day counts for a streak from {STREAK_MINUTES} minutes.
      </p>

      {sharing && <ShareCards cards={sharing} onClose={() => setSharing(null)} />}
      {inviting && <FriendInvite onClose={() => setInviting(false)} />}
    </main>
  );
}

// Lock in with a friend: on their course when it's one of mine, otherwise just studying
function joinPick(person: LivePerson, deadlines: Deadline[]): Pick {
  const mine = person.course && deadlines.some((d) => d.course === person.course);
  return mine && person.course ? { type: "course", course: person.course } : { type: "none" };
}

function sessionCard(session: Session & { minutes: number }, state: LockInState): Card {
  return {
    kind: "lockin",
    label: "This session",
    eyebrow: "Locked in",
    big: spoken(session.minutes),
    note: session.course ? `on ${session.course}.` : "heads down.",
    lines: [
      state.my.week > session.minutes ? `${spoken(state.my.week)} this week.` : "",
      state.my.streak >= 2 ? `${state.my.streak} days in a row.` : "",
    ],
  };
}

function weekCard(state: LockInState): Card {
  return {
    kind: "lockin",
    label: "My week",
    eyebrow: "Locked in",
    big: spoken(state.my.week),
    note: "this week.",
    lines: [state.my.streak >= 2 ? `${state.my.streak} days in a row.` : ""],
  };
}

// ---------- Start ----------

function Start({
  deadlines,
  today,
  busy,
  live,
  wanted,
  onStart,
}: {
  deadlines: Deadline[];
  today: string;
  busy: boolean;
  live: LivePerson[];
  // The deadline a "Lock in on this" link on the calendar asked for (?on=<id>)
  wanted: string | null;
  onStart: (pick: Pick, minutes: number, hidden: boolean) => void;
}) {
  // The schoolwork due soonest and not ticked. Personal items aren't offered, like everywhere else that's about
  // courses (CLAUDE.md, "Personal items"); "Just studying" covers anything else.
  const soon = useMemo(() => {
    const open = deadlines
      .filter((d) => d.id && !isPersonal(d) && !d.done && daysUntil(d.date, today) >= 0 && daysUntil(d.date, today) <= SOON_DAYS)
      .sort(bySchedule)
      .slice(0, SOON_MAX);
    // One asked for from the calendar goes first, whenever it's due
    const asked = deadlines.find((d) => d.id === wanted && !isPersonal(d));
    return asked ? [asked, ...open.filter((d) => d.id !== asked.id)].slice(0, SOON_MAX) : open;
  }, [deadlines, today, wanted]);
  const courses = useMemo(
    () => [...new Set(deadlines.filter((d) => !isPersonal(d) && daysUntil(d.date, today) >= -21).map((d) => d.course as string))].sort(),
    [deadlines, today]
  );
  // Nothing picked yet means the soonest deadline, so one tap on the big button is always enough
  const [picked, setPicked] = useState<Pick | null>(null);
  const pick: Pick = picked ?? (soon[0]?.id ? { type: "deadline", id: soon[0].id } : { type: "none" });
  const [minutes, setMinutes] = useState(savedLength);
  const [hidden, setHidden] = useState(savedHidden);

  const same = (a: Pick, b: Pick) =>
    a.type === b.type && (a.type !== "deadline" || a.id === (b as typeof a).id) && (a.type !== "course" || a.course === (b as typeof a).course);

  return (
    <section className="lock-start" aria-labelledby="lock-title">
      {/* Who's at it, before anything else: the reason to start is that they already have */}
      {live.length > 0 ? (
        <p className="lock-now">
          <span className="lock-dot" aria-hidden="true" />
          <span className="lock-faces" aria-hidden="true">
            {live.slice(0, 3).map((p, i) => (
              <Avatar key={i} name={p.name} look={p.look} />
            ))}
          </span>
          <span>{withLine(live.map((p) => p.name), "right now")}</span>
        </p>
      ) : (
        <span className="eyebrow">
          <IconTimer size={13} /> Lock in
        </span>
      )}
      <h1 id="lock-title" className="lock-title">
        What are you
        <br />
        working on?
      </h1>

      <div className="lock-picks" role="group" aria-label="What you're working on">
        {soon.map((d) => {
          const option: Pick = { type: "deadline", id: d.id! };
          return (
            <button key={d.id} type="button" aria-pressed={same(pick, option)} className="lock-pick" onClick={() => setPicked(option)}>
              <span className="lock-pick-main">{d.title}</span>
              <span className="lock-pick-meta">
                {courseLabel(d)} · {dayLabel(d.date, today)}
                {whenLabel(d) && ` · ${whenLabel(d)}`}
              </span>
            </button>
          );
        })}
        <div className="lock-chips">
          {courses.map((course) => {
            const option: Pick = { type: "course", course };
            return (
              <button key={course} type="button" className="chip" aria-pressed={same(pick, option)} onClick={() => setPicked(option)}>
                {course}
              </button>
            );
          })}
          <button type="button" className="chip" aria-pressed={pick.type === "none"} onClick={() => setPicked({ type: "none" })}>
            Just studying
          </button>
        </div>
      </div>

      <div className="lock-lengths" role="group" aria-label="How long">
        {LENGTHS.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={minutes === n}
            className="lock-length"
            onClick={() => {
              setMinutes(n);
              saveLength(n);
            }}
          >
            <b>{n}</b>
            <small>min</small>
          </button>
        ))}
      </div>

      <button type="button" className="btn btn-primary btn-lg lock-go" disabled={busy} onClick={() => onStart(pick, minutes, hidden)}>
        {busy ? <span className="spinner" /> : <IconTimer size={20} />}
        Lock in
      </button>

      <label className="lock-hide">
        <input
          type="checkbox"
          checked={hidden}
          onChange={(e) => {
            setHidden(e.target.checked);
            saveHidden(e.target.checked);
          }}
        />
        <IconEyeOff size={15} />
        <span>
          Hide me <span className="muted">· nobody sees this session, and it stays off the board</span>
        </span>
      </label>
    </section>
  );
}

// ---------- The timer ----------

function Focus({
  state,
  session,
  deadline,
  today,
  busy,
  onEnd,
  onExtend,
}: {
  state: LockInState;
  session: Session;
  deadline: Deadline | null;
  today: string;
  busy: boolean;
  onEnd: () => void;
  onExtend: () => void;
}) {
  const now = useNow(true) + state.offset;
  useAwake(true);
  const startMs = new Date(session.started_at).getTime();
  const endMs = new Date(session.ends_at).getTime();
  const elapsed = Math.max(0, Math.min(now, endMs) - startMs);
  const left = Math.max(0, endMs - now);
  const share = Math.min(1, elapsed / Math.max(1, endMs - startMs));
  // The same course as mine, by count: classmates I may not know
  const classmates = session.course ? (state.courses.find((c) => c.course === session.course)?.count ?? 0) : 0;
  const R = 132;
  const around = 2 * Math.PI * R;

  return (
    <section className="lock-focus" aria-label="Your session">
      <div className="lock-ring" role="timer" aria-label={`Locked in for ${spoken(Math.floor(elapsed / 60_000))}`}>
        <svg viewBox="0 0 300 300" aria-hidden="true">
          <circle className="lock-ring-track" cx="150" cy="150" r={R} />
          <circle
            className="lock-ring-fill"
            cx="150"
            cy="150"
            r={R}
            strokeDasharray={around}
            strokeDashoffset={around * (1 - share)}
            transform="rotate(-90 150 150)"
          />
        </svg>
        <div className="lock-ring-text">
          <span className="eyebrow">Locked in</span>
          <b className="lock-clock">{clock(elapsed)}</b>
          <span className="muted">{left > 0 ? `${Math.ceil(left / 60_000)} min left` : "Time's up"}</span>
        </div>
      </div>

      <p className="lock-subject">
        {deadline ? (
          <>
            <strong>{deadline.title}</strong>
            <span className="muted">
              {" "}
              · {courseLabel(deadline)} · {dayLabel(deadline.date, today).toLowerCase() === "today" ? "due today" : `due ${dayLabel(deadline.date, today)}`}
            </span>
          </>
        ) : session.course ? (
          <strong>{session.course}</strong>
        ) : (
          <strong>Just studying</strong>
        )}
      </p>

      {session.hidden ? (
        <p className="lock-with muted">
          <IconEyeOff size={15} /> Hidden. Nobody can see this session.
        </p>
      ) : (
        (state.live.length > 0 || classmates > 0) && (
          <p className="lock-with">
            {state.live.length > 0 && (
              <span className="lock-faces" aria-hidden="true">
                {state.live.slice(0, 4).map((p, i) => (
                  <Avatar key={i} name={p.name} look={p.look} />
                ))}
              </span>
            )}
            <span>
              {withLine(state.live.map((p) => p.name), "too")}
              {state.live.length > 0 && classmates > 0 && " · "}
              {classmates > 0 && `${classmates} classmates on ${session.course}`}
            </span>
          </p>
        )
      )}

      <div className="lock-focus-actions">
        {canExtend(session) && (
          <button type="button" className="btn btn-lg" disabled={busy} onClick={onExtend}>
            <IconPlus size={18} /> 25 min
          </button>
        )}
        <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={onEnd}>
          {busy ? <span className="spinner" /> : <IconCheck size={18} />}
          End session
        </button>
      </div>
      <p className="muted text-center text-sm">You can leave this page, or put your phone down. The timer keeps going.</p>
    </section>
  );
}

// "Maya is locked in too", "Maya and Jordan are locked in too", "Maya, Jordan and 2 others are locked in too"
function withLine(names: string[], tail: string): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is locked in ${tail}`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are locked in ${tail}`;
  const others = names.length - 2;
  return `${names[0]}, ${names[1]} and ${others} ${others === 1 ? "other" : "others"} are locked in ${tail}`;
}

// ---------- Session complete ----------

function Finished({
  session,
  state,
  deadline,
  busy,
  onShare,
  onAgain,
  onDone,
}: {
  session: Session & { minutes: number };
  state: LockInState;
  deadline: Deadline | null;
  busy: boolean;
  onShare: () => void;
  onAgain: () => void;
  onDone: () => void;
}) {
  const counted = session.minutes >= MIN_COUNTED;
  return (
    <section className="lock-done" aria-labelledby="done-title">
      <span className="eyebrow">Session complete</span>
      <h1 id="done-title" className="lock-title">
        {counted ? (
          <>
            Locked in for
            <br />
            <span className="lock-title-pop">{spoken(session.minutes)}.</span>
          </>
        ) : (
          <>That was a short one.</>
        )}
      </h1>
      <p className="lock-done-line">
        {counted ? (
          <>
            {session.course ? `On ${session.course}. ` : ""}
            That's <strong>{spoken(state.my.week)}</strong> this week
            {state.my.streak >= 2 && (
              <>
                {" "}
                and <strong>{state.my.streak} days</strong> in a row
              </>
            )}
            .
          </>
        ) : (
          `Sessions under ${MIN_COUNTED} minutes don't count.`
        )}
      </p>
      {deadline && !deadline.done && counted && (
        <p className="muted">
          Finished {deadline.title}? <Link to="/" className="link">Tick it off on your calendar.</Link>
        </p>
      )}
      <div className="lock-done-actions">
        {counted && (
          <button type="button" className="btn btn-primary btn-lg" onClick={onShare}>
            <IconShare size={18} /> Share it
          </button>
        )}
        <button type="button" className="btn btn-lg" disabled={busy} onClick={onAgain}>
          <IconTimer size={18} /> Keep going
        </button>
        <button type="button" className="btn btn-quiet btn-lg" onClick={onDone}>
          Done
        </button>
      </div>
    </section>
  );
}

// ---------- Who's at it now ----------

function LiveNow({
  state,
  mine,
  busy,
  onJoin,
}: {
  state: LockInState;
  mine: Session | null;
  busy: boolean;
  onJoin: (person: LivePerson) => void;
}) {
  const now = useNow(state.live.length > 0) + state.offset;
  // Ones that ran out since the last load drop off without waiting for it
  const live = state.live.filter((p) => new Date(p.ends_at).getTime() > now);
  // While I'm locked in, my own course's count is already under the timer
  const courses = state.courses.filter((c) => !mine || c.course !== mine.course);
  if (mine && live.length === 0 && courses.length === 0) return null;

  return (
    <section className="lock-section" aria-labelledby="live-title">
      <div className="lock-section-head">
        <h2 id="live-title" className="lock-section-title">
          {live.length > 0 && <span className="lock-dot" aria-hidden="true" />}
          Locked in now
        </h2>
        {live.length > 0 && <span className="eyebrow">{live.length} of your people</span>}
      </div>

      {live.length === 0 && (
        <p className="lock-empty muted">
          {state.friends === 0
            ? "The people you chat with show up here when they lock in."
            : "Nobody you chat with is locked in right now. Go first: they'll see you."}
        </p>
      )}
      {live.length > 0 && (
        <ul className="lock-list">
          {live.map((p, i) => {
            const minutes = Math.max(0, Math.floor((now - new Date(p.started_at).getTime()) / 60_000));
            return (
              <li key={`${p.name}-${p.started_at}-${i}`} className="lock-row is-live">
                <span className="lock-face">
                  <Avatar name={p.name} look={p.look} size="lg" />
                </span>
                <span className="row-text">
                  <span className="row-title">
                    {p.conversationId ? (
                      <Link to={`/classmates?conversation=${p.conversationId}`} className="lock-name">
                        {p.name}
                      </Link>
                    ) : (
                      p.name
                    )}
                    {p.streak >= 2 && <Streak days={p.streak} />}
                  </span>
                  <span className="row-meta">
                    {p.course ?? "Locked in"} · {spoken(minutes)}
                  </span>
                </span>
                {!mine && (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onJoin(p)}>
                    Lock in too
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {courses.length > 0 && (
        <ul className="lock-courses" aria-label="Classmates locked in, by course">
          {courses.map((c) => (
            <li key={c.course} className="lock-course">
              <IconUsers size={15} />
              <span>
                <strong>{c.count} classmates</strong> on {c.course}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Streak({ days }: { days: number }) {
  return (
    <span className="lock-streak" title={`${days} days in a row you both locked in`}>
      <IconFlame size={12} />
      {days}
      <span className="sr-only"> days in a row together</span>
    </span>
  );
}

// ---------- This week ----------

function Board({ state, onInvite, onShare }: { state: LockInState; onInvite: () => void; onShare?: () => void }) {
  const top = Math.max(1, ...state.board.map((r) => r.minutes));
  const alone = state.friends === 0;
  return (
    <section className="lock-section" aria-labelledby="week-title">
      <div className="lock-section-head">
        <h2 id="week-title" className="lock-section-title">
          This week
        </h2>
        {onShare && (
          <button type="button" className="btn btn-quiet btn-sm" onClick={onShare}>
            <IconShare size={14} /> Share my week
          </button>
        )}
      </div>

      <dl className="lock-stats">
        <div>
          <dt>Today</dt>
          <dd>{spoken(state.my.today)}</dd>
        </div>
        <div>
          <dt>This week</dt>
          <dd>{spoken(state.my.week)}</dd>
        </div>
        <div>
          <dt>Day streak</dt>
          <dd>
            {state.my.streak}
            {state.my.streak >= 2 && <IconFlame size={18} className="lock-flame" />}
          </dd>
        </div>
      </dl>

      <ol className="lock-list">
        {state.board.map((row, i) => (
          <li key={`${row.name}-${i}`} className={`lock-row lock-rank${row.me ? " is-me" : ""}${row.live ? " is-live" : ""}`} style={{ "--share": row.minutes / top } as CSSProperties}>
            <span className="lock-place">{i + 1}</span>
            <span className="lock-face">
              <Avatar name={row.name} look={row.look} />
            </span>
            <span className="lock-rank-name">
              {row.name}
              {row.streak >= 2 && <Streak days={row.streak} />}
            </span>
            <span className="lock-rank-time">{spoken(row.minutes)}</span>
          </li>
        ))}
      </ol>

      {alone ? (
        <div className="lock-invite">
          <p>
            <strong>Lock in is better with your friends.</strong> Add them and you'll see each other here: who's at it right
            now, who put in the most hours this week, and your streak together.
          </p>
          <button type="button" className="btn btn-primary" onClick={onInvite}>
            <IconUserPlus size={16} /> Add a friend
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn-quiet btn-sm lock-more" onClick={onInvite}>
          <IconUserPlus size={14} /> Add a friend
        </button>
      )}
    </section>
  );
}

export default LockIn;
