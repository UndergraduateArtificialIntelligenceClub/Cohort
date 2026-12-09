import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { VAULT_KEY } from "../lib/vault";

// Any address the app doesn't know (a typo, an old link). Without it the page was blank under the nav.
//
// There's a hairline crack in the corner. Press it three times and it splits further each time, then the page breaks
// open into the vault (pages/Vault.tsx), the only way to the secret badge. Nothing says it's there: it's found or
// it isn't.
const BREAKS = 3;

function NotFound() {
  const navigate = useNavigate();
  const [hits, setHits] = useState(0);

  function hit() {
    const next = hits + 1;
    setHits(next);
    if (navigator.vibrate) navigator.vibrate(next >= BREAKS ? [30, 40, 80] : 15);
    if (next < BREAKS) return;
    try {
      sessionStorage.setItem(VAULT_KEY, "1");
    } catch {
      // Storage blocked: the vault can't be opened in this tab
    }
    setTimeout(() => navigate("/vault"), 1100);
  }

  return (
    <main className={`page not-found flex max-w-2xl flex-col items-start gap-5${hits >= BREAKS ? " is-broken" : ""}`}>
      <h1 className="page-title">Page not found</h1>
      <Link to="/" className="btn btn-primary">
        Go to calendar
      </Link>
      <button
        type="button"
        className={`crack is-${Math.min(hits, BREAKS)}${hits > 0 ? " is-hit" : ""}`}
        key={hits}
        aria-label="A crack in the wall"
        onClick={hit}
        disabled={hits >= BREAKS}
      >
        <svg viewBox="0 0 60 60" aria-hidden="true">
          <path className="crack-0" d="M58 2 L46 14 L50 18 L38 28" />
          <path className="crack-1" d="M38 28 L30 26 L22 38 L26 41 L16 50 M46 14 L54 22" />
          <path className="crack-2" d="M16 50 L4 58 M22 38 L10 36 M30 26 L28 12 M26 41 L34 52" />
        </svg>
      </button>
      {hits >= BREAKS && <div className="crack-flash" aria-hidden="true" />}
    </main>
  );
}

export default NotFound;
