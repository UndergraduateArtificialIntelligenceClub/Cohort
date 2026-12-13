import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import Avatar from "../components/Avatar";
import FriendInvite from "../components/FriendInvite";
import { IconCopy, IconQr, IconShare, IconTrophy } from "../components/Icons";
import { fromRow } from "../lib/avatar";
import {
  CONTEST,
  contestPhase,
  copyInvite,
  loadBoard,
  nextStep,
  previewAllowed,
  sampleBoard,
  shareInvite,
  type Board,
  type BoardRow,
} from "../lib/inviteContest";

// The invite contest's page (/contest), a tab while it runs and for a week after (App.tsx). What counts is decided
// in the database; see lib/inviteContest.ts. Built to make the next invite feel close: the countdown, your place and
// exactly how many more friends gets you to the next one, with sharing one tap away.

const DATES = "January 4 to February 3, 2027";

function Contest() {
  const [params] = useSearchParams();
  const phase = contestPhase();
  // ?preview=1 on a preview deploy: the live page with made-up standings
  const preview = params.get("preview") === "1" && previewAllowed();
  const [board, setBoard] = useState<Board | null>(preview ? sampleBoard() : null);
  const [error, setError] = useState("");
  const [qr, setQr] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (preview) return;
    let live = true;
    const load = () =>
      loadBoard()
        .then((b) => live && setBoard(b))
        .catch((e: Error) => live && setError(e.message));
    load();
    // Back to the tab after sharing: the board may have moved
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [preview]);

  const shown = preview ? "live" : phase;
  const over = shown === "results" || shown === "over";

  async function share() {
    setNote("");
    try {
      const how = await shareInvite();
      if (how === "copied") setNote("Link copied with a message. Paste it in your group chats.");
    } catch (e) {
      setNote((e as Error).message);
    }
  }

  async function copy() {
    try {
      await copyInvite();
      setNote("Link copied.");
    } catch (e) {
      setNote((e as Error).message);
    }
  }

  const me = board?.top.find((r) => r.me);
  const meOutside = board && board.me.place && !me;

  return (
    <main className="page contest">
      {preview && <p className="contest-preview">Preview with made-up names. The real board starts empty on January 4.</p>}

      <section className="contest-hero">
        <span className="contest-prize" aria-hidden="true">
          <IconTrophy size={18} />
        </span>
        <span className="eyebrow">Invite contest · {DATES}</span>
        <h1 className="contest-title">
          {over ? (
            <>The contest is over.</>
          ) : (
            <>
              Bring the most friends.
              <br />
              <span className="contest-title-win">Win {CONTEST.prize}.</span>
            </>
          )}
        </h1>
        {shown === "before" && <p className="contest-lede">It starts January 4. Everyone starts at 0.</p>}
        {shown === "live" && board && <Countdown endsAt={board.ends_at} />}
        {over && (
          <p className="contest-lede">
            These are the final standings. The winner gets an email at their U of A address within 7 days.
          </p>
        )}
      </section>

      {!over && (
        <section className="contest-you panel" aria-label="Your spot">
          <div className="contest-you-stats">
            <div>
              <span className="contest-big">{board?.me.invites ?? 0}</span>
              <span className="muted">{board?.me.invites === 1 ? "friend joined" : "friends joined"}</span>
            </div>
            <div>
              <span className="contest-big">{board?.me.place ? `#${board.me.place}` : "–"}</span>
              <span className="muted">{board ? `of ${Math.max(board.inviters, 1)} ${Math.max(board.inviters, 1) === 1 ? "inviter" : "inviters"}` : "your place"}</span>
            </div>
          </div>
          {board && <p className="contest-next">{nextStep(board)}</p>}
          {board && board.me.waiting > 0 && (
            <p className="contest-waiting">
              {board.me.waiting} {board.me.waiting === 1 ? "friend has" : "friends have"} joined but not added a course
              yet. They count once they do, so nudge them.
            </p>
          )}
          <div className="contest-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={share} disabled={preview}>
              <IconShare size={18} />
              Share your invite link
            </button>
            <button type="button" className="btn" onClick={copy} disabled={preview}>
              <IconCopy size={16} />
              Copy link
            </button>
            <button type="button" className="btn" onClick={() => setQr(true)} disabled={preview}>
              <IconQr size={16} />
              Show QR
            </button>
          </div>
          {note && (
            <p className="muted text-sm" role="status">
              {note}
            </p>
          )}
        </section>
      )}

      <section className="contest-board" aria-labelledby="board-title">
        <div className="rw-section-head">
          <h2 id="board-title" className="rw-section-title">
            Leaderboard
          </h2>
          {board && board.inviters > 0 && <span className="eyebrow">Top 10</span>}
        </div>
        {error && <p className="error-text">{error}</p>}
        {!board && !error && <div className="skel" style={{ height: 240 }} />}
        {board && board.top.length === 0 && (
          <p className="contest-empty muted">
            {shown === "before" ? "Nobody's on the board yet. It opens January 4." : "Nobody's on the board yet. First invite takes #1."}
          </p>
        )}
        {board && board.top.length > 0 && (
          <ol className="contest-list">
            {board.top.map((row) => (
              <BoardItem key={row.place} row={row} />
            ))}
            {meOutside && (
              <>
                <li className="contest-gap" aria-hidden="true">
                  ···
                </li>
                <BoardItem row={{ place: board.me.place!, name: "You", emoji: null, color: null, invites: board.me.invites, me: true }} />
              </>
            )}
          </ol>
        )}
      </section>

      <section className="contest-how" aria-labelledby="how-title">
        <h2 id="how-title" className="rw-section-title">
          How a friend counts
        </h2>
        <ol className="contest-steps">
          <li>
            <b>Send your link.</b> Share it, or let them scan your QR code.
          </li>
          <li>
            <b>They sign up</b> with their @ualberta.ca email and tap Connect on your invite.
          </li>
          <li>
            <b>They add their first course.</b> That's when they count for you.
          </li>
        </ol>
      </section>

      <details className="contest-rules">
        <summary>Contest rules</summary>
        <ul>
          <li>
            Runs from 12:00 AM January 4, 2027 to 11:59 PM February 3, 2027, Edmonton time. Invites from before it starts
            don't count.
          </li>
          <li>
            Open to University of Alberta students with a Cohort account. The Cohort team can't win. No purchase is
            needed; Cohort is free.
          </li>
          <li>
            A friend counts for you when they make a new Cohort account during the contest, connect through your invite
            link, and add their first course before it ends. Each person counts once, for the first invite link they
            accept. People who already had an account don't count.
          </li>
          <li>The most friends wins. In a tie, whoever got to that number first wins.</li>
          <li>
            Prize: one {CONTEST.prize}, for the person in first place. The team emails the winner at their U of A
            address within 7 days after the contest ends. If they don't reply within 14 days, it goes to second place.
          </li>
          <li>
            Accounts made only to be counted, or anything else that games the contest, can be removed from the board.
            Not sponsored or endorsed by Apple or the University of Alberta.
          </li>
        </ul>
      </details>

      {qr && <FriendInvite onClose={() => setQr(false)} />}
    </main>
  );
}

