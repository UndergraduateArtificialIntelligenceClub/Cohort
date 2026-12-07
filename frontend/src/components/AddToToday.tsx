import { useState } from "react";
import type { Deadline } from "../types";
import { isPlanned, planDeadline, useTodos } from "../lib/todos";
import { IconCheck, IconPlus } from "./Icons";

// "Today +" on a school deadline: puts "Work on <it>" on the planner's Today list (lib/todos.ts). Once it's there
// the button says so. Never on personal items or ones already done.
function AddToToday({ deadline }: { deadline: Deadline }) {
  useTodos();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!deadline.id || deadline.done || deadline.course === null) return null;
  const planned = isPlanned(deadline);

  return (
    <button
      type="button"
      className={`add-today${planned ? " is-added" : ""}`}
      disabled={busy || planned}
      title={error || (planned ? "On today's plan" : "Add to today's plan")}
      aria-label={planned ? `${deadline.title} is on today's plan` : `Add ${deadline.title} to today's plan`}
      onClick={async (e) => {
        e.stopPropagation();
        setBusy(true);
        setError("");
        try {
          await planDeadline(deadline);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {planned ? <IconCheck size={12} /> : <IconPlus size={12} />}
      Today
    </button>
  );
}

export default AddToToday;
