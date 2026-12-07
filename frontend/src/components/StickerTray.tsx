import { useEffect, useState } from "react";
import { MAX_STICKERS, loadTray, removeFromTray, type TraySticker } from "../lib/stickers";
import { StickerThumb } from "./ChatSticker";
import { IconPlus, IconX } from "./Icons";
import Sheet from "./Sheet";
import StickerMaker from "./StickerMaker";

// My stickers (made and saved), to send in a chat or react with. "Make one" opens the maker; a new sticker is
// picked straight away. Remove takes one out of the tray (it stays where it was already sent).
export default function StickerTray({
  title = "Stickers",
  onPick,
  onClose,
}: {
  title?: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [tray, setTray] = useState<TraySticker[] | null>(null);
  const [error, setError] = useState("");
  const [making, setMaking] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let live = true;
    loadTray()
      .then((t) => live && setTray(t))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, []);

  if (making) {
    return (
      <StickerMaker
        onClose={() => setMaking(false)}
        onMade={(id) => {
          setMaking(false);
          onPick(id);
        }}
      />
    );
  }

  const mine = (tray ?? []).filter((s) => s.mine).length;

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="tray">
        {error && <p className="error-text">{error}</p>}
        <div className="flex items-center justify-between">
          <span className="eyebrow">
            {tray ? `${mine}/${MAX_STICKERS} made · ${tray.length - mine} saved` : "Loading"}
          </span>
          {tray && tray.length > 0 && (
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => setEditing((v) => !v)}>
              {editing ? "Done" : "Edit"}
            </button>
          )}
        </div>
        <div className="tray-grid">
          <button type="button" className="tray-item is-make" onClick={() => setMaking(true)}>
            <IconPlus size={20} />
            Make one
          </button>
          {tray === null &&
            [0, 1, 2, 3, 4].map((i) => <span key={i} className="tray-item skel" aria-hidden="true" />)}
          {tray?.map((sticker) => (
            <div key={sticker.id} className="tray-item" role="presentation">
              <button
                type="button"
                className="h-full w-full border-0 bg-transparent p-0"
                aria-label={sticker.mine ? "Your sticker" : "A saved sticker"}
                onClick={() => (editing ? undefined : onPick(sticker.id))}
              >
                <StickerThumb id={sticker.id} className="h-full w-full object-contain" />
              </button>
              {editing && (
                <button
                  type="button"
                  className="tray-remove"
                  style={{ opacity: 1 }}
                  aria-label={sticker.mine ? "Remove from your stickers" : "Unsave"}
                  onClick={async () => {
                    try {
                      await removeFromTray(sticker);
                      setTray((t) => t?.filter((x) => x.id !== sticker.id) ?? null);
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  <IconX size={12} />
                </button>
              )}
            </div>
          ))}
        </div>
        {tray?.length === 0 && (
          <p className="muted text-sm">
            Turn any photo into a sticker: your face, your cat, your prof's slide. Tap a sticker someone sends you to save
            it.
          </p>
        )}
      </div>
    </Sheet>
  );
}
