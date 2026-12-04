import { useState, type CSSProperties } from "react";
import type { Deadline } from "../types";
import { COOKED_ANSWERS, COOKED_MIN, share, type CookedVote } from "../lib/cooked";
import { courseLabel } from "../lib/courses";
import { IconX } from "./Icons";

// One exam's "How cooked are you?" card on the calendar: five answers, then how everyone else feels.
// The rules (which exams, when, who sees totals) are in lib/cooked.ts and the cooked_poll migration.
type Props = {
  exam: Deadline;
  color: string | undefined;
  vote: CookedVote | undefined; // set once they've answered
  onAnswer: (answer: number) => Promise<void>;
  onClose: () => void; // Skip, or close the results
};

const courseVar = (color: string | undefined) => ({ "--c": color }) as CSSProperties;

function CookedCard({ exam, color, vote, onAnswer, onClose }: Props) {
  // The answer being saved, so its button can show it
  const [sending, setSending] = useState<number | null>(null);
  const [error, setError] = useState("");

  async function answer(n: number) {
    setSending(n);
    setError("");
    try {
      await onAnswer(n);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your answer.");
    } finally {
      setSending(null);
    }
  }

  const name = `${courseLabel(exam)} ${exam.title}`;
  return (
    <section className="panel cooked" style={courseVar(color)} aria-label={`How cooked are you? ${name}`}>
      <div className="cooked-head">
        <div className="min-w-0">
          <p className="cooked-course">
            <i className="dot" />
            {name}
          </p>
          <h2 className="cooked-title">{vote ? `You said: ${COOKED_ANSWERS[vote.answer - 1]}` : "How cooked are you?"}</h2>
        </div>
        <button type="button" className="icon-btn" aria-label={vote ? "Close" : "Skip"} onClick={onClose}>
          <IconX size={16} />
        </button>
      </div>

      {!vote ? (
        <>
          <div className="cooked-options" role="group" aria-label="Your answer">
            {COOKED_ANSWERS.map((label, i) => (
              <button key={label} type="button" className="btn" disabled={sending !== null} onClick={() => answer(i + 1)}>
                {sending === i + 1 && <span className="spinner" />}
                {label}
              </button>
            ))}
          </div>
          <p className="muted mt-2 text-xs">
            Answer to see how everyone else who wrote it feels. Nobody sees what you picked.
          </p>
        </>
      ) : vote.results.scope === "none" ? (
        <p className="muted">
          {vote.results.total <= 1 ? "You're the first to answer." : `${vote.results.total} classmates have answered so far.`}{" "}
          Results show once {COOKED_MIN} have. Come back later today.
        </p>
      ) : (
        <>
          <p className="muted mb-2">
            {vote.results.scope === "class"
              ? `How your class feels (${vote.results.total} answered)`
              : `Not enough classmates have answered yet, so here's everyone at the U of A this week (${vote.results.total} answered)`}
          </p>
          <ul className="cooked-bars">
            {COOKED_ANSWERS.map((label, i) => {
              const percent = share(vote.results.scope === "none" ? 0 : vote.results.counts[i], vote.results.total);
              return (
                <li key={label} className={vote.answer === i + 1 ? "is-mine" : undefined}>
                  <span className="cooked-label">{label}</span>
                  <span className="cooked-track" aria-hidden="true">
                    <span style={{ width: `${percent}%` }} />
                  </span>
                  <span className="cooked-percent tabular">{percent}%</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {error && <p className="error-text mt-2">{error}</p>}
    </section>
  );
}

export default CookedCard;
