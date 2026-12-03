import { useEffect, useState, type FormEvent } from "react";
import { addTodo, deleteTodo, loadTodos, MAX_TODO, updateTodo, type Todo, type TodoListName } from "../lib/todos";
import { IconArrowRight, IconCheck, IconX } from "./Icons";

// Two plain lists: what you're doing today, and things to remember over the next weeks or months.
// Above the 7-day agenda on desktop, and its own "To do" view on phones (pages/Calendar.tsx).
// "To do today", not "Today": the agenda right below already has a Today, for deadlines.
// The rules (what carries over, when ticked ones go) are in lib/todos.ts.

const LISTS: { name: TodoListName; title: string; placeholder: string }[] = [
  { name: "today", title: "To do today", placeholder: "Add something for today" },
  { name: "remember", title: "To remember", placeholder: "Add something to remember" },
];

function TodoList() {
  const [todos, setTodos] = useState<Todo[] | null>(null);
  const [drafts, setDrafts] = useState<Record<TodoListName, string>>({ today: "", remember: "" });
  // Which list is saving a new one, so pressing Enter twice doesn't add it twice
  const [adding, setAdding] = useState<TodoListName | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    loadTodos()
      .then((loaded) => live && setTodos(loaded))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, []);

  async function add(e: FormEvent, list: TodoListName) {
    e.preventDefault();
    const body = drafts[list].trim();
    if (!body || adding) return;
    setAdding(list);
    setError("");
    try {
      const created = await addTodo(list, body);
      setTodos((current) => [...(current ?? []), created]);
      setDrafts((d) => ({ ...d, [list]: "" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(null);
    }
  }

  // Shown at once, put back if saving fails
  async function change(todo: Todo, changes: Partial<Pick<Todo, "list" | "done_at">>) {
    const apply = (next: Todo) => setTodos((current) => current?.map((t) => (t.id === todo.id ? next : t)) ?? null);
    setError("");
    apply({ ...todo, ...changes });
    try {
      await updateTodo(todo.id, changes);
    } catch (e) {
      apply(todo);
      setError((e as Error).message);
    }
  }

  async function remove(todo: Todo) {
    setError("");
    try {
      await deleteTodo(todo.id);
      setTodos((current) => current?.filter((t) => t.id !== todo.id) ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section className="panel todo" aria-label="To do">
      {error && (
        <p className="error-text mb-2" role="alert">
          {error}
        </p>
      )}
      {LISTS.map(({ name, title, placeholder }) => {
        const other = LISTS.find((l) => l.name !== name)!;
        return (
          <section key={name} className="todo-list" aria-labelledby={`todo-${name}`}>
            <h2 id={`todo-${name}`} className="todo-title">
              {title}
            </h2>
            <ul className="rows">
              {todos
                ?.filter((t) => t.list === name)
                .map((t) => (
                  <li key={t.id} className={`side-row todo-row${t.done_at ? " is-done" : ""}`}>
                    <button
                      type="button"
                      className="tick"
                      aria-label={`Mark ${t.body} ${t.done_at ? "not done" : "done"}`}
                      onClick={() => change(t, { done_at: t.done_at ? null : new Date().toISOString() })}
                    >
                      {t.done_at && <IconCheck size={14} />}
                    </button>
                    <span className="todo-body">{t.body}</span>
                    <span className="todo-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Move ${t.body} to ${other.title}`}
                        title={`Move to ${other.title}`}
                        onClick={() => change(t, { list: other.name })}
                      >
                        {/* Points at the other list: down from To do today, up from To remember */}
                        <IconArrowRight size={14} className={name === "today" ? "rotate-90" : "-rotate-90"} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Delete ${t.body}`}
                        title="Delete"
                        onClick={() => remove(t)}
                      >
                        <IconX size={14} />
                      </button>
                    </span>
                  </li>
                ))}
            </ul>
            <form onSubmit={(e) => add(e, name)}>
              <input
                className="input"
                value={drafts[name]}
                maxLength={MAX_TODO}
                placeholder={placeholder}
                aria-label={placeholder}
                enterKeyHint="done"
                onChange={(e) => setDrafts({ ...drafts, [name]: e.target.value })}
              />
            </form>
          </section>
        );
      })}
    </section>
  );
}

export default TodoList;
