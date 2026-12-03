import { supabase } from "./supabase";

// To-do lists next to the calendar. No UI here; components/TodoList.tsx calls these.
// The table and its row-level security come from supabase/migrations/20261203120000_todos.sql.
// To-dos aren't deadlines: no date, course or weight, and nothing that reads deadlines ever sees them.

// "today" isn't tied to a date: whatever isn't ticked off is simply still there tomorrow
export type TodoListName = "today" | "remember";

export type Todo = {
  id: number;
  list: TodoListName;
  body: string;
  done_at: string | null; // when it was ticked off
};

// Same limit as the CHECK on todos.body
export const MAX_TODO = 200;

const COLUMNS = "id, list, body, done_at";

// Midnight this morning, in the student's own timezone
function startOfToday(): string {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  return day.toISOString();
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
  if (error) throw new Error(`Couldn't load your to-do list: ${error.message}`);
  return data;
}

export async function addTodo(list: TodoListName, body: string): Promise<Todo> {
  const { data, error } = await supabase
    .from("todos")
    .insert({ list, body: body.trim().slice(0, MAX_TODO) })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(`Couldn't add that: ${error.message}`);
  return data;
}

// Tick off, untick or move to the other list
export async function updateTodo(id: number, changes: Partial<Pick<Todo, "list" | "done_at">>): Promise<void> {
  const { error } = await supabase.from("todos").update(changes).eq("id", id);
  if (error) throw new Error(`Couldn't save that: ${error.message}`);
}

export async function deleteTodo(id: number): Promise<void> {
  const { error } = await supabase.from("todos").delete().eq("id", id);
  if (error) throw new Error(`Couldn't delete that: ${error.message}`);
}
