import { useEffect, useRef, useState } from "react";
import { startGlitch } from "../lib/binaryGlitch";

// The Matrix name (name-glitch, the secret badge's reward): every few seconds random letters corrupt into glowing green
// 0s and 1s for a moment, then the name comes back. Each digit sits on top of the letter it replaces, so the name never
// changes width. It only moves inside a .looks-live area (the chat header, a profile popup, Your profile, the shop),
// like other moving looks, and never with Reduce motion; elsewhere it's the still name with its green edge.

const REDUCE_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");

function BinaryName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [digits, setDigits] = useState<(string | null)[] | null>(null);
  // Array.from so an accented or non-Latin letter stays one character
  const letters = Array.from(name);

  useEffect(() => {
    if (REDUCE_MOTION.matches || !ref.current?.closest(".looks-live")) return;
    const stop = startGlitch(letters.length, setDigits);
    return () => {
      stop();
      setDigits(null);
    };
  }, [letters.length]);

  return (
    <span ref={ref} className={`binary-name${digits ? " is-glitching" : ""}`}>
      {letters.map((letter, i) => (
        <span key={i} className={digits?.[i] ? "binary-letter is-bit" : "binary-letter"}>
          {letter}
          {digits?.[i] && (
            <span className="binary-bit" aria-hidden="true">
              {digits[i]}
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

export default BinaryName;
