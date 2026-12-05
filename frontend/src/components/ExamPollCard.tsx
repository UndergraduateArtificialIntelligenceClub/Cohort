import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { Link } from "react-router";
import { NOT_READY, POLL_MIN, POLLS, share, type ExamPoll, type ExamVote, type PollKind } from "../lib/examPoll";
import { courseLabel } from "../lib/courses";
import { buddyLink } from "../lib/studyBuddy";
import { IconX } from "./Icons";
import { Button, Dot, FieldError, IconButton } from "./ui";

// One exam's question on the calendar: "How ready are you?" the day before, "How cooked are you?" once it's over.
// The student drags a slider through the five answers and confirms, then sees how everyone else feels. The rules
// (which exams, when, who sees totals) are in lib/examPoll.ts and the two poll migrations.
type Props = {
  poll: ExamPoll;
  color: string | undefined;
  onAnswer: (answer: number) => Promise<void>;
  onClose: () => void; // Skip, or close the results
};

const courseVar = (color: string | undefined) => ({ "--c": color }) as CSSProperties;

// Each answer's color, 1 (best) lime to 5 (worst) red. The five --heat-n colors are in index.css.
const heat = (answer: number) => `var(--heat-${answer})`;

// A face for each answer (1 is the best), riding on the slider's thumb and next to each result
const FACES: Record<PollKind, readonly string[]> = {
  ready: ["💪", "😌", "🤔", "😬", "😱"],
  cooked: ["😎", "🙂", "😐", "🥵", "💀"],
};
const face = (kind: PollKind, answer: number) => FACES[kind][answer - 1] ?? "";

// Which answer sits at each spot on the slider (1 is the left end). "Cooked" heats up to the right, from "LOCKED IN"
// to "IT'S GENUINELY WRAPS". "Ready" runs the other way, from a red "NOT AT ALL" to a lime "READY", so dragging right
// feels like getting ready.
function answerAt(kind: PollKind, spot: number, count: number): number {
  return kind === "ready" ? count + 1 - spot : spot;
}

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

