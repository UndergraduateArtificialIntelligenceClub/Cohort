import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { PLACE_LIMITS, fitPlace, placeOf, type MessageReaction, type StickerPlace } from "../lib/chatMessages";
import { StickerThumb } from "./ChatSticker";

// Stickers stuck on a message, like iMessage (20261226100000_stuck_stickers.sql): each is someone's sticker
// reaction with a place on the message. They're drawn over the bubble, positioned as a share of its size so they
// stay put on any screen width. While I'm sticking one (ChatThread's `placing`), mine is a draft I can drag, pinch
// to resize and turn, or move with the arrow keys, with StickBar under the message to size, turn, stick or cancel.

// How wide a sticker is at size 1
const BASE_PX = 64;

export type Placing = { sticker: string; place: StickerPlace; editing: boolean };

function placeStyle(place: StickerPlace) {
  return {
    left: `${place.x * 100}%`,
    top: `${place.y * 100}%`,
    width: `${BASE_PX * place.size}px`,
    transform: `translate(-50%, -50%) rotate(${place.turn}deg)`,
  };
}

type LayerProps = {
  reactions: MessageReaction[];
  me: string;
  nameOf: (userId: string) => string;
  placing?: Placing;
  onPlace?: (place: StickerPlace) => void;
  // My own stuck sticker, tapped: pick it up again to move it
  onMoveStuck?: (r: MessageReaction) => void;
};

export function StuckLayer({ reactions, me, nameOf, placing, onPlace, onMoveStuck }: LayerProps) {
  const stuck = reactions.filter((r) => placeOf(r) && !(placing && r.user_id === me));
  if (stuck.length === 0 && !placing) return null;
  return (
    <span className="stuck-layer">
      {stuck.map((r) => {
        const style = placeStyle(placeOf(r)!);
        const thumb = <StickerThumb id={r.sticker_id!} className="stuck-img" />;
        return r.user_id === me && onMoveStuck ? (
          <button
            key={r.user_id}
            type="button"
            className="stuck"
            style={style}
            aria-label="Your sticker. Move or remove it"
            title="Your sticker: tap to move it"
            onClick={(e) => {
              e.stopPropagation();
              onMoveStuck(r);
            }}
          >
            {thumb}
          </button>
        ) : (
          <span
            key={r.user_id}
            className="stuck"
            style={style}
            role="img"
            aria-label={`A sticker from ${r.user_id === me ? "you" : nameOf(r.user_id)}`}
            title={r.user_id === me ? "Your sticker" : `${nameOf(r.user_id)}'s sticker`}
          >
            {thumb}
          </span>
        );
      })}
      {placing && onPlace && <DraftSticker sticker={placing.sticker} place={placing.place} onPlace={onPlace} />}
    </span>
  );
}

type Drag = {
  pointers: Map<number, { x: number; y: number }>;
  // Where the pointer grabbed it, from its center, so it doesn't jump to the finger
  grab: { dx: number; dy: number };
  // Two fingers: how far apart and at what angle they started, and the place then
  pinch?: { dist: number; angle: number; start: StickerPlace };
};

