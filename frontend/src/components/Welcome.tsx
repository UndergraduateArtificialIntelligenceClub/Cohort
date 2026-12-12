import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import type { User } from "@supabase/supabase-js";
import { APP_NAME } from "../lib/config";
import { BADGES, loadMemberNumber, syncRewards, type BadgeKey } from "../lib/coins";
import { AURA_COLORS, burstConfetti } from "../lib/confetti";
import { useMe } from "../lib/avatar";
import { startTour } from "../lib/tour";
import { markWelcomed } from "../lib/welcome";
import { useDialog } from "../lib/useDialog";
import { BadgeMark } from "./Flair";
import { IconArrowRight, Logo } from "./Icons";

// The welcome card for a new account: hello (with the First 100 / First 500 badge if they got one; never their
// member number, by the team's choice), then "Show me around" starts the guided tour (components/Tour.tsx), which
// shows each page in turn and ends at the first upload. Shown once, to accounts made in the last 14 days, the first
// time they open the app after agreeing to the Terms. Remembered in the account (user_metadata.welcomed_at) once
// the tour ends or they skip, so a second phone doesn't show it again, and on this device in case saving that
// fails. It never asks for notifications: Cohort asks only twice, after the first upload and the first study buddy
// search (lib/notifications.ts).

function Welcome({ user }: { user: User }) {
  const [open, setOpen] = useState(true);
  // Not over an invite link's page: someone who just signed up from a friend's link presses Connect first
  const onInvite = useLocation().pathname.startsWith("/i/");
  if (!open || onInvite) return null;
  return <WelcomeCard user={user} onDone={() => setOpen(false)} />;
}

function WelcomeCard({ user, onDone }: { user: User; onDone: () => void }) {
  const me = useMe();
  const [founding, setFounding] = useState<BadgeKey | null>(null);

  // Which founding badge, if any, handed out now so it's there when they look in the Locker
  useEffect(() => {
    let live = true;
    loadMemberNumber().then((n) => {
      if (!live || n === null) return;
      if (n <= 500) {
        setFounding(n <= 100 ? "first-100" : "first-500");
        syncRewards().catch(() => {});
      }
    });
    return () => {
      live = false;
    };
  }, []);

  function skip() {
    markWelcomed(user);
    onDone();
  }

  // Remembered as seen when the tour ends, so closing the app halfway shows it again next time
  function showMe() {
    onDone();
    startTour();
  }

  const { ref, backdrop } = useDialog({ onEscape: skip, onBackdrop: () => {} });

  const name = me?.name && me.name !== "Classmate" ? me.name : "";

  // A little celebration for a founding badge, once the hello is up
  useEffect(() => {
    if (!founding) return;
    const id = setTimeout(() => burstConfetti(window.innerWidth / 2, window.innerHeight * 0.32, AURA_COLORS, { count: 70 }), 350);
    return () => clearTimeout(id);
  }, [founding]);

  return createPortal(
    <div className="overlay welcome-overlay" {...backdrop}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Welcome to ${APP_NAME}`} className="welcome">
        <div className="welcome-step">
          <div className="welcome-art-wrap">
            {founding ? (
              <div className="welcome-badge looks-live">
                <BadgeMark badge={founding} size={96} />
              </div>
            ) : (
              <div className="welcome-logo">
                <Logo size={64} />
              </div>
            )}
          </div>
          <h2 className="welcome-title">
            Welcome to {APP_NAME}
            {name ? `, ${name}` : ""}.
          </h2>
          <p className="welcome-body">
            {founding ? (
              <>
                You're one of the {founding === "first-100" ? "first 100" : "first 500"} people on Cohort, and that
                comes with the <b>{BADGES[founding].name}</b> badge. Nobody who joins later can get it.{" "}
              </>
            ) : null}
            Here's where everything is. It takes 20 seconds.
          </p>
        </div>

        <div className="welcome-actions">
          <button type="button" className="btn btn-primary btn-lg btn-block" onClick={showMe} autoFocus>
            Show me around
            <IconArrowRight size={18} />
          </button>
          <button type="button" className="btn btn-quiet btn-block" onClick={skip}>
            Skip
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default Welcome;