function BoardItem({ row }: { row: BoardRow }) {
  return (
    <li className={`contest-row${row.me ? " is-me" : ""}${row.place <= 3 ? ` is-top is-${row.place}` : ""}`}>
      <span className="contest-place">{row.place}</span>
      <Avatar name={row.name} look={fromRow({ avatar_emoji: row.emoji, avatar_color: row.color, avatar_photo: null })} />
      <span className="contest-name">
        {row.name}
        {row.me && row.name !== "You" && <span className="muted"> (you)</span>}
      </span>
      <span className="contest-count">
        {row.invites}
        <span className="sr-only"> friends</span>
      </span>
    </li>
  );
}

// Days, hours, minutes and seconds to the end, ticking
function Countdown({ endsAt }: { endsAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const ms = Math.max(0, new Date(endsAt).getTime() - now);
  const parts = [
    { n: Math.floor(ms / 86400000), label: "days" },
    { n: Math.floor((ms % 86400000) / 3600000), label: "hrs" },
    { n: Math.floor((ms % 3600000) / 60000), label: "min" },
    { n: Math.floor((ms % 60000) / 1000), label: "sec" },
  ];
  return (
    <div className="contest-countdown" role="timer" aria-label={`${parts[0].n} days and ${parts[1].n} hours left`}>
      {parts.map((p) => (
        <span key={p.label}>
          <b>{String(p.n).padStart(2, "0")}</b>
          <small>{p.label}</small>
        </span>
      ))}
    </div>
  );
}

export default Contest;
