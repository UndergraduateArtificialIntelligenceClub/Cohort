import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { addSticker } from "../lib/stickers";
import {
  DEFAULT_SETTINGS,
  MAX_CAPTION,
  STICKER_SIZE,
  exportSticker,
  hasTransparency,
  loadPicture,
  renderSticker,
  type Edge,
  type Shape,
  type StickerSettings,
} from "../lib/stickerMaker";
import { IconCamera, IconRotate, IconSticker } from "./Icons";
import Sheet from "./Sheet";

// Make a sticker from a photo (lib/stickerMaker.ts does the drawing; nothing leaves the phone until Save).
// Drag to move, pinch or scroll to zoom. Shapes, background erase, the white die-cut edge and a caption.

const SHAPES: { shape: Shape; label: string; path: string }[] = [
  { shape: "cutout", label: "Cut-out", path: "M8 3c3 0 3 3 6 3s5 2 5 5-2 3-2 6-3 4-6 4-4-2-6-4-3-4-3-7 5-7 6-7Z" },
  { shape: "rounded", label: "Square", path: "M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Z" },
  { shape: "circle", label: "Circle", path: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z" },
  { shape: "heart", label: "Heart", path: "M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z" },
  { shape: "star", label: "Star", path: "m12 3 2.7 6 6.3.6-4.8 4.2 1.5 6.2L12 16.8 6.3 20l1.5-6.2L3 9.6 9.3 9 12 3Z" },
  { shape: "burst", label: "Burst", path: "M12 2l2 3 3.5-1 .5 3.5 3.5 1-1.5 3.5 1.5 3.5-3.5 1-.5 3.5-3.5-1-2 3-2-3-3.5 1L6 17l-3.5-1L4 12.5 2.5 9 6 8l.5-3.5L10 5l2-3Z" },
];

const EDGES: { edge: Edge; label: string }[] = [
  { edge: "white", label: "White" },
  { edge: "black", label: "Black" },
  { edge: "none", label: "None" },
];

type Drag = {
  x: number;
  y: number;
  px: number;
  py: number;
  pointers: Map<number, { x: number; y: number }>;
  pinch?: number;
  zoom: number;
};

export default function StickerMaker({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [settings, setSettings] = useState<StickerSettings>(DEFAULT_SETTINGS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const stage = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const drag = useRef<Drag | null>(null);

  async function open(file: Blob | null | undefined) {
    if (!file || !file.type.startsWith("image/")) {
      if (file) setError("That isn't a picture.");
      return;
    }
    setError("");
    try {
      const picture = await loadPicture(file);
      setImg(picture);
      // A cut-out (a PNG with see-through parts, like the iPhone's "Copy subject") keeps its own outline
      setSettings({ ...DEFAULT_SETTINGS, shape: hasTransparency(picture) ? "cutout" : "rounded" });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // Pasting a picture (a copied cut-out, a screenshot) opens it
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        e.preventDefault();
        open(file);
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // Redraw on the next frame whenever something changes
  useEffect(() => {
    if (!img) return;
    const frame = requestAnimationFrame(() => {
      const out = renderSticker(img, settings);
      const c = stage.current;
      if (!c) return;
      const ctx = c.getContext("2d")!;
      ctx.clearRect(0, 0, STICKER_SIZE, STICKER_SIZE);
      ctx.drawImage(out, 0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [img, settings]);

  const set = (change: Partial<StickerSettings>) => setSettings((s) => ({ ...s, ...change }));
  const place = (change: Partial<StickerSettings["placement"]>) =>
    setSettings((s) => ({ ...s, placement: { ...s.placement, ...change } }));

  // Drag to move; two fingers to zoom
  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const d: Drag = drag.current ?? {
      x: e.clientX,
      y: e.clientY,
      px: settings.placement.x,
      py: settings.placement.y,
      pointers: new Map(),
      zoom: settings.placement.zoom,
    };
    d.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (d.pointers.size === 2) {
      const [a, b] = [...d.pointers.values()];
      d.pinch = Math.hypot(a.x - b.x, a.y - b.y);
      d.zoom = settings.placement.zoom;
    }
    drag.current = d;
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || !d.pointers.has(e.pointerId)) return;
    d.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const size = e.currentTarget.getBoundingClientRect().width;
    if (d.pointers.size === 2 && d.pinch) {
      const [a, b] = [...d.pointers.values()];
      place({ zoom: Math.min(4, Math.max(0.5, (d.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / d.pinch)) });
      return;
    }
    place({ x: d.px + (e.clientX - d.x) / size, y: d.py + (e.clientY - d.y) / size });
  }

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    d.pointers.delete(e.pointerId);
    if (d.pointers.size === 0) drag.current = null;
  }

  async function save() {
    if (!img || saving) return;
    setSaving(true);
    setError("");
    try {
      const blob = await exportSticker(renderSticker(img, settings));
      const id = await addSticker(blob);
      onMade(id);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <Sheet title="Make a sticker" wide onClose={saving ? () => {} : onClose}>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          open(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          open(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="maker">
        <div className="flex flex-col gap-3">
          {img ? (
            <div
              className="maker-stage"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={(e) => place({ zoom: Math.min(4, Math.max(0.5, settings.placement.zoom * (e.deltaY > 0 ? 0.94 : 1.06))) })}
              aria-label="Sticker preview. Drag to move it."
            >
              <canvas ref={stage} width={STICKER_SIZE} height={STICKER_SIZE} />
            </div>
          ) : (
            <button
              type="button"
              className={`maker-pick${over ? " is-over" : ""}`}
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                open(e.dataTransfer.files?.[0]);
              }}
            >
              <IconSticker size={36} />
              <span className="font-semibold text-ink">Pick a photo</span>
              <span className="px-6 text-xs">Or drop one here, or paste a picture</span>
            </button>
          )}
          <div className="flex justify-center gap-2">
            <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={saving}>
              {img ? "Change photo" : "Choose photo"}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => cameraRef.current?.click()} disabled={saving}>
              <IconCamera size={14} />
              Camera
            </button>
          </div>
        </div>

        <div className="maker-controls">
          {!img ? (
            <div className="flex flex-col gap-3 text-sm text-ink-2">
              <p>
                <strong className="text-ink">Tip for iPhone:</strong> press and hold the subject of a photo in Photos, tap
                Copy, then paste it here. It comes in already cut out.
              </p>
              <p>On a plain background? Use Erase background after picking it.</p>
              <p className="text-xs text-ink-3">
                Stickers are made on your phone. Anyone you send one to can save it and use it. Don't make stickers of
                people who wouldn't want it.
              </p>
            </div>
          ) : (
            <>
              <div className="maker-row">
                <span className="eyebrow">Shape</span>
                <div className="maker-shapes" role="group" aria-label="Shape">
                  {SHAPES.map(({ shape, label, path }) => (
                    <button
                      key={shape}
                      type="button"
                      className="maker-shape"
                      aria-pressed={settings.shape === shape}
                      onClick={() => set({ shape })}
                    >
                      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d={path} />
                      </svg>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="maker-row">
                <div className="flex items-center justify-between">
                  <span className="eyebrow">Size</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => place({ turns: (settings.placement.turns + 1) % 4 })}
                  >
                    <IconRotate size={14} /> Turn
                  </button>
                </div>
                <input
                  type="range"
                  className="range"
                  min={0.5}
                  max={4}
                  step={0.01}
                  value={settings.placement.zoom}
                  aria-label="Zoom"
                  onChange={(e) => place({ zoom: Number(e.target.value) })}
                />
              </div>

              <div className="maker-row">
                <div className="flex items-center justify-between">
                  <span className="eyebrow">Erase background</span>
                  <span className="eyebrow">{settings.erase === 0 ? "Off" : settings.erase < 35 ? "Gentle" : settings.erase < 70 ? "Medium" : "Strong"}</span>
                </div>
                <input
                  type="range"
                  className="range"
                  min={0}
                  max={100}
                  value={settings.erase}
                  aria-label="Erase background strength"
                  onChange={(e) => set({ erase: Number(e.target.value) })}
                />
                <span className="text-xs text-ink-3">Clears the background's color from the edges in. Best on a plain wall or desk.</span>
              </div>

              <div className="maker-row">
                <span className="eyebrow">Edge</span>
                <div className="seg self-start" role="group" aria-label="Edge">
                  {EDGES.map(({ edge, label }) => (
                    <button key={edge} type="button" aria-pressed={settings.edge === edge} onClick={() => set({ edge })}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="maker-row">
                <span className="eyebrow">Caption</span>
                <div className="flex gap-2">
                  <input
                    className="input flex-1"
                    value={settings.caption}
                    maxLength={MAX_CAPTION}
                    placeholder="Optional, like LOCKED IN"
                    aria-label="Caption"
                    onChange={(e) => set({ caption: e.target.value })}
                  />
                  <div className="seg" role="group" aria-label="Caption position">
                    <button type="button" aria-pressed={settings.captionAt === "top"} onClick={() => set({ captionAt: "top" })}>
                      Top
                    </button>
                    <button type="button" aria-pressed={settings.captionAt === "bottom"} onClick={() => set({ captionAt: "bottom" })}>
                      Bottom
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}

          <div className="mt-auto flex justify-end gap-2">
            <button type="button" className="btn btn-quiet" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={!img || saving}>
              {saving && <span className="spinner" />}
              Save sticker
            </button>
          </div>
        </div>
      </div>
    </Sheet>
  );
}
