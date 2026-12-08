import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useCoins } from "../lib/coins";
import { Coin } from "./Flair";

// The coin balance in the nav, opening the Locker. It bumps when coins come in, and a "+10" floats up from it.
// Hidden until the balance is known (and before the coins migration has run).
function CoinPill() {
  const coins = useCoins();
  const last = useRef<number | null>(null);
  const ref = useRef<HTMLAnchorElement>(null);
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
    <Link
      ref={ref}
      key={bump}
      to="/locker?tab=shop"
      className={`coin-pill${bump ? " is-bumped" : ""}`}
      aria-label={`${coins} coins. Open the shop`}
      title="Your coins"
    >
      <Coin />
      {coins.toLocaleString()}
    </Link>
  );
}

export default CoinPill;