function DraftSticker({ sticker, place, onPlace }: { sticker: string; place: StickerPlace; onPlace: (p: StickerPlace) => void }) {
  const drag = useRef<Drag | null>(null);
  const self = useRef<HTMLSpanElement>(null);
  // The latest place, for gestures already under way
  const latest = useRef(place);
  useLayoutEffect(() => {
    latest.current = place;
  });
  // Focused when it appears, so the keys work without a click (React only auto-focuses form fields)
  useEffect(() => {
    self.current?.focus({ preventScroll: true });
  }, []);

  // The message it's on: places are shares of its size
  const hostRect = () => (self.current?.closest(".has-stuck") as HTMLElement | null)?.getBoundingClientRect();

  function grabFrom(x: number, y: number): Drag["grab"] {
    const r = hostRect();
    if (!r) return { dx: 0, dy: 0 };
    const p = latest.current;
    return { dx: x - (r.left + p.x * r.width), dy: y - (r.top + p.y * r.height) };
  }

  function twoFingers(d: Drag) {
    const [a, b] = [...d.pointers.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  }

  function onPointerDown(e: ReactPointerEvent<HTMLSpanElement>) {
    // Not the message's own press and hold, swipe to reply or text selection
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const d: Drag = drag.current ?? { pointers: new Map(), grab: { dx: 0, dy: 0 } };
    d.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (d.pointers.size === 1) d.grab = grabFrom(e.clientX, e.clientY);
    if (d.pointers.size === 2) d.pinch = { ...twoFingers(d), start: latest.current };
    drag.current = d;
  }

  function onPointerMove(e: ReactPointerEvent<HTMLSpanElement>) {
    const d = drag.current;
    if (!d || !d.pointers.has(e.pointerId)) return;
    e.stopPropagation();
    d.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (d.pointers.size >= 2 && d.pinch) {
      const now = twoFingers(d);
      const { start } = d.pinch;
      onPlace(
        fitPlace({
          ...start,
          size: (start.size * now.dist) / d.pinch.dist,
          turn: start.turn + ((now.angle - d.pinch.angle) * 180) / Math.PI,
        }),
      );
      return;
    }
    const r = hostRect();
    if (!r) return;
    onPlace(
      fitPlace({
        ...latest.current,
        x: (e.clientX - d.grab.dx - r.left) / r.width,
        y: (e.clientY - d.grab.dy - r.top) / r.height,
      }),
    );
  }

  function onPointerEnd(e: ReactPointerEvent<HTMLSpanElement>) {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    d.pointers.delete(e.pointerId);
    if (d.pointers.size === 0) {
      drag.current = null;
      return;
    }
    // Back to one finger: it drags from where it is now
    d.pinch = undefined;
    const [left] = [...d.pointers.values()];
    d.grab = grabFrom(left.x, left.y);
  }

  // Arrows move it, + and - resize it, [ and ] turn it
  function onKeyDown(e: KeyboardEvent<HTMLSpanElement>) {
    const p = latest.current;
    const step = e.shiftKey ? 0.1 : 0.03;
    const moves: Record<string, Partial<StickerPlace>> = {
      ArrowLeft: { x: p.x - step },
      ArrowRight: { x: p.x + step },
      ArrowUp: { y: p.y - step },
      ArrowDown: { y: p.y + step },
      "+": { size: p.size + 0.1 },
      "=": { size: p.size + 0.1 },
      "-": { size: p.size - 0.1 },
      "[": { turn: p.turn - 5 },
      "]": { turn: p.turn + 5 },
    };
    const change = moves[e.key];
    if (!change) return;
    e.preventDefault();
    e.stopPropagation();
    onPlace(fitPlace({ ...p, ...change }));
  }

  return (
    <span
      ref={self}
      className="stuck is-draft"
      style={placeStyle(place)}
      tabIndex={0}
      role="application"
      aria-label="Your sticker. Drag it, or use the arrow keys to move it, plus and minus to resize, and brackets to turn"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
    >
      <StickerThumb id={sticker} className="stuck-img" />
    </span>
  );
}

type BarProps = {
  placing: Placing;
  onPlace: (place: StickerPlace) => void;
  onStick: () => void;
  onCancel: () => void;
  // Only when moving one already stuck
  onUnstick?: () => void;
};

// Under the message while sticking: size and turn (for a mouse, or anyone not pinching), then Stick or Cancel
export function StickBar({ placing, onPlace, onStick, onCancel, onUnstick }: BarProps) {
  const { place } = placing;
  const bar = useRef<HTMLDivElement>(null);
  // On the last message the bar would open under the message box
  useEffect(() => {
    bar.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);
  return (
    // Not the message's press and hold or swipe, while using the sliders
    <div ref={bar} className="stick-bar" role="group" aria-label="Stick a sticker" onPointerDown={(e) => e.stopPropagation()}>
      <p className="stick-hint">Drag it anywhere on the message. Pinch to resize or turn it.</p>
      <div className="stick-ranges">
        <label>
          <span>Size</span>
          <input
            type="range"
            className="range"
            min={PLACE_LIMITS.size[0]}
            max={PLACE_LIMITS.size[1]}
            step={0.01}
            value={place.size}
            onChange={(e) => onPlace(fitPlace({ ...place, size: Number(e.target.value) }))}
          />
        </label>
        <label>
          <span>Turn</span>
          <input
            type="range"
            className="range"
            min={PLACE_LIMITS.turn[0]}
            max={PLACE_LIMITS.turn[1]}
            step={1}
            value={place.turn}
            onChange={(e) => onPlace(fitPlace({ ...place, turn: Number(e.target.value) }))}
          />
        </label>
      </div>
      <div className="stick-actions">
        {placing.editing && onUnstick && (
          <button type="button" className="btn btn-sm btn-quiet" onClick={onUnstick}>
            Remove
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-sm btn-primary" onClick={onStick}>
          {placing.editing ? "Done" : "Stick"}
        </button>
      </div>
    </div>
  );
}
