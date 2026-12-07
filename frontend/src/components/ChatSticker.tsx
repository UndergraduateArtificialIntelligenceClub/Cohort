import type { CSSProperties } from "react";
import { useStickerUrl } from "../lib/stickers";

// A sticker in a chat: no bubble, a little tilted, landing with a bounce (index.css .msg-sticker). Tapping it opens
// Save / Report (onOpen). The tilt comes from the message, so it's the same every time the chat opens.
export default function ChatSticker({
  id,
  seed,
  hidden,
  onOpen,
}: {
  id: string | null | undefined;
  seed: number;
  hidden?: boolean;
  onOpen?: () => void;
}) {
  const url = useStickerUrl(hidden ? null : id ?? null);
  if (hidden) return <span className="msg-sticker is-missing">Sticker hidden</span>;
  if (!id || url === null) return <span className="msg-sticker is-missing">Sticker unavailable</span>;
  const tilt = { "--tilt": `${((seed * 7919) % 9) - 4}deg` } as CSSProperties;
  return (
    <button type="button" className="msg-sticker" style={tilt} onClick={onOpen} aria-label="Sticker. Open for Save or Report">
      {url ? <img src={url} alt="" draggable={false} /> : <span className="skel block h-full w-full rounded-3xl" />}
    </button>
  );
}

// A small sticker, for reaction chips and the tray
export function StickerThumb({ id, className = "" }: { id: string; className?: string }) {
  const url = useStickerUrl(id);
  if (!url) return <span className={`${className} inline-block rounded-md bg-subtle`} aria-hidden="true" />;
  return <img src={url} alt="" className={className} draggable={false} />;
}
