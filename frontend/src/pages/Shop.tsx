import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { loadBadges, loadMemberNumber, syncRewards, useCoins, type Badge } from "../lib/coins";
import { useMe } from "../lib/avatar";
import { openCoins } from "../lib/coinsSheet";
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
  loadShop,
  preloadSkin,
  saleOf,
  timeLeft,
  tryOn,
  useLook,
  useTrying,
  type DropId,
  type Item,
  type ItemKind,
  type Price,
  type Rarity,
  badgeNote,
  type BadgeNote,
} from "../lib/shop";
import { Coin, FlairName, Framed } from "../components/Flair";
import Avatar from "../components/Avatar";
import ConfirmDialog from "../components/ConfirmDialog";
import { ItemPreview, LookPreview } from "../components/ShopLooks";
import { IconCheck, IconClock, IconLock } from "../components/Icons";
// Each theme's shop card and the drop banners, loaded with this page only
import "./shop-looks.css";

// The shop: a page of its own (/shop), not a tab. It opens from the Coins sheet's "Spend in the shop", the Locker,
// the account menu's theme picker and search. ?kind= picks the shelf (themes, frames...), each laid out in a section
// per rarity from Common at the top to Mythical at the bottom. What you own lives in the Locker (pages/Rewards.tsx);
// owned items still show here, with Wear, so the shelf reads complete. Prices and what a badge unlocks are in the
// database (lib/shop.ts).

