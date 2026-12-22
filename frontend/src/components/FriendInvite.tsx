import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { encode } from "uqr";
import { inviteUrl, myInviteCode } from "../lib/friends";
import { APP_NAME } from "../lib/config";
import { hasShareSheet, openShareSheet } from "../lib/share";
import ConfirmDialog from "./ConfirmDialog";
import { IconCopy, IconScan, IconShare } from "./Icons";
import QrScanner from "./QrScanner";
import Sheet from "./Sheet";

// Add a friend (Study buddy → Friends): my invite link as a QR code to show in person, the link to copy or
// share, and the camera to scan someone else's code. Opening a link goes to pages/Invite.tsx.

// The link as a QR code, drawn as one SVG path so it stays sharp at any size. Medium error correction, so a
// code on a cracked or dim screen still reads.
function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(text, { ecc: "M", border: 2 });
    let d = "";
    qr.data.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`;
    }));
    return { size: qr.size, path: d };
  }, [text]);
  return (
    <svg className="qr-code" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="Your invite QR code">
      <path d={path} fill="currentColor" />
    </svg>
  );
}

function FriendInvite({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [scanning, setScanning] = useState(false);
  const [askingNew, setAskingNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const url = code ? inviteUrl(code) : "";
  // Only where there's a share sheet worth opening (lib/share.ts): on a computer the link and Copy are right here
  const canShare = hasShareSheet();

  useEffect(() => {
    let active = true;
    myInviteCode()
      .then((value) => active && setCode(value))
      .catch((e) => active && setError(e instanceof Error ? e.message : "Couldn't load your invite link."));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Press and hold the link to copy it.");
    }
  }

  async function share() {
    const how = await openShareSheet({ title: APP_NAME, text: `Add me as a friend on ${APP_NAME}`, url });
    if (how === "failed") setError("Couldn't open sharing. Copy the link instead.");
  }

  async function makeNew() {
    setAskingNew(false);
    setBusy(true);
    setError("");
    try {
      setCode(await myInviteCode(true));
      setNotice("Here's your new link. The old link and QR code don't work anymore.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't make a new link.");
    } finally {
      setBusy(false);
    }
  }

  // Shown in place of the sheet, so there's only ever one popup open
  if (askingNew) {
    return (
      <ConfirmDialog
        title="Make a new link?"
        confirmLabel="Make a new link"
        onCancel={() => setAskingNew(false)}
        onConfirm={makeNew}
      >
        Your current link and QR code will stop working, so nobody else can use them. Friends you already have
        stay friends.
      </ConfirmDialog>
    );
  }

  if (scanning) {
    return (
      <Sheet title="Scan a friend's code" onClose={onClose}>
        <QrScanner
          onCode={(scanned) => {
            onClose();
            navigate(`/i/${scanned}`);
          }}
          onCancel={() => setScanning(false)}
        />
      </Sheet>
    );
  }

  return (
    <Sheet title="Add a friend" onClose={onClose}>
      <p className="muted text-sm">
        Friends can chat with you here, whatever courses you take. They see your first name and picture, never your
        email or your calendar.
      </p>

      {error && <p role="alert" className="notice notice-error mt-3">{error}</p>}
      {notice && <p role="status" className="notice notice-info mt-3">{notice}</p>}

      <div className="mt-4 flex flex-col gap-3">
        {code ? <QrCode text={url} /> : !error && <p className="muted text-center">Loading…</p>}
        {code && (
          <>
            <p className="muted text-center text-xs">Show this to a friend, or send them your link.</p>
            <div className="flex gap-2">
              <input className="input min-w-0 flex-1" value={url} readOnly aria-label="Your invite link" onFocus={(e) => e.target.select()} />
              <button type="button" className="btn" onClick={copy}>
                <IconCopy size={14} />
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            {canShare && (
              <button type="button" className="btn btn-primary btn-block" onClick={share}>
                <IconShare size={14} />
                Send my link
              </button>
            )}
          </>
        )}
        <button type="button" className="btn btn-block" onClick={() => setScanning(true)}>
          <IconScan size={14} />
          Scan a friend's code
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        {code ? (
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setAskingNew(true)}>
            Make a new link
          </button>
        ) : <span />}
        <button type="button" className="btn btn-sm" onClick={onClose}>
          Done
        </button>
      </div>

    </Sheet>
  );
}

export default FriendInvite;
