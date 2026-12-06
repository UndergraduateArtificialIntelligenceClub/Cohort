import { useEffect, useEffectEvent, useRef } from "react";
import { createPortal } from "react-dom";
import { IconDownload, IconX } from "./Icons";

// A picture from a chat, big and centred over the page, like WhatsApp and Discord, instead of opening a new tab.
// Escape, the X or a tap outside the picture closes it. Rendered into <body>, so a chat message's swipe (a CSS
// transform) can't shift it.
type Props = { src: string; name: string; onDownload: () => void; onClose: () => void };

export default function ImageViewer({ src, name, onDownload, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  // Set up once while open, even though the parent passes a new onClose each render
  const close = useEffectEvent(() => onClose());

  useEffect(() => {
    // Keyboard focus comes back to the picture in the chat when this closes
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    window.addEventListener("keydown", onKeyDown);
    // The page behind doesn't scroll while it's open
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
      before?.focus();
    };
  }, []);

  return createPortal(
    <div
      className="image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="image-viewer-bar">
        <span className="image-viewer-name">{name}</span>
        <button type="button" className="icon-btn" aria-label={`Download ${name}`} title="Download" onClick={onDownload}>
          <IconDownload size={20} />
        </button>
        <button ref={closeRef} type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <IconX size={20} />
        </button>
      </div>
      <img src={src} alt={name} draggable={false} onClick={(e) => e.stopPropagation()} />
    </div>,
    document.body
  );
}
