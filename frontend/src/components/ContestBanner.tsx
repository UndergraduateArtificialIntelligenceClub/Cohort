import { useEffect, useState } from "react";
import { Link } from "react-router";
import { CONTEST, contestPhase, loadBoard, nextStep, timeLeft, type Board } from "../lib/inviteContest";
import { IconArrowRight, IconGift, IconX } from "./Icons";

// The invite contest's call to action at the top of the calendar while it runs (lib/inviteContest.ts): the prize,
// the time left and how close the next place is. Hidden for 3 days with ×, then it comes back.

const HIDE_KEY = "cohort:contest-banner-hidden";
const HIDE_MS = 3 * 86400000;

function hiddenNow(): boolean {
  try {
    return Date.now() < Number(localStorage.getItem(HIDE_KEY) ?? 0);
  } catch {
    return false;
  }
}

function ContestBanner() {
  const [hidden, setHidden] = useState(hiddenNow);
  const [board, setBoard] = useState<Board | null>(null);
  const live = contestPhase() === "live";

  useEffect(() => {
    if (!live || hidden) return;
    let stale = false;
    loadBoard()
      .then((b) => !stale && setBoard(b))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [live, hidden]);

  if (!live || hidden) return null;

  function hide() {
    try {
      localStorage.setItem(HIDE_KEY, String(Date.now() + HIDE_MS));
    } catch {
      // Storage blocked: hidden until the page reloads
    }
    setHidden(true);
  }

  return (
    <div className="contest-banner">
      <Link to="/contest" className="contest-banner-link">
        <span className="contest-banner-icon" aria-hidden="true">
          <IconGift size={20} />
        </span>
        <span className="contest-banner-text">
          <b>Invite the most friends, win {CONTEST.prize}.</b>
          <span>
            {board ? `${timeLeft(board.ends_at)} · ${board.me.place ? `You're #${board.me.place}. ` : ""}${nextStep(board)}` : "Every friend who joins counts."}
          </span>
        </span>
        <IconArrowRight size={18} className="contest-banner-arrow" />
      </Link>
      <button type="button" className="icon-btn contest-banner-x" aria-label="Hide for now" onClick={hide}>
        <IconX size={14} />
      </button>
    </div>
  );
}

export default ContestBanner;
