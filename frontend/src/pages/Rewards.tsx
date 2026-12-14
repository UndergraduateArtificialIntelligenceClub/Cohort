import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import {
  BADGES,
  badgeMeta,
  loadBadges,
  loadMemberNumber,
  syncRewards,
  useCoins,
  type Badge,
  type BadgeKey,
} from "../lib/coins";
import { useMe } from "../lib/avatar";
import { openCoins } from "../lib/coinsSheet";
import {
  ITEMS,
  KINDS,
  RARITIES,
  RARITY_LABEL,
  equipItem,
  flairOf,
  itemById,
  loadShop,
  pinBadges,
  useLook,
  type Item,
  type ItemKind,
  type Price,
} from "../lib/shop";
import { BadgeMark, Coin } from "../components/Flair";
import Glider from "../components/Glider";
import { ItemPreview, LookPreview } from "../components/ShopLooks";
import { IconArrowRight, IconCheck, IconLock, IconPin } from "../components/Icons";
// Each theme's card picture, shared with the shop
import "./shop-looks.css";

// The Locker (/locker; the file keeps its old name): your inventory. Everything you own from the shop, by kind, to
// wear or take off (filtered with All, Themes, App fonts... in ?kind=), and your badges, to pin. This is where shop
// themes are worn; the account menu only has light and dark. Buying is on its own page, /shop (pages/Shop.tsx),
// which the wide banner at the top of the Locker opens (ShopBanner, below), and coins and quests are in the Coins
// sheet from the coin pill (components/CoinsSheet.tsx). Old Locker links still work: ?tab=shop goes to the shop,
// ?tab=quests and ?history=1 open the Coins sheet.

// The shop's newest themes, newest first: the last ones added to ITEMS, which is in the order they came out. The
// banner fans out their cards, so a new theme shows up there the day it's added, with nothing else to change.
const NEWEST_THEMES = ITEMS.filter((i) => i.kind === "theme" && i.pattern).slice(-3).reverse();

// The way into the shop: one wide banner, the whole of it a link, with the newest themes' cards fanned out (they
// spread when you point at it), what's new, and your coins. It replaced a small Shop button in the corner, which was
// easy to miss (2026-12-14).
function ShopBanner({ name }: { name: string }) {
  const coins = useCoins();
  const newest = NEWEST_THEMES[0];
  return (
    <Link to="/shop" className="locker-shop">
      <span className="locker-shop-art" aria-hidden="true">
        {/* Back to front, so the newest is on top */}
        {[...NEWEST_THEMES].reverse().map((item) => (
          <span key={item.id} className="locker-shop-card">
            <ItemPreview item={item} name={name} look={null} />
          </span>
        ))}
      </span>
      <span className="locker-shop-text">
        <span className="eyebrow">The shop</span>
        <span className="locker-shop-title">{newest ? `New: ${newest.name}` : "Themes and more"}</span>
        <span className="locker-shop-blurb">Themes, frames, name colors and titles, bought with the coins you earn.</span>
      </span>
      <span className="locker-shop-go">
        {coins !== null && (
          <span className="locker-shop-coins" title="Your coins">
            <Coin />
            {coins.toLocaleString()}
          </span>
        )}
        <span className="btn btn-primary">
          Open the shop <IconArrowRight size={16} />
        </span>
      </span>
    </Link>
  );
}

type LockerTab = "items" | "badges";
const TABS: { tab: LockerTab; label: string }[] = [
  { tab: "items", label: "Items" },
  { tab: "badges", label: "Badges" },
];