function Shop() {
  const coins = useCoins();
  const look = useLook();
  const trying = useTrying();
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const [shop, setShop] = useState<{ prices: Price[]; owned: Set<string> } | null>(null);
  const [badges, setBadges] = useState<Badge[] | null>(null);
  const [memberNumber, setMemberNumber] = useState<number | null>(null);
  // When the page opened, for drop windows (a drop that ends while the page is open still shows until it's reopened;
  // buying it then is refused by the database)
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Buy was pressed: asks first, since coins spent here don't come back and one slip while scrolling on a phone
  // could cost weeks of ticks
  const [confirming, setConfirming] = useState<Item | null>(null);

  useEffect(() => {
    let live = true;
    // New badges first, so what they unlock shows as unlocked
    syncRewards()
      .catch(() => [])
      .finally(() => {
        if (!live) return;
        loadShop().then((s) => live && setShop(s)).catch((e: Error) => live && setError(e.message));
        loadBadges().then((b) => live && setBadges(b)).catch(() => live && setBadges([]));
        loadMemberNumber().then((n) => live && setMemberNumber(n));
      });
    return () => {
      live = false;
    };
  }, []);

  // Whatever is being tried on comes off when the shop is left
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

  const buy = (item: Item) =>
    run(item.id, async () => {
      await buyItem(item.id);
      setShop((s) => (s ? { ...s, owned: new Set([...s.owned, item.id]) } : s));
      // Wear it straight away (it's yours now, so it's no longer just being tried)
      await equipItem(item.kind, item.id);
      if (trying?.id === item.id) endTryOn();
      // A purchase can complete a badge
      syncRewards()
        .then((earned) => {
          if (earned.length) loadBadges().then(setBadges);
        })
        .catch(() => {});
    });

  const tryItem = (item: Item) => tryOn(trying?.id === item.id ? null : item);
  const wear = (item: Item, on: boolean) => run(item.id, () => equipItem(item.kind, on ? item.id : null));

  const name = me?.name ?? "You";
  const myFlair = flairOf(look);
  // What the preview shows: my look, with whatever is being tried on in place of what I'm wearing
  const shownFlair =
    trying && (["frame", "name_color", "title"] as ItemKind[]).includes(trying.kind) ? { ...myFlair, [trying.kind]: trying.id } : myFlair;
  const earnedBadge = (badge: string | null) => !!badge && !!badges?.some((b) => b.badge === badge && b.earned_at);

  const priceOf = (id: string) => shop?.prices.find((p) => p.id === id);
  // In this database (an item added in a migration that hasn't run yet isn't), and either for sale now or owned.
  // Before the shop loads, everything that isn't part of a drop or retired.
  const inShop = (item: Item) => {
    // The secret badge's reward: never listed to anyone who doesn't have it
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
  const kindParam = params.get("kind");
  const picked = kindParam === "drops" || KINDS.some((k) => k.kind === kindParam) ? (kindParam as ItemKind | "drops") : null;
  // A live drop's shelf first if there is one, otherwise Themes
  const kind = picked ?? (liveDrops.size > 0 ? "drops" : "theme");
  const setKind = (next: ItemKind | "drops") => setParams({ kind: next }, { replace: true });
  const shopItems =
    kind === "drops" ? ITEMS.filter((i) => i.drop && liveDrops.has(i.drop)) : ITEMS.filter((i) => i.kind === kind && inShop(i));
  // A section for each rarity, Common at the top up to Mythical, cheapest first inside one (one price per rarity, so
  // that keeps ITEMS' order). Until the shop loads nobody knows an item's rarity, so it's one plain grid; a drop is a
  // handful of items, so it's one grid too, in the same order.
  const rank = (item: Item) => RARITIES.indexOf(priceOf(item.id)?.rarity ?? "common");
  const tiers: { rarity: Rarity | null; items: Item[] }[] =
    kind === "drops"
      ? [{ rarity: null, items: [...shopItems].sort((a, b) => rank(a) - rank(b)) }]
      : shop
    ? RARITIES.map((rarity) => ({
        rarity,
        items: shopItems
          .filter((i) => priceOf(i.id)?.rarity === rarity)
          .sort((a, b) => (priceOf(a.id)?.price ?? 0) - (priceOf(b.id)?.price ?? 0)),
      })).filter((t) => t.items.length > 0)
    : [{ rarity: null, items: shopItems }];

  return (
    <main className="page">
      <div className="page-head shop-head">
        <div>
          <span className="eyebrow">Spend your coins</span>
          <h1 className="page-title">Shop</h1>
        </div>
        <div className="shop-head-actions">
          <button type="button" className="coin-pill" onClick={() => openCoins()} title="Your coins and quests">
            <Coin />
            {coins === null ? "—" : coins.toLocaleString()}
          </button>
          <Link to="/locker" className="btn btn-sm">
            Your Locker
          </Link>
        </div>
      </div>

      {error && (
        <p className="notice notice-error mb-4" role="alert">
          {error}
        </p>
      )}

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
          {/* Prices still loading: the grid splits into rarity rows when they come in, so the guided tour
              (components/Tour.tsx) waits for that before placing its card */}
          {!shop && !error && <span data-tour-loading hidden />}
          {tiers.map((tier) => (
            <section
              key={tier.rarity ?? "all"}
              className="shop-tier"
              data-rarity={tier.rarity ?? undefined}
              aria-label={tier.rarity ? RARITY_LABEL[tier.rarity] : undefined}
            >
              {tier.rarity && (
                <h2 className="shop-tier-title">
                  {RARITY_LABEL[tier.rarity]} <span>{tier.items.length}</span>
                </h2>
              )}
              <div className="shop-grid" data-tour="shop-items">
                {tier.items.map((item) => {
                  const price = priceOf(item.id);
                  const owned = shop?.owned.has(item.id) ?? false;
                  const wearing = look?.[item.kind] === item.id;
                  const earnedOnly = price?.earned_only ?? false;
                  const locked = (!!price?.needs_badge && !earnedBadge(price.needs_badge)) || earnedOnly;
                  const short = !owned && price !== undefined && coins !== null && coins < price.price;
                  const sale = price ? saleOf(price, now) : "always";
                  const note = owned ? null : badgeNote(price, badges);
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
                        <Link to="/locker?tab=badges" className={`shop-needs${note.have ? " is-met" : ""}`} title="See your badges">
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
                        </Link>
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
                              aria-pressed={trying?.id === item.id}
                              title={item.kind === "theme" || item.kind === "app_font" ? "See the whole app in it until you leave the shop" : undefined}
                              onClick={() => tryItem(item)}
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
                                onClick={() => setConfirming(item)}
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

        <LookPreview name={name} flair={shownFlair} memberNumber={memberNumber} />
      </div>

      {trying && (
        <TryBar
          item={trying}
          name={name}
          flair={shownFlair}
          price={priceOf(trying.id)}
          coins={coins}
          locked={(() => {
            const p = priceOf(trying.id);
            return !!p?.earned_only || (!!p?.needs_badge && !earnedBadge(p.needs_badge));
          })()}
          note={shop?.owned.has(trying.id) ? null : badgeNote(priceOf(trying.id), badges)}
          busy={busy !== null}
          onBuy={() => setConfirming(trying)}
          onStop={endTryOn}
        />
      )}
      {confirming && (() => {
        const cost = priceOf(confirming.id)?.price ?? 0;
        return (
          <ConfirmDialog
            title={`Buy ${confirming.name}?`}
            confirmLabel={`Buy for ${cost.toLocaleString()}`}
            onCancel={() => setConfirming(null)}
            onConfirm={() => {
              const item = confirming;
              setConfirming(null);
              void buy(item);
            }}
          >
            <p>
              It costs {cost.toLocaleString()} coins
              {coins !== null && `, leaving you ${Math.max(coins - cost, 0).toLocaleString()}`}. Coins spent in the shop
              don't come back.
            </p>
          </ConfirmDialog>
        );
      })()}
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
  note: BadgeNote | null;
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

export default Shop;
