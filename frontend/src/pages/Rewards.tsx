import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import {
  BADGES,
  badgeMeta,
  loadMemberNumber,
  COIN_FINE_PRINT,
  COIN_RULES,
  QUESTS,
  STARTER_QUESTS,
  claimQuest,
  claimStarterQuest,
  ledgerLabel,
  loadBadges,
  loadLedger,
  loadQuests,
  loadStarterQuests,
  questsResetIn,
  syncRewards,
  useCoins,
  useQuestsReady,
  type Badge,
  type BadgeKey,
  type LedgerRow,
  type Quest,
  type StarterQuest,
} from "../lib/coins";
import { useMe } from "../lib/avatar";
import { todayISO } from "../lib/planner";
import {
  DROPS,
  ITEMS,
  KINDS,
  RARITIES,
  RARITY_LABEL,
  buyItem,
  endTryOn,
  equipItem,
  flairOf,
  fontStyle,
  itemById,
  loadFont,
  loadShop,
  pinBadges,
  saleOf,
  timeLeft,
  tryOn,
  preloadSkin,
  useLook,
  useTrying,
  type DropId,
  type Item,
  type ItemKind,
  type Look,
  type Price,
  type Rarity,
} from "../lib/shop";
import { CONFETTI_COLORS, burstFrom } from "../lib/confetti";
import Avatar from "../components/Avatar";
import { BadgeMark, Coin, FlairName, Framed, PinnedBadges } from "../components/Flair";
import Glider from "../components/Glider";
import Sheet from "../components/Sheet";
import { IconArrowRight, IconCheck, IconClock, IconLock, IconPin } from "../components/Icons";
// Each theme's shop card and the drop banners, loaded with this page only
import "./shop-looks.css";

// Rewards (Cohort 2): coins, this week's quests, badges, and the shop. Everything that pays is decided by the
// database (lib/coins.ts); this page shows it and lets people claim, buy, wear and pin.

type RewardsTab = "quests" | "shop" | "badges";
const TABS: { tab: RewardsTab; label: string }[] = [
  { tab: "quests", label: "Quests" },
  { tab: "shop", label: "Shop" },
  { tab: "badges", label: "Badges" },
];

