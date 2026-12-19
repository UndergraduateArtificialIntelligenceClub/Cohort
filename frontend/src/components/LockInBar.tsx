import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { clock, elapsedMs, type LockInState } from "../lib/lockIn";
import { IconTimer } from "./Icons";

// While a lock-in is running and you're on another page: a small pill with the timer, floating above the page, that
// goes back to it. Like a music app's now-playing bar, so a session is never out of sight, or forgotten.
function LockInBar({ state }: { state: LockInState | null }) {
  const { pathname } = useLocation();
  const session = state?.mine ?? null;
  const shown = !!session && pathname !== "/lockin";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!shown) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [shown]);
  if (!shown || !state || !session) return null;
  return (
    <Link to="/lockin" className="lock-bar" aria-label="Back to your lock-in">
      <span className="lock-bar-dot" aria-hidden="true" />
      <IconTimer size={15} />
      <span className="lock-bar-time">{clock(elapsedMs(session, state, now))}</span>
      {session.course && <span className="lock-bar-what">{session.course}</span>}
    </Link>
  );
}

export default LockInBar;
