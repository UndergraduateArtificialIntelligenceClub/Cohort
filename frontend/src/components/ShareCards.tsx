import { useEffect, useState } from "react";
import { inviteUrl, myInviteCode } from "../lib/friends";
import { drawCard, savePicture, shareCard, type Card } from "../lib/shareCard";
import { supabaseConfigured } from "../lib/supabase";
import { IconDownload, IconShare } from "./Icons";
import Sheet from "./Sheet";

// The share sheet for cards (lib/shareCard.ts): pick one, see it drawn in your theme, and send it to the phone's
// share sheet or save it. Opened from the term bar on the calendar (lib/moments.ts picks the cards) and after a
// lock-in.
//
// "Add my invite link" sends your friend link (lib/friends.ts) along with the picture, so someone who taps it and
// joins is connected to you. It's a tick box, on by default, because whoever opens that link logged in sees your
// first name and picture: the person sharing should see that they're sending it.

type Props = { cards: Card[]; onClose: () => void };

const SITE = "https://mycohort.ca/?utm_source=card";
const INVITE_KEY = "cohort:card-invite";

function savedInvite(): boolean {
  try {
    return localStorage.getItem(INVITE_KEY) !== "0";
  } catch {
    return true;
  }
}

function ShareCards({ cards, onClose }: Props) {
  const [picked, setPicked] = useState(0);
  const card = cards[Math.min(picked, cards.length - 1)];
  // The picture, by which card it's of, so a slow draw of one never shows under another
  const [drawn, setDrawn] = useState<{ kind: string; blob: Blob; url: string } | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [withInvite, setWithInvite] = useState(savedInvite);

  useEffect(() => {
    let stale = false;
    let url = "";
    drawCard(card)
      .then((blob) => {
        if (stale) return;
        url = URL.createObjectURL(blob);
        setDrawn({ kind: card.kind, blob, url });
        setError("");
      })
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [card]);

  const ready = drawn?.kind === card.kind ? drawn : null;

  function toggleInvite(on: boolean) {
    setWithInvite(on);
    try {
      localStorage.setItem(INVITE_KEY, on ? "1" : "0");
    } catch {
      // Storage blocked: it's asked again next time
    }
  }

  async function share() {
    if (!ready) return;
    setBusy(true);
    setNote("");
    try {
      // If the invite link can't be fetched, the picture still goes, with the site's address
      const link = withInvite && supabaseConfigured ? await myInviteCode().then(inviteUrl).catch(() => SITE) : SITE;
      const how = await shareCard(ready.blob, card, link);
      if (how === "saved") setNote("Saved to your downloads. Post it to your story or send it to a friend.");
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="Share a card" onClose={onClose}>
      {cards.length > 1 && (
        <div className="share-kinds" role="group" aria-label="Which card">
          {cards.map((c, i) => (
            <button key={c.kind} type="button" className="chip" aria-pressed={c === card} onClick={() => setPicked(i)}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      <div className="share-stage">
        {ready ? (
          <img className="share-preview" src={ready.url} alt={`${card.eyebrow}: ${card.big} ${card.note}`} />
        ) : (
          <div className="share-preview skel" role="status" aria-label="Drawing your card" />
        )}
      </div>
      {error && <p className="error-text mt-2">{error}</p>}
      <p className="muted mt-3 text-center text-sm">Drawn in your theme. Only your own numbers and course codes are on it.</p>
      {supabaseConfigured && (
        <label className="share-invite">
          <input type="checkbox" checked={withInvite} onChange={(e) => toggleInvite(e.target.checked)} />
          <span>
            Add my invite link
            <span className="muted"> · friends who join from it are connected to you, and see your first name and picture</span>
          </span>
        </label>
      )}
      <div className="share-actions">
        <button type="button" className="btn btn-primary btn-lg" disabled={!ready || busy} onClick={share}>
          {busy ? <span className="spinner" /> : <IconShare size={18} />}
          Share
        </button>
        <button
          type="button"
          className="btn btn-lg"
          disabled={!ready}
          onClick={() => ready && savePicture(ready.blob, `cohort-${card.kind}.png`)}
        >
          <IconDownload size={18} />
          Save
        </button>
      </div>
      {note && (
        <p className="muted mt-2 text-center text-sm" role="status">
          {note}
        </p>
      )}
    </Sheet>
  );
}

export default ShareCards;
