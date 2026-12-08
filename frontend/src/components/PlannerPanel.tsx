import { useState, type CSSProperties, type FormEvent } from "react";
import type { Deadline } from "../types";
import { coinsAfter } from "../lib/coins";
import { courseLabel } from "../lib/courses";
import {
  MAX_TODO,
  PLAN_COINS_MIN,
  addToPlan,
  atLabel,
  changeTodo,
  planDeadline,
  removeTodo,
  sortTodos,
  suggestionsFor,
  useTodos,
  type Todo,
  type TodoListName,
} from "../lib/todos";
import { IconArrowRight, IconCheck, IconClock, IconPlus, IconSparkle, IconX } from "./Icons";

// The day planner (#126, rebuilt for Cohort 2): what you'll do today, things for later, and suggestions from your
// calendar ("Lab 4 is due tomorrow. Add it?"). Next to the calendar on a computer, its own "Plan" view on phones
// (pages/Calendar.tsx). The rules (what carries over, when ticked ones go, what's suggested) are in lib/todos.ts.
// Finishing a whole Today list of 3 or more pays coins, once a day (the coins migration).

type Props = {
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  // Phones show it full width without the panel's own frame
  bare?: boolean;
};

const courseVar = (color: string | undefined) => ({ "--c": color }) as CSSProperties;