function Rewards() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  // Set when the secret was just found in search: check badges again, even if the Locker was already open
  const secretFound = (useLocation().state as { secretFound?: number } | null)?.secretFound;
  const tab: LockerTab = params.get("tab") === "badges" ? "badges" : "items";
  // Which kind of item to show; null is All. Ignored on the old ?tab=shop links, which carry the shop's ?kind=.
  const kindParam = params.get("kind");
  const filter: ItemKind | null = KINDS.some((k) => k.kind === kindParam) ? (kindParam as ItemKind) : null;
  const setFilter = (next: ItemKind | null) => setParams(next ? { kind: next } : {}, { replace: true });
  const look = useLook();
  const me = useMe();
  const [badges, setBadges] = useState<Badge[] | null>(null);
  const [newBadges, setNewBadges] = useState<Set<string>>(new Set());
  // #37: said on the First 100 / First 500 badge
  const [memberNumber, setMemberNumber] = useState<number | null>(null);
  const [shop, setShop] = useState<{ prices: Price[]; owned: Set<string> } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [setupNeeded, setSetupNeeded] = useState(false);

  // Addresses from before the Locker was split up
  const oldTab = params.get("tab");
  const oldKind = params.get("kind");
  const oldHistory = params.get("history") === "1";
  useEffect(() => {
    if (oldTab === "shop") {
      navigate(oldKind ? `/shop?kind=${oldKind}` : "/shop", { replace: true });
    } else if (oldTab === "quests" || oldHistory) {
      openCoins(oldHistory ? "history" : "quests");
      setParams({}, { replace: true });
    }
  }, [oldTab, oldKind, oldHistory, navigate, setParams]);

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
        loadBadges().then((b) => live && setBadges(b)).catch(() => live && setBadges([]));
        loadMemberNumber().then((n) => live && setMemberNumber(n));
        // Said like the shop does: quietly failing left the Locker on grey placeholders forever
        loadShop().then((s) => live && setShop(s)).catch((e: Error) => live && setError(e.message));
      });
    return () => {
      live = false;
    };
  }, [secretFound]);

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

  const name = me?.name ?? "You";
  const earned = (badges ?? []).filter((b) => b.earned_at);
  // Until they load (or if they can't), every badge shows locked, so the page never looks empty
  const shownBadges: Badge[] =
    badges && badges.length > 0
      ? badges
      : (Object.keys(BADGES) as BadgeKey[])
          // Only the people who have these see them (my_badges())
          .filter((badge) => badge !== "first-100" && badge !== "first-500")
          .map((badge) => ({ badge, goal: 0, progress: 0, earned_at: null }));

  // ---------- What I own, by kind, Common first like the shop ----------
  const priceOf = (id: string) => shop?.prices.find((p) => p.id === id);
  const rank = (item: Item) => RARITIES.indexOf(priceOf(item.id)?.rarity ?? "common");
  const shelves = KINDS.map((k) => ({
    ...k,
    items: ITEMS.filter((i) => i.kind === k.kind && shop?.owned.has(i.id)).sort((a, b) => rank(a) - rank(b)),
  }));
  const ownsAnything = shelves.some((s) => s.items.length > 0);
  // What the filter shows: on All, every kind I own something of, each under its name; on one kind, just that one
  const shown = filter ? shelves.filter((s) => s.kind === filter) : shelves.filter((s) => s.items.length > 0);

  // Earned-only items each badge comes with, for the Badges tab
  const unlocksOf = (badge: string) =>
    (shop?.prices ?? []).filter((p) => p.earned_only && p.needs_badge === badge).map((p) => itemById(p.id)).filter((i): i is Item => !!i);

  // Badges: the ones you have first (newest first), then the rest, closest to done first
  const earnedTiles = shownBadges.filter((b) => b.earned_at).sort((a, b) => (b.earned_at ?? "").localeCompare(a.earned_at ?? ""));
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
        {!(meta.hidden && !b.earned_at) &&
          unlocksOf(b.badge).map((item) => (
            <span key={item.id} className="badge-unlocks">
              {b.earned_at ? <IconCheck size={11} /> : <IconLock size={11} />}
              {b.earned_at ? "Came with" : "Unlocks"} the {item.name}{" "}
              {KINDS.find((k) => k.kind === item.kind)?.label.replace(/s$/, "").toLowerCase()}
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
      <div className="page-head">
        <div>
          <span className="eyebrow">Yours</span>
          <h1 className="page-title">Locker</h1>
        </div>
      </div>

      <ShopBanner name={name} />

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
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="notice notice-error mt-4" role="alert">
          {error}
        </p>
      )}

      {tab === "items" && (
        <section className="rw-section" aria-label="Your items">
          <div className="shop-layout">
            <div>
              <div className="shop-tabs" role="group" aria-label="What to show">
                <button type="button" aria-pressed={filter === null} onClick={() => setFilter(null)}>
                  All
                </button>
                {shelves.map((shelf) => (
                  <button key={shelf.kind} type="button" aria-pressed={filter === shelf.kind} onClick={() => setFilter(shelf.kind)}>
                    {shelf.label}
                    {shop && <span className="locker-count">{shelf.items.length}</span>}
                  </button>
                ))}
              </div>
              {shop === null ? (
                <div className="shop-grid">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="panel skel" style={{ height: 190 }} />
                  ))}
                </div>
              ) : filter && shown[0]?.items.length === 0 ? (
                <div className="panel locker-empty">
                  <p className="font-semibold">No {shown[0].label.toLowerCase()} yet.</p>
                  <p className="muted text-sm">{shown[0].blurb}</p>
                  <Link to={`/shop?kind=${shown[0].kind}`} className="btn btn-primary btn-sm">
                    Get {shown[0].label.toLowerCase()} in the shop
                  </Link>
                </div>
              ) : !ownsAnything ? (
                <div className="panel locker-empty">
                  <p className="font-semibold">Nothing here yet.</p>
                  <p className="muted text-sm">
                    Tick things off on time to earn coins, then spend them on themes, frames, name colors and titles.
                  </p>
                  <Link to="/shop" className="btn btn-primary btn-sm">
                    Go to the shop
                  </Link>
                </div>
              ) : (
                shown.map((shelf) => (
                  <section key={shelf.kind} className="locker-shelf" aria-labelledby={`shelf-${shelf.kind}`}>
                    <h2 id={`shelf-${shelf.kind}`} className={filter ? "sr-only" : "locker-shelf-title"}>
                      {shelf.label} <span>{shelf.items.length}</span>
                    </h2>
                    <div className="shop-grid">
                      {shelf.items.map((item) => {
                        const price = priceOf(item.id);
                        const wearing = look?.[item.kind] === item.id;
                        return (
                          <article key={item.id} className={`shop-item${wearing ? " is-wearing" : ""}`} data-rarity={price?.rarity}>
                            <div className="shop-preview looks-live">
                              <ItemPreview item={item} name={name} look={look} />
                            </div>
                            <span className="shop-item-name">{item.name}</span>
                            <div className="shop-item-foot">
                              <span className="locker-rarity">
                                {wearing ? "Wearing" : price ? RARITY_LABEL[price.rarity] : "Owned"}
                              </span>
                              <button
                                type="button"
                                className={`btn btn-sm${wearing ? "" : " btn-primary"}`}
                                disabled={busy !== null}
                                onClick={() => wear(item, !wearing)}
                              >
                                {wearing ? "Take off" : "Wear"}
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </div>
            <LookPreview name={name} flair={flairOf(look)} memberNumber={memberNumber} />
          </div>
        </section>
      )}

      {tab === "badges" && (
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
      )}
    </main>
  );
}

export default Rewards;
