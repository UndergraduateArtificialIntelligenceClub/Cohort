import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useMe } from "../lib/avatar";
import { BADGES, loadBadges, useMemberNumber, type Badge } from "../lib/coins";
import { flairOf, pinBadges, useLook } from "../lib/shop";
import Avatar from "./Avatar";
import { BadgeMark, FlairName, Framed, PinnedBadges } from "./Flair";
import { IconArrowRight, IconCheck, IconPencil } from "./Icons";
import NameEditor from "./NameEditor";
import Sheet from "./Sheet";

// "Your profile" on Manage account: how classmates see you in a chat (your picture with its frame, your name in
// its color and font, your title and pinned badges), with a way to change your name and which badges are pinned. The full badge
// grid and the shop stay in the Locker; this links there.
export default function ProfileCard() {
  const me = useMe();
  const look = useLook();
  const number = useMemberNumber();
  const [badges, setBadges] = useState<Badge[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [naming, setNaming] = useState(false);

  useEffect(() => {
    let live = true;
    loadBadges()
      .then((b) => live && setBadges(b))
      .catch(() => live && setBadges([]));
    return () => {
      live = false;
    };
  }, []);

  const flair = flairOf(look);
  const name = me?.name ?? "You";
  const earned = (badges ?? []).filter((b) => b.earned_at);

  return (
    <section className="panel profile-card looks-live p-5" aria-labelledby="profile-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="profile-title" className="section-title">
          Your profile
        </h2>
        <span className="eyebrow">How classmates see you</span>
      </div>

      <div className="profile-card-body">
        <Framed frame={flair.frame}>
          <Avatar name={name} look={me?.look} size="xl" />
        </Framed>
        <div className="min-w-0">
          <div className="flex items-start gap-1.5">
            <div className="min-w-0 text-xl font-bold tracking-tight">
              <FlairName name={name} flair={flair} withTitle />
            </div>
            <button
              type="button"
              className="icon-btn -mt-0.5 shrink-0"
              aria-label="Change your name"
              title="Change your name"
              disabled={!me}
              onClick={() => setNaming(true)}
            >
              <IconPencil size={15} />
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {flair.badges.length > 0 ? (
              <PinnedBadges badges={flair.badges} size={28} number={number} />
            ) : (
              <span className="muted text-sm">{earned.length > 0 ? "No badges pinned" : "No badges yet"}</span>
            )}
            {earned.length > 0 && (
              <button type="button" className="btn btn-sm btn-quiet" onClick={() => setChoosing(true)}>
                {flair.badges.length > 0 ? "Change" : "Pin badges"}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Link to="/locker?tab=shop" className="btn btn-sm">
          Edit your look <IconArrowRight size={14} />
        </Link>
        <Link to="/locker?tab=badges" className="btn btn-sm btn-quiet">
          All badges
        </Link>
      </div>
      <p className="muted mt-3 text-xs">
        People you share a chat with see your frame, name color, font, title and pinned badges. Your theme and confetti are
        only for you.
      </p>

      {naming && <NameEditor onClose={() => setNaming(false)} />}
      {choosing && <PinBadges earned={earned} pinned={flair.badges} number={number} onClose={() => setChoosing(false)} />}
    </section>
  );
}

// Pick up to 3 earned badges to show on your profile
function PinBadges({
  earned,
  pinned,
  number,
  onClose,
}: {
  earned: Badge[];
  pinned: string[];
  number: number | null;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<string[]>(pinned);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const toggle = (badge: string) =>
    setPicked((p) => (p.includes(badge) ? p.filter((b) => b !== badge) : p.length >= 3 ? p : [...p, badge]));

  return (
    <Sheet title="Pin badges" onClose={busy ? () => {} : onClose}>
      <p className="muted mb-3 text-sm">Pick up to 3. They show next to your name in chats and on your profile.</p>
      <div className="pin-grid">
        {earned.map((b) => {
          const on = picked.includes(b.badge);
          return (
            <button
              key={b.badge}
              type="button"
              className={`pin-option${on ? " is-on" : ""}`}
              aria-pressed={on}
              disabled={!on && picked.length >= 3}
              onClick={() => toggle(b.badge)}
            >
              <BadgeMark badge={b.badge} size={44} number={number} />
              <span className="text-sm font-semibold">{BADGES[b.badge].name}</span>
              {on && (
                <span className="pin-check" aria-hidden="true">
                  <IconCheck size={12} />
                </span>
              )}
            </button>
          );
        })}
      </div>
      {error && <p className="error-text mt-2">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              await pinBadges(picked);
              onClose();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Save
        </button>
      </div>
    </Sheet>
  );
}