function PlannerPanel({ deadlines, courseColors, bare = false }: Props) {
  const { todos, error: loadError } = useTodos();
  const [draft, setDraft] = useState({ today: "", remember: "" });
  const [time, setTime] = useState("");
  const [showTime, setShowTime] = useState(false);
  const [adding, setAdding] = useState<TodoListName | null>(null);
  const [showLater, setShowLater] = useState(true);
  const [error, setError] = useState("");
  // The to-do just ticked, for the box's pop and the check drawing itself (.plan-row.is-popping in index.css)
  const [popping, setPopping] = useState<number | null>(null);

  const byId = new Map(deadlines.filter((d) => d.id).map((d) => [d.id!, d]));
  const today = sortTodos((todos ?? []).filter((t) => t.list === "today"));
  const later = sortTodos((todos ?? []).filter((t) => t.list === "remember"));
  const doneToday = today.filter((t) => t.done_at).length;
  const suggestions = todos ? suggestionsFor(deadlines, todos) : [];

  async function add(e: FormEvent, list: TodoListName) {
    e.preventDefault();
    const body = draft[list].trim();
    if (!body || adding) return;
    setAdding(list);
    setError("");
    try {
      await addToPlan(list, body, { at: list === "today" && time ? time : null });
      setDraft((d) => ({ ...d, [list]: "" }));
      setTime("");
      setShowTime(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(null);
    }
  }

  async function run(work: () => Promise<unknown>) {
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const tick = (t: Todo) => {
    if (!t.done_at) {
      setPopping(t.id);
      setTimeout(() => setPopping((p) => (p === t.id ? null : p)), 600);
    }
    return run(async () => {
      await changeTodo(t, { done_at: t.done_at ? null : new Date().toISOString() });
      // The last one of a long enough list pays: show it in the nav
      if (!t.done_at) await coinsAfter();
    });
  };

  const row = (t: Todo) => {
    const linked = t.deadline_id ? byId.get(t.deadline_id) : undefined;
    const otherList = t.list === "today" ? "Later" : "Today";
    return (
      <li key={t.id} className={`plan-row${t.done_at ? " is-done" : ""}${popping === t.id ? " is-popping" : ""}`}>
        <button
          type="button"
          className="tick"
          aria-label={`Mark ${t.body} ${t.done_at ? "not done" : "done"}`}
          onClick={() => tick(t)}
        >
          {t.done_at && <IconCheck size={14} />}
        </button>
        <span className="plan-body">
          {linked && <i className="plan-course" style={courseVar(courseColors[courseLabel(linked)])} aria-hidden="true" />}
          {t.body}
        </span>
        {t.at && <span className="plan-time">{atLabel(t.at)}</span>}
        <span className="plan-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label={`Move ${t.body} to ${otherList}`}
            title={`Move to ${otherList}`}
            onClick={() => run(() => changeTodo(t, { list: t.list === "today" ? "remember" : "today" }))}
          >
            <IconArrowRight size={14} className={t.list === "today" ? "rotate-90" : "-rotate-90"} />
          </button>
          <button type="button" className="icon-btn" aria-label={`Delete ${t.body}`} title="Delete" onClick={() => run(() => removeTodo(t))}>
            <IconX size={14} />
          </button>
        </span>
      </li>
    );
  };

  const shownError = error || loadError;
  const percent = today.length ? Math.round((doneToday / today.length) * 100) : 0;

  return (
    <section className={bare ? "planner px-0" : "panel planner"} aria-labelledby="planner-title">
      <header className="planner-head">
        <div>
          <span className="eyebrow">Planner</span>
          <h2 id="planner-title" className="planner-title">
            Today
          </h2>
        </div>
        {today.length > 0 && (
          <span className="planner-meter" title={today.length >= PLAN_COINS_MIN ? "Clear it all for 15 coins" : undefined}>
            <span className="planner-meter-bar" aria-hidden="true">
              <i style={{ width: `${percent}%` }} />
            </span>
            {doneToday}/{today.length}
          </span>
        )}
      </header>

      {shownError && (
        <p className="error-text" role="alert">
          {shownError}
        </p>
      )}

      {suggestions.length > 0 && (
        <div className="plan-suggest" aria-label="Suggested from your calendar">
          <span className="eyebrow">
            <IconSparkle size={12} /> From your calendar
          </span>
          {suggestions.map(({ deadline, why }) => (
            <div key={deadline.id} className="plan-suggest-item">
              <i className="plan-course" style={courseVar(courseColors[courseLabel(deadline)])} aria-hidden="true" />
              <span className="text">
                <span className="title">{deadline.title}</span>
                <span className="why">
                  {courseLabel(deadline)} · {why}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => run(() => planDeadline(deadline))}
                aria-label={`Add ${deadline.title} to today`}
              >
                <IconPlus size={14} />
                Today
              </button>
            </div>
          ))}
        </div>
      )}

      {todos === null && !shownError ? (
        <div className="skel" style={{ height: 80 }} aria-label="Loading your planner" />
      ) : today.length === 0 ? (
        <p className="plan-empty">Nothing planned yet. Add what you'll do today, or pick from your calendar.</p>
      ) : (
        <ul className="plan-list">{today.map(row)}</ul>
      )}

      <form className="plan-add" onSubmit={(e) => add(e, "today")}>
        <input
          className="input"
          value={draft.today}
          maxLength={MAX_TODO}
          placeholder="Add to today"
          aria-label="Add to today"
          enterKeyHint="done"
          onChange={(e) => setDraft({ ...draft, today: e.target.value })}
        />
        {showTime ? (
          <input
            type="time"
            className="input plan-add-time"
            value={time}
            aria-label="Time (optional)"
            onChange={(e) => setTime(e.target.value)}
          />
        ) : (
          <button type="button" className="btn btn-icon" aria-label="Add a time" title="Add a time" onClick={() => setShowTime(true)}>
            <IconClock size={16} />
          </button>
        )}
        <button type="submit" className="btn btn-primary btn-icon" aria-label="Add" disabled={!draft.today.trim() || adding !== null}>
          <IconPlus size={16} />
        </button>
      </form>

      <div className="plan-section-label flex items-center justify-between">
        <button type="button" className="eyebrow" aria-expanded={showLater} onClick={() => setShowLater((v) => !v)}>
          Later {later.length > 0 && `· ${later.length}`} <span aria-hidden="true">{showLater ? "−" : "+"}</span>
        </button>
      </div>
      {showLater && (
        <>
          {later.length > 0 && <ul className="plan-list">{later.map(row)}</ul>}
          <form className="plan-add" onSubmit={(e) => add(e, "remember")}>
            <input
              className="input"
              value={draft.remember}
              maxLength={MAX_TODO}
              placeholder="Something for later"
              aria-label="Add something for later"
              enterKeyHint="done"
              onChange={(e) => setDraft({ ...draft, remember: e.target.value })}
            />
          </form>
        </>
      )}
    </section>
  );
}

export default PlannerPanel;
