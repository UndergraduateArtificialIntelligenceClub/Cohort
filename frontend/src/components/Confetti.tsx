import { useEffect, type CSSProperties } from "react";

// The burst for the big moments after ticking something done (lib/rewards.ts decides which: the whole term, a week
// cleared, the last exam, a streak milestone or a comeback record). The line that goes with it is the toast
// (Calendar.tsx). Drawn in the colors passed in, usually the user's course colors. It goes by itself.

type Props = {
  colors: string[];
  onGone: () => void;
};

// Long enough to land, short enough not to sit over the calendar
const SHOW_MS = 1400;
const PIECES = 18;

function Confetti({ colors, onGone }: Props) {
  useEffect(() => {
    const timer = setTimeout(onGone, SHOW_MS);
    return () => clearTimeout(timer);
  }, [onGone]);

  if (colors.length === 0) return null;
  return (
    <span className="confetti" aria-hidden="true">
      {Array.from({ length: PIECES }, (_, i) => {
        // Spread evenly around a half circle under the toast, each a little different
        const angle = Math.PI * (0.08 + (0.84 * i) / (PIECES - 1));
        const reach = 70 + ((i * 37) % 50);
        const style = {
          "--c": colors[i % colors.length],
          "--x": `${Math.round(Math.cos(angle) * reach * 1.6)}px`,
          "--y": `${Math.round(Math.sin(angle) * reach)}px`,
          "--r": `${(i * 47) % 360}deg`,
          animationDelay: `${(i % 4) * 25}ms`,
        } as CSSProperties;
        return <i key={i} style={style} />;
      })}
    </span>
  );
}

export default Confetti;
