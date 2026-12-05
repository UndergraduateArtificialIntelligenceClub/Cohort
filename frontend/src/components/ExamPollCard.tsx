import { useState, type CSSProperties } from "react";
import { Link } from "react-router";
import { NOT_READY, POLL_MIN, POLLS, share, type ExamPoll, type ExamVote } from "../lib/examPoll";
import { courseLabel } from "../lib/courses";
import { buddyLink } from "../lib/studyBuddy";
import { IconX } from "./Icons";

// One exam's card on the calendar: "How ready are you?" the day before, "How cooked are you?" once it's over.
// Five answers, then how everyone else feels. The rules (which exams, when, who sees totals) are in
// lib/examPoll.ts and the two poll migrations.
type Props = {
  poll: ExamPoll;
  color: string | undefined;
  onAnswer: (answer: number) => Promise<void>;
  onClose: () => void; // Skip, or close the results
};

const courseVar = (color: string | undefined) => ({ "--c": color }) as CSSProperties;

// What everyone said, or why there's nothing to show yet. Also used inside an exam's own popup
// (pages/Calendar.tsx passes it to DeadlineModal), which is where to find the results after closing the card.
// Where your answer sits among everyone else's: both scales run from best (Ready, Aced it) to worst. Said as a
// win when at least half did worse ("You're less cooked than 70% of your class"), otherwise as company ("You're
// not alone: 40% said the same or worse"). The totals already shown on the card are all it uses, and they only
// exist from 5 answers, so it never says anything about one person.
function standing(vote: ExamVote, counts: number[], total: number, scope: "class" | "campus"): string | null {
  const mine = vote.answer - 1;
  // The totals include your own answer
  const others = total - (counts[mine] > 0 ? 1 : 0);
  if (others < POLL_MIN - 1) return null;
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const worse = sum(counts.slice(mine + 1));
  const same = Math.max(0, counts[mine] - 1);
  const who = scope === "class" ? "your class" : "everyone this week";
  if (worse > 0 && worse * 2 >= others) {
    const word = vote.kind === "cooked" ? "less cooked" : "more ready";
    return `You're ${word} than ${share(worse, others)}% of ${who}.`;
  }
  if (same + worse === 0) return null;
  const worseWord = vote.kind === "cooked" ? "worse" : "less ready";
  return `You're not alone: ${share(same + worse, others)}% of ${who} said the same or ${worseWord}.`;
}

export function PollResultsView({ vote }: { vote: ExamVote }) {
  const { results } = vote;
  if (results.scope === "none") {
    return (
      <p className="muted">
        {results.total <= 1 ? "You're the first to answer." : `${results.total} classmates have answered so far.`} Results
        show once {POLL_MIN} have. They'll be here, and in this exam's details, when they do.
      </p>
    );
  }
  const line = standing(vote, results.counts, results.total, results.scope);
  return (
    <>
      {line && <p className="poll-standing">{line}</p>}
      <p className="muted mb-2">
        {results.scope === "class"
          ? `How your class feels (${results.total} answered)`
          : `Not enough classmates have answered yet, so here's everyone at the U of A this week (${results.total} answered)`}
      </p>
      <ul className="cooked-bars">
        {POLLS[vote.kind].answers.map((label, i) => {
          const percent = share(results.counts[i], results.total);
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
  );
}

// The same results, boxed with the question and your answer, for an exam's popup
export function PollSummary({ vote }: { vote: ExamVote }) {
  return (
    <div className="poll-summary">
      <p className="font-medium">
        {POLLS[vote.kind].question} <span className="muted font-normal">You said: {POLLS[vote.kind].answers[vote.answer - 1]}</span>
      </p>
      <PollResultsView vote={vote} />
    </div>
  );
}

function ExamPollCard({ poll, color, onAnswer, onClose }: Props) {
  const { exam, kind, vote } = poll;
  const { question, answers } = POLLS[kind];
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
    <section className="panel cooked" style={courseVar(color)} aria-label={`${question} ${name}`}>
      <div className="cooked-head">
        <div className="min-w-0">
          <p className="cooked-course">
            <i className="dot" />
            {name}
          </p>
          <h2 className="cooked-title">{vote ? `You said: ${answers[vote.answer - 1]}` : question}</h2>
        </div>
        <button type="button" className="icon-btn" aria-label={vote ? "Close" : "Skip"} onClick={onClose}>
          <IconX size={16} />
        </button>
      </div>

      {!vote ? (
        <>
          <div className="cooked-options" role="group" aria-label="Your answer">
            {answers.map((label, i) => (
              <button key={label} type="button" className="btn" disabled={sending !== null} onClick={() => answer(i + 1)}>
                {sending === i + 1 && <span className="spinner" />}
                {label}
              </button>
            ))}
          </div>
          <p className="muted mt-2 text-xs">
            Answer to see how {kind === "ready" ? "the rest of your class feels" : "everyone else who wrote it feels"}.
            Nobody sees what you picked.
          </p>
        </>
      ) : (
        <>
          <PollResultsView vote={vote} />
          {/* Not ready the night before is exactly when a study partner helps */}
          {kind === "ready" && vote.answer >= NOT_READY && exam.course !== null && (
            <Link to={buddyLink(exam.course)} className="side-buddy mt-3 inline-block">
              Find a study buddy in {courseLabel(exam)} →
            </Link>
          )}
        </>
      )}
      {error && <p className="error-text mt-2">{error}</p>}
    </section>
  );
}

export default ExamPollCard;