function Rewards() {
  const coins = useCoins();
  const questsReady = useQuestsReady();
  const [params, setParams] = useSearchParams();
  // Set when the secret was just found in search: check badges again, even if the Locker was already open
  const secretFound = (useLocation().state as { secretFound?: number } | null)?.secretFound;
  // Quests first: they change every week, so they're the reason to come back
  const tab: RewardsTab = TABS.some((t) => t.tab === params.get("tab")) ? (params.get("tab") as RewardsTab) : "quests";
  const [showEarn, setShowEarn] = useState(false);
  // Coin history: out of the way, but there for "where did my coins go?" (unticking takes them back)
  // (search's "Coin history" opens it with ?history=1)
  const [showHistory, setShowHistory] = useState(() => params.get("history") === "1");
  const wantsHistory = params.get("history") === "1";
  const [historyAsked, setHistoryAsked] = useState(wantsHistory);
  if (wantsHistory !== historyAsked) {
    setHistoryAsked(wantsHistory);
    if (wantsHistory) setShowHistory(true);
  }
  const look = useLook();
  const trying = useTrying();
  const me = useMe();
  const [quests, setQuests] = useState<Quest[] | null>(null);
  const [starters, setStarters] = useState<StarterQuest[] | null>(null);
  // The last starter quest claimed: "finishing" (every check pops in turn and some confetti), then "leaving" (the
  // section fades and folds away), then gone
  const [startersEnd, setStartersEnd] = useState<"finishing" | "leaving" | null>(null);
  const starterBox = useRef<HTMLElement>(null);
  const [badges, setBadges] = useState<Badge[] | null>(null);
  const [newBadges, setNewBadges] = useState<Set<string>>(new Set());
  // #37: said on the First 100 / First 500 badge
  const [memberNumber, setMemberNumber] = useState<number | null>(null);
  const [shop, setShop] = useState<{ prices: Price[]; owned: Set<string> } | null>(null);
  const [ledger, setLedger] = useState<LedgerRow[] | null>(null);
  // Which part of the shop, kept in the address (?kind=theme) so the account menu's theme picker can open Themes.
  // null until picked: a live drop's tab if there is one, otherwise Themes.
  const kindParam = params.get("kind");
  const pickedKind: ItemKind | "drops" | null =
    kindParam === "drops" || KINDS.some((k) => k.kind === kindParam) ? (kindParam as ItemKind | "drops") : null;
  const setKind = (next: ItemKind | "drops") => setParams({ tab: "shop", kind: next }, { replace: true });
  // When the page opened, for drop windows (a drop that ends while the page is open still shows until it's reopened;
  // buying it then is refused by the database)
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [setupNeeded, setSetupNeeded] = useState(false);

  useEffect(() => {
    let live = true;
    // New badges first, so the list below already has them
    syncRewards()
      .then((earned) => live && setNewBadges(new Set(earned)))
      .catch((e: Error) => {
        // The coins migration hasn't run on this database yet
        if (live && /function|schema cache|does not exist/i.test(e.message)) setSetupNeeded(true);
      })
      .finally(() => {
        if (!live) return;
        loadQuests().then((q) => live && setQuests(q)).catch(() => live && setQuests([]));
        // Before the starter quests migration has run there are none, and the section stays hidden
        loadStarterQuests().then((q) => live && setStarters(q)).catch(() => live && setStarters([]));
        loadBadges().then((b) => live && setBadges(b)).catch(() => live && setBadges([]));
        loadMemberNumber().then((n) => live && setMemberNumber(n));
        loadShop().then((s) => live && setShop(s)).catch(() => {});
        loadLedger().then((l) => live && setLedger(l)).catch(() => {});
      });
    return () => {
      live = false;
    };
  }, [secretFound]);

  // Whatever is being tried on comes off when the Shop tab is left, or the page is
  useEffect(() => {
    if (tab !== "shop") endTryOn();
  }, [tab]);
  useEffect(() => endTryOn, []);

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

  // Claiming is the payoff, so it gets a burst from the button (the last starter quest gets the bigger finish)
  const claimStarter = (q: StarterQuest, from: HTMLElement) =>
    run(`starter-${q.key}`, async () => {
      await claimStarterQuest(q.key);
      const next = starters?.map((x) => (x.key === q.key ? { ...x, claimed: true } : x)) ?? null;
      setStarters(next);
      if (next && next.every((x) => x.claimed)) finishStarters();
      else burstFrom(from, CONFETTI_COLORS, { count: 16 });
      loadLedger().then(setLedger).catch(() => {});
    });

  // All six done: a moment to see them all ticked, then the section goes. Short, so it never holds anyone up.
  function finishStarters() {
    setStartersEnd("finishing");
    requestAnimationFrame(() => burstFrom(starterBox.current, CONFETTI_COLORS, { count: 22 }));
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    setTimeout(() => setStartersEnd("leaving"), reduce ? 600 : 1300);
    setTimeout(() => setStartersEnd(null), reduce ? 700 : 1800);
  }

  const claim = (q: Quest, from: HTMLElement) =>
    run(`quest-${q.key}`, async () => {
      await claimQuest(q.key);
      burstFrom(from, CONFETTI_COLORS);
      setQuests((current) => current?.map((x) => (x.key === q.key ? { ...x, claimed: true } : x)) ?? null);
      loadLedger().then(setLedger).catch(() => {});
      // A quest might complete a badge
      syncRewards()
        .then((earned) => {
          if (earned.length === 0) return;
          setNewBadges((s) => new Set([...s, ...earned]));
          loadBadges().then(setBadges);
        })
        .catch(() => {});
    });

  const buy = (item: Item) =>
    run(item.id, async () => {
      await buyItem(item.id);
      setShop((s) => (s ? { ...s, owned: new Set([...s.owned, item.id]) } : s));
      // Wear it straight away (it's yours now, so it's no longer just being tried)
      await equipItem(item.kind, item.id);
      if (trying?.id === item.id) endTryOn();
      loadLedger().then(setLedger).catch(() => {});
      syncRewards()
        .then((earned) => {
          if (earned.length) loadBadges().then(setBadges);
        })
        .catch(() => {});
    });

  // Confetti is tried by throwing some; everything else is put on until it's taken off or the tab is left
  const tryItem = (item: Item, from: HTMLElement) => {
    if (item.kind === "confetti") {
      burstFrom(from, CONFETTI_COLORS, { glyph: item.text ?? null });
      return;
    }
    tryOn(trying?.id === item.id ? null : item);
  };

  const wear = (item: Item, on: boolean) => run(item.id, () => equipItem(item.kind, on ? item.id : null));

  const togglePin = (badge: BadgeKey) => {
    const pinned = look?.pinned_badges ?? [];
    const next = pinned.includes(badge) ? pinned.filter((b) => b !== badge) : [...pinned, badge].slice(-3);
    return run(`pin-${badge}`, () => pinBadges(next));
  };

  if (setupNeeded) {
    return (
      <main className="page">
        <div className="page-head">
          <h1 className="page-title">Locker</h1>
        </div>
        <p className="notice notice-info">The Locker isn't switched on for this site yet. Check back soon.</p>
      </main>
    );
  }

  const earned = (badges ?? []).filter((b) => b.earned_at);
  // Until they load (or if they can't), every badge shows locked, so the page never looks empty
  const shownBadges: Badge[] =
    badges && badges.length > 0
      ? badges
      : (Object.keys(BADGES) as BadgeKey[])
          // Only the people who have these see them (my_badges())
          .filter((badge) => badge !== "first-100" && badge !== "first-500")
          .map((badge) => ({ badge, goal: 0, progress: 0, earned_at: null }));
  const today = todayISO();
  const name = me?.name ?? "You";
  const myFlair = flairOf(look);
  // What the preview card shows: my look, with whatever is being tried on in place of what I'm wearing
  const shownFlair =
    trying && (["frame", "name_color", "title", "font"] as ItemKind[]).includes(trying.kind)
      ? { ...myFlair, [trying.kind]: trying.id }
      : myFlair;

  // ---------- What the shop shows ----------
  const priceOf = (id: string) => shop?.prices.find((p) => p.id === id);
  // In this database (an item added in a migration that hasn't run yet isn't), and either for sale now or owned.
  // Before the shop loads, everything that isn't part of a drop or retired.
  const inShop = (item: Item) => {
    // The secret badge's frame: never listed to anyone who doesn't have it
    if (item.secret) return !!shop?.owned.has(item.id);
    if (!shop) return !item.drop && !item.retired;
    const price = priceOf(item.id);
    if (!price) return false;
    const sale = saleOf(price, now);
    return shop.owned.has(item.id) || sale === "always" || sale === "live";
  };
  const liveDrops = new Map<DropId, string>();
  for (const item of ITEMS) {
    const price = priceOf(item.id);
    if (item.drop && price?.sold_until && saleOf(price, now) === "live") liveDrops.set(item.drop, price.sold_until);
  }
  const kind = pickedKind ?? (liveDrops.size > 0 ? "drops" : "theme");
  const shopItems =
    kind === "drops"
      ? ITEMS.filter((i) => i.drop && liveDrops.has(i.drop))
      : ITEMS.filter((i) => i.kind === kind && inShop(i));
  // A section for each rarity, the rarest first, cheapest first inside one. Until the shop loads nobody knows an
  // item's rarity, so it's one plain grid.
  const tiers: { rarity: Rarity | null; items: Item[] }[] = shop
    ? [...RARITIES]
        .reverse()
        .map((rarity) => ({
          rarity,
          items: shopItems
            .filter((i) => priceOf(i.id)?.rarity === rarity)
            .sort((a, b) => (priceOf(a.id)?.price ?? 0) - (priceOf(b.id)?.price ?? 0)),
        }))
        .filter((t) => t.items.length > 0)
    : [{ rarity: null, items: shopItems }];
  // How to get an item a badge unlocks, said on its card and in the Try bar rather than only in a tooltip, which
  // phones never show: which badge, what earns it, and how close I am
  const badgeNote = (price: Price | undefined) => {
    const needs = price?.needs_badge as BadgeKey | null | undefined;
    if (!price || !needs || !BADGES[needs]) return null;
    const have = earned.some((b) => b.badge === needs);
    const mine = badges?.find((b) => b.badge === needs);
    const meta = BADGES[needs];
    return {
      have,
      head: price.earned_only
        ? `Free with the ${meta.name} badge`
        : have
          ? `Unlocked by your ${meta.name} badge`
          : `Needs the ${meta.name} badge`,
      how: have ? null : meta.how,
      progress: !have && mine && mine.goal > 0 ? `${Math.min(mine.progress, mine.goal)}/${mine.goal}` : null,
    };
  };
  // Earned-only items each badge comes with, for the Badges tab
  const unlocksOf = (badge: string) =>
    (shop?.prices ?? []).filter((p) => p.earned_only && p.needs_badge === badge).map((p) => itemById(p.id)).filter((i): i is Item => !!i);

  // Badges: the ones you have first (newest first), then the rest, closest to done first
  const earnedTiles = shownBadges
    .filter((b) => b.earned_at)
    .sort((a, b) => (b.earned_at ?? "").localeCompare(a.earned_at ?? ""));
  const lockedTiles = shownBadges
    .filter((b) => !b.earned_at)
    .sort((a, b) => (b.goal ? b.progress / b.goal : 0) - (a.goal ? a.progress / a.goal : 0));
  const badgeTile = (b: Badge) => {
    const meta = badgeMeta(b.badge, !!b.earned_at);
    const pinned = look?.pinned_badges.includes(b.badge) ?? false;
    return (
      <div key={b.badge} className={`badge-tile${b.earned_at ? "" : " is-locked"}${newBadges.has(b.badge) ? " badge-new" : ""}`}>
        {b.earned_at && (
          <button
            type="button"
            className="icon-btn badge-pin"
            aria-pressed={pinned}
            aria-label={pinned ? `Unpin ${meta.name}` : `Pin ${meta.name} to your profile`}
            title={pinned ? "Pinned to your profile" : "Pin to your profile"}
            disabled={busy !== null}
            onClick={() => togglePin(b.badge)}
          >
            <IconPin size={14} />
          </button>
        )}
        <BadgeMark badge={b.badge} size={64} locked={!b.earned_at} number={memberNumber} />
        <span className="name">{meta.name}</span>
        <span className="how">
          {(b.badge === "first-100" || b.badge === "first-500") && b.earned_at && memberNumber
            ? `You were #${memberNumber} to join Cohort`
            : meta.how}
        </span>
        {/* A hidden badge doesn't say what it comes with until it's earned */}
        {!(meta.hidden && !b.earned_at) && unlocksOf(b.badge).map((item) => (
          <span key={item.id} className="badge-unlocks">
            {b.earned_at ? <IconCheck size={11} /> : <IconLock size={11} />}
            {b.earned_at ? "Came with" : "Unlocks"} the {item.name} {KINDS.find((k) => k.kind === item.kind)?.label.replace(/s$/, "").toLowerCase()}
          </span>
        ))}
        {!b.earned_at && b.goal > 0 && (
          <>
            <span className="badge-bar" aria-hidden="true">
              <i style={{ width: `${Math.min(100, (b.progress / b.goal) * 100)}%` }} />
            </span>
            <span className="progress">
              {b.progress}/{b.goal}
            </span>
          </>
        )}
        {newBadges.has(b.badge) && <span className="eyebrow text-accent">New</span>}
      </div>
    );
  };

  return (
    <main className="page">
      <section className="rw-hero" aria-label="Your coins">
        <div className="rw-hero-top">
          <div>
            <span className="eyebrow">Your coins</span>
            <div className="rw-balance">
              <Coin large />
              <span className="tabular">{coins === null ? "—" : coins.toLocaleString()}</span>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="rw-earn-toggle"
              onClick={() => {
                setShowHistory(true);
                // Fresh each time it opens, so it includes what just paid
                loadLedger().then(setLedger).catch(() => {});
              }}
            >
              History
            </button>
            <button type="button" className="rw-earn-toggle" aria-expanded={showEarn} onClick={() => setShowEarn((v) => !v)}>
              How to earn <span aria-hidden="true">{showEarn ? "−" : "+"}</span>
            </button>
          </div>
        </div>
        {showEarn && (
          <div className="rw-earn" aria-label="How to earn coins">
            {COIN_RULES.map((rule) => (
              <div key={rule.label}>
                <span>{rule.label}</span>
                <b>{rule.coins}</b>
              </div>
            ))}
            <p className="px-2.5 pt-1 pb-2 text-xs text-white/60">
              Coins come from staying on top of school. They can't be bought with money. {COIN_FINE_PRINT}
            </p>
          </div>
        )}
      </section>

      {/* Quests · Shop · Badges, kept in the address (?tab=) so the coin pill and links can open one */}
      <div className="rw-tabs">
        <div className="seg" role="tablist" aria-label="Locker">
          <Glider className="seg-glider" selector='[aria-selected="true"]' />
          {TABS.map((t) => (
            <button
              key={t.tab}
              type="button"
              role="tab"
              aria-selected={tab === t.tab}
              aria-pressed={tab === t.tab}
              onClick={() => setParams({ tab: t.tab }, { replace: true })}
            >
              {t.label}
              {t.tab === "quests" && questsReady > 0 && <span className="ready-dot is-inline" aria-label={`${questsReady} ready to claim`} />}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="notice notice-error mt-4" role="alert">
          {error}
        </p>
      )}

      {tab === "quests" && (
        <>
      {/* ---------- Starter quests: once each, until they're all claimed ---------- */}
      {starters && (starters.some((q) => !q.claimed) || startersEnd) && (
        <section
          ref={starterBox}
          className={`rw-section starter-section${startersEnd ? ` is-${startersEnd}` : ""}`}
          aria-labelledby="starter-title"
        >
          <div className="starter-fold">
          <div className="rw-section-head">
            <div>
              <span className="eyebrow">Getting started</span>
              <h2 id="starter-title" className="rw-section-title">
                Starter quests
              </h2>
            </div>
            <span className="eyebrow">
              {startersEnd ? "All done" : `${starters.filter((q) => q.claimed).length}/${starters.length} done`}
            </span>
          </div>
          <ol className="panel starter-list">
            {starters.map((q, i) => {
              const meta = STARTER_QUESTS[q.key];
              const done = q.progress >= q.goal;
              return (
                <li
                  key={q.key}
                  className={`starter${q.claimed ? " is-claimed" : done ? " is-done" : ""}`}
                  style={{ "--i": i } as CSSProperties}
                >
                  <span className="starter-check" aria-hidden="true">
                    {(done || q.claimed) && <IconCheck size={14} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="starter-title">{meta.title}</h3>
                    {!q.claimed && <p className="quest-hint">{meta.hint}</p>}
                  </div>
                  {q.claimed ? (
                    <span className="inline-flex items-center gap-1 text-sm text-accent">Claimed</span>
                  ) : done ? (
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={(e) => claimStarter(q, e.currentTarget)}>
                      Claim {q.reward}
                    </button>
                  ) : (
                    <Link to={meta.to} className="btn btn-sm" aria-label={`${meta.title}: go`}>
                      <span className="quest-reward">
                        <Coin />+{q.reward}
                      </span>
                      <IconArrowRight size={14} />
                    </Link>
                  )}
                </li>
              );
            })}
          </ol>
          </div>
        </section>
      )}

      {/* ---------- Quests ---------- */}
      <section className="rw-section" aria-labelledby="quests-title">
        <div className="rw-section-head">
          <div>
            <span className="eyebrow">This week</span>
            <h2 id="quests-title" className="rw-section-title">
              Quests
            </h2>
          </div>
          {quests?.[0] && (
            <span className="eyebrow">
              {questsResetIn(quests[0].week_start, today) === 1
                ? "New ones tomorrow"
                : `New ones in ${questsResetIn(quests[0].week_start, today)} days`}
            </span>
          )}
        </div>
        <div className="quest-grid">
          {quests === null
            ? [0, 1, 2].map((i) => <div key={i} className="panel skel" style={{ height: 168 }} />)
            : quests.map((q) => {
                const meta = QUESTS[q.key];
                const done = q.progress >= q.goal;
                return (
                  <article key={q.key} className={`panel quest${q.claimed ? " is-claimed" : done ? " is-done" : ""}`}>
                    <div className="quest-top">
                      <span className="eyebrow">{q.kind === "school" ? "School" : q.kind === "plan" ? "Planning" : "Classmates"}</span>
                      <span className="quest-reward">
                        <Coin />+{q.reward}
                      </span>
                    </div>
                    <div>
                      <h3 className="quest-title">{meta.title}</h3>
                      <p className="quest-hint">{meta.hint}</p>
                    </div>
                    <div className="quest-bar" aria-hidden="true">
                      <i style={{ width: `${(q.progress / q.goal) * 100}%` }} />
                    </div>
                    <div className="quest-foot">
                      <span>
                        {q.progress}/{q.goal}
                      </span>
                      {q.claimed ? (
                        <span className="inline-flex items-center gap-1 text-accent">
                          <IconCheck size={14} /> Claimed
                        </span>
                      ) : done ? (
                        <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={(e) => claim(q, e.currentTarget)}>
                          Claim {q.reward}
                        </button>
                      ) : (
                        <Link to={meta.to} className="btn btn-sm">
                          Go <IconArrowRight size={14} />
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}
        </div>
        {quests && quests.length > 0 && quests.every((q) => q.claimed) && (
          <p className="quests-all-done">
            <IconCheck size={15} /> All three done this week. New ones arrive Monday.
          </p>
        )}
      </section>

        </>
      )}

      {tab === "shop" && (
        <>
      {/* ---------- Shop ---------- */}
      <section className="rw-section" aria-labelledby="shop-title">
        <div className="rw-section-head">
          <div>
            <span className="eyebrow">Spend your coins</span>
            <h2 id="shop-title" className="rw-section-title">
              Shop
            </h2>
          </div>
        </div>
        <div className="shop-layout">
          <div>
            <div className="shop-tabs" role="group" aria-label="What to show">
              {liveDrops.size > 0 && (
                <button type="button" className="is-drop" aria-pressed={kind === "drops"} onClick={() => setKind("drops")}>
                  Limited
                </button>
              )}
              {KINDS.map((k) => (
                <button key={k.kind} type="button" aria-pressed={kind === k.kind} onClick={() => setKind(k.kind)}>
                  {k.label}
                </button>
              ))}
            </div>
            {kind === "drops" ? (
              [...liveDrops].map(([drop, until]) => (
                <div key={drop} className={`drop-banner drop-${drop}`}>
                  <div>
                    <span className="eyebrow">Limited drop</span>
                    <h3>{DROPS[drop].name}</h3>
                    <p>{DROPS[drop].blurb}</p>
                  </div>
                  <span className="drop-clock">
                    <IconClock size={13} />
                    {timeLeft(until, now)}
                  </span>
                </div>
              ))
            ) : (
              <p className="muted mb-3 text-sm">{KINDS.find((k) => k.kind === kind)?.blurb}</p>
            )}
            {tiers.map((tier) => (
            <section key={tier.rarity ?? "all"} className="shop-tier" data-rarity={tier.rarity ?? undefined} aria-label={tier.rarity ? RARITY_LABEL[tier.rarity] : undefined}>
              {tier.rarity && (
                <h3 className="shop-tier-title">
                  {RARITY_LABEL[tier.rarity]} <span>{tier.items.length}</span>
                </h3>
              )}
            <div className="shop-grid">
              {tier.items.map((item) => {
                const price = priceOf(item.id);
                const owned = shop?.owned.has(item.id) ?? false;
                const wearing = look?.[item.kind] === item.id;
                const needs = price?.needs_badge as BadgeKey | null | undefined;
                const earnedOnly = price?.earned_only ?? false;
                const locked = (!!needs && !earned.some((b) => b.badge === needs)) || earnedOnly;
                const short = !owned && price !== undefined && coins !== null && coins < price.price;
                const sale = price ? saleOf(price, now) : "always";
                const note = owned ? null : badgeNote(price);
                return (
                  <article
                    key={item.id}
                    className={`shop-item${wearing ? " is-wearing" : ""}${trying?.id === item.id ? " is-trying" : ""}`}
                    data-rarity={price?.rarity}
                    // A theme's stylesheet starts loading as soon as you point at its card, so Try is instant
                    onPointerEnter={item.kind === "theme" ? () => preloadSkin(item.id) : undefined}
                    onFocus={item.kind === "theme" ? () => preloadSkin(item.id) : undefined}
                  >
                    <div className="shop-preview looks-live">
                      {item.drop && price && (
                        <span className={`drop-tag${sale === "live" ? " is-live" : ""}`}>
                          {sale === "live" && price.sold_until ? timeLeft(price.sold_until, now, true) : "Limited"}
                        </span>
                      )}
                      <ItemPreview item={item} name={name} look={look} />
                    </div>
                    <span className="shop-item-name">{item.name}</span>
                    {note && (
                      <button
                        type="button"
                        className={`shop-needs${note.have ? " is-met" : ""}`}
                        title="See your badges"
                        onClick={() => setParams({ tab: "badges" }, { replace: true })}
                      >
                        {note.have ? <IconCheck size={13} /> : <IconLock size={13} />}
                        <span>
                          <b>{note.head}</b>
                          {note.how && (
                            <span>
                              {note.how}
                              {note.progress && <span className="shop-needs-count"> · {note.progress}</span>}
                            </span>
                          )}
                        </span>
                      </button>
                    )}
                    <div className="shop-item-foot">
                      {owned ? (
                        <span className="shop-price">{wearing ? "Wearing" : earnedOnly ? "Earned" : "Owned"}</span>
                      ) : earnedOnly ? (
                        <span className="shop-earned">Earned only</span>
                      ) : (
                        <span className="shop-price">
                          <Coin />
                          {price?.price ?? "…"}
                        </span>
                      )}
                      {owned ? (
                        <button
                          type="button"
                          className={`btn btn-sm${wearing ? "" : " btn-primary"}`}
                          disabled={busy !== null}
                          onClick={() => wear(item, !wearing)}
                        >
                          {wearing ? "Take off" : "Wear"}
                        </button>
                      ) : (
                        <span className="shop-actions">
                          <button
                            type="button"
                            className="btn btn-sm shop-try"
                            aria-pressed={item.kind === "confetti" ? undefined : trying?.id === item.id}
                            title={item.kind === "theme" || item.kind === "app_font" ? "See the whole app in it until you leave the shop" : undefined}
                            onClick={(e) => tryItem(item, e.currentTarget)}
                          >
                            {trying?.id === item.id ? "Trying" : "Try"}
                          </button>
                          {locked ? (
                        <span className="shop-price">
                          <IconLock size={13} /> Locked
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={busy !== null || !price || short}
                          title={short ? "Not enough coins yet" : undefined}
                          onClick={() => buy(item)}
                        >
                          {busy === item.id && <span className="spinner" />}
                          Buy
                        </button>
                          )}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
            </section>
            ))}
          </div>

          <aside className="panel preview-card looks-live" aria-label="How classmates see you">
            <span className="eyebrow">How classmates see you</span>
            <Framed frame={shownFlair.frame}>
              <Avatar name={name} look={me?.look} size="xl" />
            </Framed>
            <div>
              <div className="preview-name">
                <FlairName name={name} flair={shownFlair} withTitle />
              </div>
              <div className="mt-2">
                <PinnedBadges badges={shownFlair.badges} size={26} number={memberNumber} />
              </div>
            </div>
            <div className="preview-bubble">
              <FlairName name={name} flair={shownFlair} className="font-semibold" />
              <div>library at 7? bringing snacks</div>
            </div>
            <p className="muted text-xs">Only people you share a chat with see this. Your theme and confetti are just for you.</p>
          </aside>
        </div>
      </section>

        </>
      )}

      {tab === "shop" && trying && (
        <TryBar
          item={trying}
          name={name}
          flair={shownFlair}
          price={priceOf(trying.id)}
          coins={coins}
          locked={(() => {
            const p = priceOf(trying.id);
            const needs = p?.needs_badge;
            return !!p?.earned_only || (!!needs && !earned.some((b) => b.badge === needs));
          })()}
          note={shop?.owned.has(trying.id) ? null : badgeNote(priceOf(trying.id))}
          busy={busy !== null}
          onBuy={() => buy(trying)}
          onStop={endTryOn}
        />
      )}

      {tab === "badges" && (
        <>
      {/* ---------- Badges ---------- */}
      <section className="rw-section" aria-labelledby="badges-title">
        <div className="rw-section-head">
          <div>
            <span className="eyebrow">
              {earned.length} of {shownBadges.length} earned
            </span>
            <h2 id="badges-title" className="rw-section-title">
              Badges
            </h2>
          </div>
          <span className="eyebrow">Pin up to 3 to show on your profile</span>
        </div>
        {earnedTiles.length > 0 && (
          <>
            <h3 className="badge-group-title">
              Earned <span>{earnedTiles.length}</span>
            </h3>
            <div className="badge-grid looks-live">{earnedTiles.map(badgeTile)}</div>
          </>
        )}
        {lockedTiles.length > 0 && (
          <>
            <h3 className="badge-group-title">
              Still to earn <span>{lockedTiles.length}</span>
            </h3>
            <div className="badge-grid is-locked">{lockedTiles.map(badgeTile)}</div>
          </>
        )}
      </section>

        </>
      )}
      {showHistory && (
        <Sheet title="Coin history" onClose={() => setShowHistory(false)}>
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
      )}
    </main>
  );
}

// The bar along the bottom while something is being tried on: what it is, a look at it, Buy, and Take off
function TryBar(props: {
  item: Item;
  name: string;
  flair: ReturnType<typeof flairOf>;
  price: Price | undefined;
  coins: number | null;
  locked: boolean;
  note: { have: boolean; head: string; how: string | null; progress: string | null } | null;
  busy: boolean;
  onBuy: () => void;
  onStop: () => void;
}) {
  const { item, name, flair, price, coins, locked, note, busy, onBuy, onStop } = props;
  const me = useMe();
  const whole = item.kind === "theme" || item.kind === "app_font";
  const short = price !== undefined && coins !== null && coins < price.price;
  return (
    <div className="try-bar looks-live" role="status">
      {!whole && (
        <span className="try-bar-look">
          {item.kind === "frame" ? (
            <Framed frame={flair.frame}>
              <Avatar name={name} look={me?.look} size="sm" />
            </Framed>
          ) : (
            <FlairName name={name} flair={flair} withTitle={item.kind === "title"} className="font-semibold" />
          )}
        </span>
      )}
      <span className="try-bar-text">
        <b>Trying {item.name}</b>
        <span>
          {note && !note.have
            ? `${note.head}: ${note.how?.replace(/^./, (c) => c.toLowerCase())}${note.progress ? ` (${note.progress})` : ""}`
            : whole
              ? "Comes off when you leave the shop"
              : "Only you see this"}
        </span>
      </span>
      {!locked && price && !price.earned_only && (
        <button type="button" className="btn btn-sm btn-primary" disabled={busy || short} title={short ? "Not enough coins yet" : undefined} onClick={onBuy}>
          <Coin />
          {price.price}
        </button>
      )}
      <button type="button" className="btn btn-sm" onClick={onStop}>
        Take off
      </button>
    </div>
  );
}

// What an item looks like, on its shop card
function ItemPreview({ item, name, look }: { item: Item; name: string; look: Look | null }) {
  const me = useMe();
  switch (item.kind) {
    case "theme": {
      // A little copy of the app in it: the nav, a card and a button on the page, with a pattern theme's art framing
      // the card the way it frames the page. Try shows the real thing.
      const [page, surface, accent, second] = item.swatch ?? [];
      const colors = { "--m-bg": page, "--m-surface": surface, "--m-accent": accent, "--m-second": second } as CSSProperties;
      return (
        <span className={`theme-mock${item.pattern ? ` is-${item.pattern}` : ""}`} style={colors} aria-hidden="true">
          <i className="m-nav">
            <b />
            <b />
            <b />
          </i>
          <i className="m-panel">
            <b className="m-line" />
            <b className="m-line is-short" />
            <b className="m-chip" />
          </i>
        </span>
      );
    }
    case "frame":
      return (
        <Framed frame={item.id}>
          <Avatar name={name} look={me?.look} size="lg" />
        </Framed>
      );
    case "name_color":
      return <FlairName name={name} flair={{ ...flairOf(look), name_color: item.id }} className="text-2xl font-bold tracking-tight" />;
    case "title":
      return (
        <span className="text-center">
          <FlairName name={name} flair={{ ...flairOf(look), title: item.id }} withTitle className="block text-lg font-bold" />
        </span>
      );
    case "app_font": {
      loadFont(item);
      return (
        <span
          className="flex flex-col items-center gap-1 text-center"
          style={{ fontFamily: item.family, fontSizeAdjust: item.adjust ?? undefined }}
        >
          <span className="text-[30px] font-semibold leading-none tracking-tight">Aa</span>
          <span className="text-xs text-ink-2">Lab 4 · due Thu 11:59 PM</span>
        </span>
      );
    }
    case "font": {
      loadFont(item);
      return (
        <span className="text-[26px] leading-none" style={fontStyle(item)}>
          {name}
        </span>
      );
    }
    case "confetti":
      return (
        <span className="relative block h-full w-full" aria-hidden="true">
          {Array.from({ length: 9 }, (_, i) => (
            <span
              key={i}
              className="absolute"
              style={
                {
                  left: `${10 + ((i * 37) % 80)}%`,
                  top: `${12 + ((i * 53) % 70)}%`,
                  transform: `rotate(${(i * 47) % 360}deg)`,
                  color: CONFETTI_COLORS[i % 4],
                  fontSize: 14 + (i % 3) * 5,
                } as CSSProperties
              }
            >
              {item.text}
            </span>
          ))}
        </span>
      );
  }
}

export default Rewards;
