import { useEffect, useSyncExternalStore } from "react";
import type { Deadline } from "../types";
import { itemName } from "./courses";
import { addDays, daysUntil, edmontonMoment, isSatExam, todayISO } from "./planner";
import { supabase, supabaseConfigured } from "./supabase";
import { refreshQuestsReady } from "./coins";

// The day planner next to the calendar: "Today" and "Later". No UI here; components/PlannerPanel.tsx calls these.
// The table and its row-level security are in supabase/migrations/20261216100000_planner.sql.
// To-dos aren't deadlines: no date, course or weight, and nothing that reads deadlines ever sees them. A "Work on"
// to-do points at a deadline (deadline_id) but ticking it never ticks the deadline.

// "today" isn't tied to a date: whatever isn't ticked off is simply still there tomorrow
export type TodoListName = "today" | "remember";

export type Todo = {
  id: number;
  list: TodoListName;
  body: string;
  done_at: string | null; // when it was ticked off
  deadline_id: string | null; // a "Work on" for one of my deadlines
  at: string | null; // "HH:MM:SS", Edmonton wall clock, optional
};

// Same limit as the CHECK on todos.body
export const MAX_TODO = 200;
// Finishing a Today list this long or longer pays coins (todos_award_coins in the coins migration)
export const PLAN_COINS_MIN = 3;

const COLUMNS = "id, list, body, done_at, deadline_id, at";

// Midnight this morning in Edmonton, so "today" is the same on every phone (CLAUDE.md: Edmonton time)
function startOfToday(): string {
  return edmontonMoment(todayISO(), 0, 0).toISOString();
}

// Everything still to do, plus what was ticked off today (shown crossed out). Older ticked ones are deleted
// rather than hidden, so finished to-dos don't pile up in the database.
export async function loadTodos(): Promise<Todo[]> {
  const today = startOfToday();
  const cleanup = await supabase.from("todos").delete().lt("done_at", today);
  if (cleanup.error) console.error(cleanup.error);
  const { data, error } = await supabase
    .from("todos")
    .select(COLUMNS)
    .or(`done_at.is.null,done_at.gte.${today}`)
    .order("created_at");
  if (error) throw new Error(`Couldn't load your planner: ${error.message}`);
  return data as Todo[];
}

export async function addTodo(
  list: TodoListName,
  body: string,
  extra: { deadline_id?: string; at?: string | null } = {},
): Promise<Todo> {
  const { data, error } = await supabase
    .from("todos")
    .insert({ list, body: body.trim().slice(0, MAX_TODO), deadline_id: extra.deadline_id ?? null, at: extra.at ?? null })
    .select(COLUMNS)
    .single();
  if (error) {
    // The unique index: it's already on the list
    if (error.code === "23505") throw new Error("That's already on your list.");
    throw new Error(`Couldn't add that: ${error.message}`);
  }
  return data as Todo;
}

// Tick off, untick, move to the other list, or set a time
export async function updateTodo(id: number, changes: Partial<Pick<Todo, "list" | "done_at" | "at" | "body">>): Promise<void> {
  const { error } = await supabase.from("todos").update(changes).eq("id", id);
  if (error) throw new Error(`Couldn't save that: ${error.message}`);
}

export async function deleteTodo(id: number): Promise<void> {
  const { error } = await supabase.from("todos").delete().eq("id", id);
  if (error) throw new Error(`Couldn't delete that: ${error.message}`);
}

// "Work on Lab 4" for a deadline
export function workOnText(d: Deadline): string {
  return isSatExam(d) ? `Study for ${itemName(d)}` : `Work on ${itemName(d)}`;
}

// Timed ones first in time order, then the rest in the order they were added; done ones sink
export function sortTodos(todos: Todo[]): Todo[] {
  return [...todos].sort((a, b) => {
    if (!!a.done_at !== !!b.done_at) return a.done_at ? 1 : -1;
    if (a.at && b.at) return a.at.localeCompare(b.at);
    if (a.at || b.at) return a.at ? -1 : 1;
    return a.id - b.id;
  });
}

export type Suggestion = { deadline: Deadline; why: string };

