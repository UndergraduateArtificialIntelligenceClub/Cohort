import { useEffect, useRef } from "react";
import { burstFrom } from "../lib/confetti";
import type { Reward } from "../lib/rewards";
import { Coin } from "./Flair";
import { IconBolt } from "./Icons";

// The line that pops up after ticking something done (lib/rewards.ts picks it). Big moments get confetti in the
// colors passed in, usually the user's course colors. It goes by itself; a new tick replaces it.

type Props = {
  // id: a new one restarts the animation and the timer. detail: a second line that can arrive a moment later.
  // coins: what the tick paid (lib/coins.ts), arriving once the database has decided.
  reward: Reward & { id: number; detail?: string; coins?: number };
  colors: string[];
  onGone: () => void;
};

// Long enough to read a sentence, short enough not to sit over the calendar
const SHOW_MS = 2800;

function DoneToast({ reward, colors, onGone }: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Big moments: confetti (lib/confetti.ts), in the shop confetti's shape if one is worn. Once per toast.
  const big = reward.big && colors.length > 0;
  const colorKey = colors.join(",");
  useEffect(() => {
    if (!big) return;
    // After the toast has been laid out, so it's thrown from where the toast is
    const frame = requestAnimationFrame(() => burstFrom(box.current, colorKey.split(",")));
    return () => cancelAnimationFrame(frame);
  }, [reward.id, big, colorKey]);
  useEffect(() => {
    const timer = setTimeout(onGone, reward.big ? SHOW_MS + 800 : SHOW_MS);
    return () => clearTimeout(timer);
  }, [reward, onGone]);

  return (
    <div ref={box} key={reward.id} className={`done-toast${reward.big ? " is-big" : ""}${reward.detail ? " has-detail" : ""}`} role="status">
      <IconBolt size={15} />
      <span className="done-toast-text">
        {reward.text}
        {reward.detail && <span className="done-toast-detail">{reward.detail}</span>}
      </span>
      {!!reward.coins && (
        <span className="done-toast-coins" aria-label={`plus ${reward.coins} coins`}>
          <Coin />+{reward.coins}
        </span>
      )}
    </div>
  );
}

export default DoneToast;
