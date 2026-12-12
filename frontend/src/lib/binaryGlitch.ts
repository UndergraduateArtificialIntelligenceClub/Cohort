// The timing behind the Matrix name (name-glitch, components/BinaryName.tsx): every so often a name corrupts into green
// 0s and 1s for a moment, then comes back. No UI here.
//
// One shared timer drives every glitching name on screen, and only while at least one is moving and the tab is
// visible, so a page with a few of them costs one small interval, not one each.

const FRAME_MS = 70;

type Glitcher = {
  // Called every frame with which letters show a digit right now (and which digit), or null when the name is whole
  draw: (digits: (string | null)[] | null) => void;
  length: number;
  // When the next burst starts and, during one, when it ends
  nextAt: number;
  endsAt: number;
};

const glitchers = new Set<Glitcher>();
let timer: number | undefined;

// A calm stretch between bursts: long enough to read the name, short enough that people notice
const restMs = () => 2200 + Math.random() * 2600;
const burstMs = () => 380 + Math.random() * 320;

function frame() {
  if (document.visibilityState !== "visible") return;
  const now = performance.now();
  for (const g of glitchers) {
    if (now >= g.endsAt && g.endsAt > 0) {
      // Burst over: whole again
      g.endsAt = 0;
      g.nextAt = now + restMs();
      g.draw(null);
    } else if (g.endsAt === 0 && now >= g.nextAt) {
      g.endsAt = now + burstMs();
    }
    if (g.endsAt > 0) {
      // About 40% of the letters, different ones each frame, at least one
      const digits = Array.from({ length: g.length }, () => (Math.random() < 0.4 ? (Math.random() < 0.5 ? "0" : "1") : null));
      if (!digits.some(Boolean) && g.length > 0) digits[Math.floor(Math.random() * g.length)] = Math.random() < 0.5 ? "0" : "1";
      g.draw(digits);
    } else if (now >= g.nextAt - FRAME_MS * 3 && Math.random() < 0.15) {
      // A single letter flickers just before a burst, like it's warming up
      const one: (string | null)[] = Array(g.length).fill(null);
      one[Math.floor(Math.random() * g.length)] = Math.random() < 0.5 ? "0" : "1";
      g.draw(one);
    }
  }
}

// Start glitching a name; returns the function that stops it
export function startGlitch(length: number, draw: Glitcher["draw"]): () => void {
  const g: Glitcher = { draw, length, nextAt: performance.now() + 600 + Math.random() * 1800, endsAt: 0 };
  glitchers.add(g);
  if (timer === undefined) timer = window.setInterval(frame, FRAME_MS);
  return () => {
    glitchers.delete(g);
    if (glitchers.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