// What the planner suggests working on today, from the calendar: school deadlines that are due soon or heavy and
// coming up, not done and not already on the list. Never personal items (CLAUDE.md: anything keyed on course skips
// them). At most 3, most urgent first.
// A deadline already worked on today counts as planned even once its to-do is ticked, so ticking "Work on Lab 4"
// doesn't bring Lab 4 straight back as a suggestion. Ticked to-dos are deleted when the Edmonton day ends, so a
// deadline that's still not done can be suggested again tomorrow.
export function suggestionsFor(deadlines: Deadline[], todos: Todo[], today = todayISO()): Suggestion[] {
  const planned = new Set(todos.filter((t) => t.deadline_id).map((t) => t.deadline_id));
  const horizon = addDays(today, 7);
  const out: (Suggestion & { score: number })[] = [];
  for (const d of deadlines) {
    if (d.done || d.course === null || !d.id || planned.has(d.id)) continue;
    if (d.date < today || d.date > horizon) continue;
    const days = daysUntil(d.date, today);
    const weight = d.weight ?? 0;
    const exam = isSatExam(d);
    let why = "";
    if (days === 0) why = "Due today";
    else if (days === 1) why = "Due tomorrow";
    else if (exam && days <= 7) why = `Exam in ${days} days`;
    else if (weight >= 15) why = `${weight}% of your grade, due in ${days} days`;
    else if (days <= 3) why = `Due in ${days} days`;
    if (!why) continue;
    out.push({ deadline: d, why, score: (8 - days) * 10 + weight + (exam ? 25 : 0) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3).map(({ deadline, why }) => ({ deadline, why }));
}

// "7:00 PM" from "19:00:00"
export function atLabel(at: string): string {
  const [h, m] = at.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

// ---------- One copy of the planner for the whole app ----------
// The planner panel and every "Add to today" button share it, so adding from a deadline shows straight away.


let todos: Todo[] | null = null;
let loadError = "";
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

// Another login on this tab: forget the last person's planner
let todosUser: string | undefined;
if (supabaseConfigured) {
  supabase.auth.onAuthStateChange((_event, session) => {
    const id = session?.user.id;
    if (id === todosUser) return;
    todosUser = id;
    setTimeout(() => {
      todos = null;
      loading = null;
      emit();
      if (id && listeners.size > 0) reloadTodos();
    }, 0);
  });
}
const setTodos = (next: Todo[]) => {
  todos = next;
  emit();
};

export function reloadTodos(): Promise<void> {
  loading = loadTodos()
    .then((loaded) => {
      loadError = "";
      setTodos(loaded);
    })
    .catch((e: Error) => {
      loadError = e.message;
      emit();
    });
  return loading;
}

export function useTodos(): { todos: Todo[] | null; error: string } {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => todos,
  );
  useEffect(() => {
    if (!loading) reloadTodos();
  }, []);
  return { todos: value, error: loadError };
}

export async function addToPlan(list: TodoListName, body: string, extra: { deadline_id?: string; at?: string | null } = {}) {
  const created = await addTodo(list, body, extra);
  setTodos([...(todos ?? []), created]);
  // Planning quests count what goes on Today: update the Locker's dot
  refreshQuestsReady();
  return created;
}

// "Add to today" on a deadline
export function planDeadline(d: Deadline) {
  if (!d.id) return Promise.reject(new Error("Save it first."));
  return addToPlan("today", workOnText(d), { deadline_id: d.id });
}

export function isPlanned(d: Deadline): boolean {
  return !!d.id && !!todos?.some((t) => t.deadline_id === d.id && !t.done_at && t.list === "today");
}

// Shown at once, put back if saving fails
export async function changeTodo(todo: Todo, changes: Partial<Pick<Todo, "list" | "done_at" | "at" | "body">>) {
  const apply = (next: Todo) => setTodos((todos ?? []).map((t) => (t.id === todo.id ? next : t)));
  apply({ ...todo, ...changes });
  try {
    await updateTodo(todo.id, changes);
    if ("done_at" in changes || "list" in changes) refreshQuestsReady();
  } catch (e) {
    apply(todo);
    throw e;
  }
}

export async function removeTodo(todo: Todo) {
  await deleteTodo(todo.id);
  setTodos((todos ?? []).filter((t) => t.id !== todo.id));
}
