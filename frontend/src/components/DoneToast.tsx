import { useEffect, type CSSProperties } from "react";
import type { Reward } from "../lib/rewards";
import { myConfetti } from "../lib/shop";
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
const CONFETTI = 18;

function DoneToast({ reward, colors, onGone }: Props) {
  // The confetti bought in the shop: its shape instead of paper bits
  const glyph = myConfetti()?.text;
  useEffect(() => {
    const timer = setTimeout(onGone, reward.big ? SHOW_MS + 800 : SHOW_MS);
    return () => clearTimeout(timer);
  }, [reward, onGone]);

  return (
    <div key={reward.id} className={`done-toast${reward.big ? " is-big" : ""}${reward.detail ? " has-detail" : ""}`} role="status">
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
      {reward.big && colors.length > 0 && (
        <span className={`confetti${glyph ? " is-glyph" : ""}`} aria-hidden="true">
          {Array.from({ length: CONFETTI }, (_, i) => {
            // Spread evenly around a half circle above the line, each a little different
            const angle = Math.PI * (0.08 + (0.84 * i) / (CONFETTI - 1));
            const reach = 70 + ((i * 37) % 50);
            const style = {
              "--c": colors[i % colors.length],
              "--x": `${Math.round(Math.cos(angle) * reach * 1.6)}px`,
              "--y": `${Math.round(-Math.sin(angle) * reach)}px`,
              "--r": `${(i * 47) % 360}deg`,
              ...(glyph ? { "--glyph": `"${glyph}"` } : {}),
              animationDelay: `${(i % 4) * 25}ms`,
            } as CSSProperties;
            return <i key={i} style={style} />;
          })}
        </span>
      )}
    </div>
  );
}

export default DoneToast;
