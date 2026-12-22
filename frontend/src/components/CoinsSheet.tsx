import { useEffect, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import {
  BADGES,
  COIN_FINE_PRINT,
  COIN_RULES,
  QUESTS,
  STARTER_QUESTS,
  claimQuest,
  claimStarterQuest,
  ledgerLabel,
  loadLedger,
  loadQuests,
  loadStarterQuests,
  questsResetIn,
  syncRewards,
  useCoins,
  type LedgerRow,
  type Quest,
  type StarterQuest,
} from "../lib/coins";
import { closeCoins, openCoins, type CoinsView } from "../lib/coinsSheet";
import { CONFETTI_COLORS, burstFrom } from "../lib/confetti";
import { todayISO } from "../lib/planner";
import { Coin } from "./Flair";
import { IconArrowRight, IconCheck, IconChevronLeft } from "./Icons";
import Sheet from "./Sheet";

// The Coins sheet, opened by the coin pill in the top bar (components/CoinPill.tsx) from any page: your balance, the
// starter quests while you have some, this week's quests with their Claim buttons, how coins are earned, your coin
// history, and the way into the shop. Earning and spending live with the coins, so quests are one tap away instead
// of a tab switch; the pill carries the dot when one is ready to claim. Everything that pays is decided by the
// database (lib/coins.ts); this only shows it and claims.

function CoinsSheet({ view }: { view: CoinsView }) {
  const coins = useCoins();
  const navigate = useNavigate();
  const [quests, setQuests] = useState<Quest[] | null>(null);
  const [starters, setStarters] = useState<StarterQuest[] | null>(null);
  const [ledger, setLedger] = useState<LedgerRow[] | null>(null);
  const [showEarn, setShowEarn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Badges a claim just earned, said here; they're in the Locker
  const [newBadges, setNewBadges] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    loadQuests()
      .then((q) => live && setQuests(q))
      .catch(() => {
        if (!live) return;
        setQuests([]);
        setFailed(true);
      });
    // Before the starter quests migration has run there are none, and the section stays hidden
    loadStarterQuests()
      .then((q) => live && setStarters(q))
      .catch(() => live && setStarters([]));
    return () => {
      live = false;
    };
  }, []);

  // Fresh each time the history opens, so it includes what just paid
  useEffect(() => {
    if (view !== "history") return;
    let live = true;
    loadLedger()
      .then((l) => live && setLedger(l))
      .catch(() => live && setLedger([]));
    return () => {
      live = false;
    };
  }, [view]);

  // A quest's Go, the shop: leave the sheet for that page
  const go = (to: string) => {
    closeCoins();
    navigate(to);
  };

  async function run(key: string, work: () => Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // A claim might complete a badge (Questor, after 10 quests)
  const checkBadges = () =>
    syncRewards()
      .then((earned) => earned.length && setNewBadges((b) => [...b, ...earned]))
      .catch(() => {});

  // Claiming is the payoff, so it gets a burst from the button
  const claim = (q: Quest, from: HTMLElement) =>
    run(`quest-${q.key}`, async () => {
      await claimQuest(q.key);
      burstFrom(from, CONFETTI_COLORS);
      setQuests((current) => current?.map((x) => (x.key === q.key ? { ...x, claimed: true } : x)) ?? null);
      checkBadges();
    });

  const claimStarter = (q: StarterQuest, from: HTMLElement) =>
    run(`starter-${q.key}`, async () => {
      await claimStarterQuest(q.key);
      burstFrom(from, CONFETTI_COLORS, { count: 16 });
      setStarters((current) => current?.map((x) => (x.key === q.key ? { ...x, claimed: true } : x)) ?? null);
      checkBadges();
    });

  if (view === "history") {
    return (
      <Sheet title="Coin history" onClose={closeCoins}>
        <button type="button" className="btn btn-quiet btn-sm coins-back" onClick={() => openCoins("quests")}>
          <IconChevronLeft size={16} /> Coins
        </button>
        {ledger === null ? (
          <div className="skel" style={{ height: 120 }} />
        ) : ledger.length === 0 ? (
          <p className="muted">Nothing yet. Tick a deadline on time to earn your first coins.</p>
        ) : (
          <ul className="ledger max-h-[60dvh] overflow-y-auto">
            {ledger.map((row) => (
              <li key={row.id}>
                <span>
                  {ledgerLabel(row)}
                  <span className="muted block text-xs">
                    {new Date(row.created_at).toLocaleDateString("en-CA", { month: "short", day: "numeric" })}
                  </span>
                </span>
                <span className={row.amount > 0 ? "plus" : "minus"}>
                  {row.amount > 0 ? "+" : ""}
                  {row.amount}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="muted mt-3 text-xs">Your last 30. Unticking or deleting a deadline takes back what it paid.</p>
      </Sheet>
    );
  }

  const today = todayISO();
  const resetIn = quests?.[0] ? questsResetIn(quests[0].week_start, today) : null;
  const openStarters = starters?.some((q) => !q.claimed) ? starters : null;

  return (
    <Sheet title="Coins" showTitle={false} onClose={closeCoins}>
      <div className="coins-head">
        <div>
          <span className="eyebrow">Your coins</span>
          <div className="coins-balance">
            <Coin large />
            <span className="tabular">{coins === null ? "—" : coins.toLocaleString()}</span>
          </div>
        </div>
        <div className="coins-head-actions">
          <button type="button" className="btn btn-sm btn-quiet" onClick={() => openCoins("history")}>
            History
          </button>
          <button type="button" className="btn btn-sm btn-quiet" aria-expanded={showEarn} onClick={() => setShowEarn((v) => !v)}>
            How to earn <span aria-hidden="true">{showEarn ? "−" : "+"}</span>
          </button>
        </div>
      </div>

      {showEarn && (
        <div className="coins-earn" aria-label="How to earn coins">
          {COIN_RULES.map((rule) => (
            <div key={rule.label}>
              <span>{rule.label}</span>
              <b>{rule.coins}</b>
            </div>
          ))}
          <p>Coins come from staying on top of school. They can't be bought with money. {COIN_FINE_PRINT}</p>
        </div>
      )}

      {error && (
        <p className="notice notice-error mt-3" role="alert">
          {error}
        </p>
      )}
      {newBadges.map((badge) => (
        <p key={badge} className="notice notice-info mt-3">
          New badge: {BADGES[badge as keyof typeof BADGES]?.name ?? badge}. It's in your Locker.
        </p>
      ))}

      {openStarters && (
        <section className="coins-section" aria-labelledby="coins-starter">
          <h3 id="coins-starter" className="coins-section-title">
            Getting started <span>{openStarters.filter((q) => q.claimed).length}/{openStarters.length} done</span>
          </h3>
          <ol className="coins-list">
            {openStarters.map((q, i) => {
              const meta = STARTER_QUESTS[q.key];
              const done = q.progress >= q.goal;
              return (
                <QuestRow
                  key={q.key}
                  index={i}
                  title={meta.title}
                  hint={meta.hint}
                  reward={q.reward}
                  // Only "Add all your courses" counts past 1 ("2/5")
                  progress={q.goal > 1 ? `${Math.min(q.progress, q.goal)}/${q.goal}` : undefined}
                  share={q.goal > 1 ? Math.min(1, q.progress / q.goal) : undefined}
                  done={done}
                  claimed={q.claimed}
                  busy={busy !== null}
                  onClaim={(el) => claimStarter(q, el)}
                  onGo={() => go(meta.to)}
                />
              );
            })}
          </ol>
        </section>
      )}

      <section className="coins-section" aria-labelledby="coins-week">
        <h3 id="coins-week" className="coins-section-title">
          This week
          {resetIn !== null && <span>{resetIn === 1 ? "new ones tomorrow" : `resets in ${resetIn} days`}</span>}
        </h3>
        {failed ? (
          <p className="muted text-sm">Quests aren't switched on for this site yet. Check back soon.</p>
        ) : quests === null ? (
          <div className="skel" style={{ height: 150 }} />
        ) : (
          <ol className="coins-list">
            {quests.map((q, i) => {
              const meta = QUESTS[q.key];
              return (
                <QuestRow
                  key={q.key}
                  index={i}
                  title={meta.title}
                  hint={meta.hint}
                  reward={q.reward}
                  progress={`${Math.min(q.progress, q.goal)}/${q.goal}`}
                  share={q.goal ? Math.min(1, q.progress / q.goal) : 0}
                  done={q.progress >= q.goal}
                  claimed={q.claimed}
                  busy={busy !== null}
                  onClaim={(el) => claim(q, el)}
                  onGo={() => go(meta.to)}
                />
              );
            })}
          </ol>
        )}
        {quests && quests.length > 0 && quests.every((q) => q.claimed) && (
          <p className="quests-all-done">
            <IconCheck size={15} /> All three done this week. New ones arrive Monday.
          </p>
        )}
      </section>

      <button type="button" className="btn btn-primary btn-block coins-shop" onClick={() => go("/shop")}>
        Spend in the shop <IconArrowRight size={16} />
      </button>
    </Sheet>
  );
}

// One quest: a check that fills when it's done, what to do, and Claim once it's done (or Go to where it's done)
function QuestRow(props: {
  index: number;
  title: string;
  hint: string;
  reward: number;
  progress?: string;
  share?: number;
  done: boolean;
  claimed: boolean;
  busy: boolean;
  onClaim: (from: HTMLElement) => void;
  onGo: () => void;
}) {
  const { index, title, hint, reward, progress, share, done, claimed, busy, onClaim, onGo } = props;
  return (
    <li className={`starter${claimed ? " is-claimed" : done ? " is-done" : ""}`} style={{ "--i": index } as CSSProperties}>
      <span className="starter-check" aria-hidden="true">
        {(done || claimed) && <IconCheck size={14} />}
      </span>
      <div className="min-w-0 flex-1">
        <h4 className="starter-title">{title}</h4>
        {!claimed && !done && <p className="quest-hint">{hint}</p>}
        {progress && !claimed && !done && (
          <span className="coins-progress">
            <span className="quest-bar" aria-hidden="true">
              <i style={{ width: `${(share ?? 0) * 100}%` }} />
            </span>
            {progress}
          </span>
        )}
      </div>
      {claimed ? (
        <span className="text-sm text-accent">Claimed</span>
      ) : done ? (
        <button type="button" className="btn btn-primary btn-sm coins-claim" disabled={busy} onClick={(e) => onClaim(e.currentTarget)}>
          Claim {reward}
        </button>
      ) : (
        <button type="button" className="btn btn-sm" aria-label={`${title}: go`} onClick={onGo}>
          <span className="quest-reward">
            <Coin />+{reward}
          </span>
          <IconArrowRight size={14} />
        </button>
      )}
    </li>
  );
}

export default CoinsSheet;