// What everyone said, or why there's nothing to show yet. Also shown in an exam's own editor
// (pages/Calendar.tsx passes it to DeadlineEditor), which is where to find the results after closing the card.
export function PollResultsView({ vote }: { vote: ExamVote }) {
  const { results } = vote;
  if (results.scope === "none") {
    // Totals stay hidden until POLL_MIN people have answered (the database decides; this only draws it)
    const filled = Math.min(results.total, POLL_MIN);
    return (
      <div className="cooked-wait">
        <span className="cooked-wait-dots" aria-hidden="true">
          {Array.from({ length: POLL_MIN }, (_, i) => (
            <i key={i} className={i < filled ? "is-in" : undefined} />
          ))}
        </span>
        <p>
          {results.total <= 1 ? "You're the first to answer." : `${results.total} of ${POLL_MIN} answers so far.`} Results
          show here, and in this exam's details, once {POLL_MIN} are in.
        </p>
      </div>
    );
  }
  const line = standing(vote, results.counts, results.total, results.scope);
  return (
    <>
      {line && <p className="poll-standing">{line}</p>}
      <p className="cooked-scope">
        {results.scope === "class"
          ? `How your class feels · ${results.total} answered`
          : `Too few classmates so far, so here's everyone at the U of A this week · ${results.total} answered`}
      </p>
      <ul className="cooked-bars">
        {POLLS[vote.kind].answers.map((label, i) => {
          const percent = share(results.counts[i], results.total);
          const mine = vote.answer === i + 1;
          return (
            <li key={label} className={mine ? "is-mine" : undefined} style={{ "--i": i } as CSSProperties}>
              <span className="cooked-label">
                <span className="cooked-face" aria-hidden="true">
                  {face(vote.kind, i + 1)}
                </span>
                {label}
                {mine && <span className="sr-only"> (your answer)</span>}
              </span>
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

// The same results with the question and your answer, for an exam's popup
export function PollSummary({ vote }: { vote: ExamVote }) {
  return (
    <div className="poll-summary">
      <p className="poll-summary-head">
        {POLLS[vote.kind].question}
        <span className="poll-summary-you">
          <i aria-hidden="true" />
          You said {POLLS[vote.kind].answers[vote.answer - 1]}
        </span>
      </p>
      <PollResultsView vote={vote} />
    </div>
  );
}

function ExamPollCard({ poll, color, onAnswer, onClose }: Props) {
  const { exam, kind, vote } = poll;
  const { question, answers } = POLLS[kind];
  const count = answers.length;
  // The slider starts in the middle, which isn't an answer until the student moves it or taps it
  const [spot, setSpot] = useState(Math.ceil(count / 2));
  const [picked, setPicked] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const answer = answerAt(kind, spot, count);
  const words = answers[answer - 1];

  function move(next: number) {
    if (next !== spot && "vibrate" in navigator) navigator.vibrate(4); // A tiny tick per step on Android
    setSpot(next);
    setPicked(true);
  }

  async function confirm() {
    if (!picked || sending) return;
    setSending(true);
    setError("");
    try {
      await onAnswer(answer);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your answer.");
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") confirm();
  }

  const sliderVars = {
    "--p": (spot - 1) / (count - 1),
    "--from": heat(answerAt(kind, 1, count)),
    "--to": heat(answerAt(kind, count, count)),
    "--now": heat(answer),
  } as CSSProperties;

  const name = `${courseLabel(exam)} ${exam.title}`;
  return (
    <section className="cooked" style={courseVar(color)} aria-label={`${question} ${name}`}>
      <div className="cooked-head">
        <div className="min-w-0">
          <h2 className="cooked-title">
            {vote ? `You said: ${face(kind, vote.answer)} ${answers[vote.answer - 1]}` : question}
          </h2>
          <p className="cooked-course">
            <Dot />
            {name}
          </p>
        </div>
        <IconButton label={vote ? "Close" : "Skip"} onClick={onClose}>
          <IconX size={16} />
        </IconButton>
      </div>

      {!vote ? (
        <div className="cooked-answer">
          <div className="cooked-readout">
            {/* The answer under the thumb, on a reel that ticks over like a departures board. The slider itself
                tells screen readers the same words (aria-valuetext). */}
            <span className="cooked-reel" data-picked={picked} aria-hidden="true">
              <span className="cooked-reel-strip" style={{ "--i": spot - 1 } as CSSProperties}>
                {Array.from({ length: count }, (_, i) => (
                  <span key={i}>{answers[answerAt(kind, i + 1, count) - 1]}</span>
                ))}
              </span>
            </span>
            {picked && (
              <Button variant="primary" className="cooked-confirm" loading={sending} onClick={confirm}>
                Confirm
              </Button>
            )}
          </div>
          <div className="cooked-slider">
            {/* The thumb wears the answer's face, which swaps (and bounces) as it moves. Before a pick it's a quiet
                thinking face. */}
            <span
              key={picked ? answer : 0}
              className="cooked-thumb-face"
              data-picked={picked}
              style={{ "--p": (spot - 1) / (count - 1) } as CSSProperties}
              aria-hidden="true"
            >
              {picked ? face(kind, answer) : "🤔"}
            </span>
            <input
              type="range"
              className="cooked-range"
              min={1}
              max={count}
              step={1}
              value={spot}
              disabled={sending}
              aria-label={question}
              aria-valuetext={words}
              data-picked={picked}
              data-heat={picked ? answer : 0}
              data-tick={spot % 2}
              style={sliderVars}
              onChange={(e) => move(Number(e.target.value))}
              // Tapping the thumb without moving it picks the middle answer
              onPointerUp={() => setPicked(true)}
              onKeyDown={onKeyDown}
            />
          </div>
          <p className="cooked-note">Nobody sees what you picked.</p>
        </div>
      ) : (
        <>
          <PollResultsView vote={vote} />
          {/* Not ready the night before is exactly when a study partner helps */}
          {kind === "ready" && vote.answer >= NOT_READY && exam.course !== null && (
            <Link to={buddyLink(exam.course)} className="cooked-buddy">
              Find a study buddy in {courseLabel(exam)} <span aria-hidden="true">→</span>
            </Link>
          )}
        </>
      )}
      {error && <FieldError className="mt-2">{error}</FieldError>}
    </section>
  );
}

export default ExamPollCard;
