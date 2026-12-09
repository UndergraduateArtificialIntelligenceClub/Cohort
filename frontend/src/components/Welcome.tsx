import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router";
import type { User } from "@supabase/supabase-js";
import { APP_NAME } from "../lib/config";
import { BADGES, loadMemberNumber, syncRewards, type BadgeKey } from "../lib/coins";
import { AURA_COLORS, burstConfetti } from "../lib/confetti";
import { useMe } from "../lib/avatar";
import { markWelcomed } from "../lib/welcome";
import { useDialog } from "../lib/useDialog";
import { BadgeMark } from "./Flair";
import { IconArrowRight, IconCheck, Logo } from "./Icons";

// The welcome tour for a new account: hello with your member number (and the First 100 / First 500 badge if you
// got one), what Cohort does in three screens, then one thing to do first: upload a syllabus. Shown once, to
// accounts made in the last 14 days, the first time they open the app after agreeing to the Terms. Remembered in
// the account (user_metadata.welcomed_at), so a second phone doesn't show it again, and on this device in case
// saving that fails. Skip (or Escape) ends it at any point. It never asks for notifications: Cohort asks only
// twice, after the first upload and the first study buddy search (lib/notifications.ts).

type Step = { key: string; art: ReactNode; title: ReactNode; body: ReactNode };

function Welcome({ user }: { user: User }) {
  const [open, setOpen] = useState(true);
  // Not over an invite link's page: someone who just signed up from a friend's link presses Connect first
  const onInvite = useLocation().pathname.startsWith("/i/");
  if (!open || onInvite) return null;
  return <WelcomeCard user={user} onDone={() => setOpen(false)} />;
}

function WelcomeCard({ user, onDone }: { user: User; onDone: () => void }) {
  const navigate = useNavigate();
  const me = useMe();
  const [step, setStep] = useState(0);
  const [number, setNumber] = useState<number | null>(null);
  const [founding, setFounding] = useState<BadgeKey | null>(null);

  // The member number, and the founding badge handed out now so it's there when they look in the Locker
  useEffect(() => {
    let live = true;
    loadMemberNumber().then((n) => {
      if (!live || n === null) return;
      setNumber(n);
      if (n <= 500) {
        setFounding(n <= 100 ? "first-100" : "first-500");
        syncRewards().catch(() => {});
      }
    });
    return () => {
      live = false;
    };
  }, []);

  function finish(to?: string) {
    markWelcomed(user);
    onDone();
    if (to) navigate(to);
  }

  const { ref, backdrop } = useDialog({ onEscape: () => finish(), onBackdrop: () => {} });

  const name = me?.name && me.name !== "Classmate" ? me.name : "";
  const steps: Step[] = [
    {
      key: "hello",
      art: founding ? (
        <div className="welcome-badge looks-live">
          <BadgeMark badge={founding} size={96} />
        </div>
      ) : (
        <div className="welcome-logo">
          <Logo size={64} />
        </div>
      ),
      title: <>Welcome to {APP_NAME}{name ? `, ${name}` : ""}.</>,
      body: number ? (
        founding ? (
          <>
            You're member <b>#{number}</b>. That makes you one of the {founding === "first-100" ? "first 100" : "first 500"}, and
            it comes with the <b>{BADGES[founding].name}</b> badge. Nobody who joins later can get it.
          </>
        ) : (
          <>
            You're member <b>#{number}</b>. Here's what Cohort does, in under a minute.
          </>
        )
      ) : (
        <>Here's what Cohort does, in under a minute.</>
      ),
    },
    {
      key: "calendar",
      art: (
        <div className="welcome-art welcome-cal" aria-hidden="true">
          <div className="welcome-doc">
            <i />
            <i />
            <i />
            <i />
          </div>
          <IconArrowRight size={22} />
          <div className="welcome-grid">
            {Array.from({ length: 21 }, (_, i) => (
              <span key={i} className={[4, 9, 11, 16, 19].includes(i) ? `has-dot dot-${i % 3}` : ""} style={{ animationDelay: `${120 + i * 25}ms` }} />
            ))}
          </div>
        </div>
      ),
      title: <>Every deadline, on one calendar.</>,
      body: (
        <>
          Upload a syllabus and Cohort finds every due date and exam. You check them once, and they're on your calendar
          with reminders the day before.
        </>
      ),
    },
    {
      key: "classmates",
      art: (
        <div className="welcome-art welcome-chat" aria-hidden="true">
          <div className="welcome-bubble">anyone starting the lab tonight?</div>
          <div className="welcome-bubble is-mine">yes, library at 7?</div>
          <div className="welcome-bubble">bet</div>
        </div>
      ),
      title: <>Find people in your classes.</>,
      body: (
        <>
          Match with a study buddy in any of your courses, start a group chat, or add friends with your invite link.
          Only first names show, and you can block anyone.
        </>
      ),
    },
    {
      key: "locker",
      art: (
        <div className="welcome-art welcome-coins" aria-hidden="true">
          <span className="welcome-tick">
            <IconCheck size={26} />
          </span>
          <span className="coin coin-lg" />
          <span className="welcome-streak">🔥 5</span>
        </div>
      ),
      title: <>Get paid for being on time.</>,
      body: (
        <>
          Tick things off on time to earn coins and keep your streak going. Spend coins in the Locker on themes,
          frames and fonts, and collect badges along the way.
        </>
      ),
    },
    {
      key: "start",
      art: (
        <div className="welcome-art welcome-start" aria-hidden="true">
          <span className="welcome-pdf">PDF</span>
        </div>
      ),
      title: <>Start with one syllabus.</>,
      body: <>It takes about a minute, and the rest of Cohort fills in from there: your calendar, your courses and your classmates.</>,
    },
  ];
  const last = step === steps.length - 1;
  const current = steps[step];

  // A little celebration for a founding badge, once the hello is up
  useEffect(() => {
    if (founding && step === 0) {
      const id = setTimeout(() => burstConfetti(window.innerWidth / 2, window.innerHeight * 0.32, AURA_COLORS, { count: 70 }), 350);
      return () => clearTimeout(id);
    }
  }, [founding, step]);

  return createPortal(
    <div className="overlay welcome-overlay" {...backdrop}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Welcome to ${APP_NAME}`} className="welcome">
        <div className="welcome-top">
          <div className="welcome-progress" aria-hidden="true">
            {steps.map((s, i) => (
              <span key={s.key} className={i <= step ? "is-done" : ""} />
            ))}
          </div>
          {!last && (
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => finish()}>
              Skip
            </button>
          )}
        </div>

        <div key={current.key} className="welcome-step">
          <div className="welcome-art-wrap">{current.art}</div>
          <h2 className="welcome-title">{current.title}</h2>
          <p className="welcome-body">{current.body}</p>
        </div>

        <div className="welcome-actions">
          {last ? (
            <>
              <button type="button" className="btn btn-primary btn-lg btn-block" onClick={() => finish("/upload")} autoFocus>
                Upload my first syllabus
              </button>
              <button type="button" className="btn btn-quiet btn-block" onClick={() => finish()}>
                Look around first
              </button>
            </>
          ) : (
            <>
              {step > 0 && (
                <button type="button" className="btn" onClick={() => setStep(step - 1)}>
                  Back
                </button>
              )}
              <button type="button" className="btn btn-primary btn-lg welcome-next" onClick={() => setStep(step + 1)} autoFocus>
                {step === 0 ? "Show me" : "Next"}
                <IconArrowRight size={18} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default Welcome;
