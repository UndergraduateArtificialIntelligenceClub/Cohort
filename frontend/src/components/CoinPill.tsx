import { useEffect, useRef, useState } from "react";
import { useCoins, useQuestsReady } from "../lib/coins";
import { openCoins } from "../lib/coinsSheet";
import { Coin } from "./Flair";

// The coin balance in the nav, opening the Coins sheet (components/CoinsSheet.tsx): quests to claim, history, and
// the way into the shop. A gold dot while a quest is ready to claim. It bumps when coins come in, and a "+10" floats
// up from it. Hidden until the balance is known (and before the coins migration has run).
function CoinPill() {
  const coins = useCoins();
  const last = useRef<number | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const ready = useQuestsReady();
  const [bump, setBump] = useState(0);

  useEffect(() => {
    const before = last.current;
    last.current = coins;
    if (coins === null || before === null || coins <= before) return;
    const pill = ref.current;
    if (!pill) return;
    setBump((n) => n + 1);
    // The "+10", placed over the pill, removed when its animation ends
    const box = pill.getBoundingClientRect();
    const float = document.createElement("span");
    float.className = "coin-float";
    float.textContent = `+${coins - before}`;
    float.style.left = `${box.left + box.width / 2 - 12}px`;
    float.style.top = `${box.top - 4}px`;
    document.body.appendChild(float);
    const timer = setTimeout(() => float.remove(), 1200);
    return () => {
      clearTimeout(timer);
      float.remove();
    };
  }, [coins]);

  if (coins === null) return null;
  return (
    <button
      ref={ref}
      key={bump}
      type="button"
      className={`coin-pill${bump ? " is-bumped" : ""}`}
      data-tour="coins"
      aria-label={`${coins} coins${ready ? `, ${ready} quest${ready === 1 ? "" : "s"} ready to claim` : ""}. Open your coins and quests`}
      title="Your coins and quests"
      onClick={() => openCoins()}
    >
      <Coin />
      {coins.toLocaleString()}
      {ready > 0 && <span className="ready-dot" aria-hidden="true" />}
    </button>
  );
}

export default CoinPill;
