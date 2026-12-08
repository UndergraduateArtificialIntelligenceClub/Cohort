import { useEffect, useState, type FormEvent } from "react";
import { useMe } from "../lib/avatar";
import {
  MAX_DISPLAY_NAME,
  NAME_CHANGE_DAYS,
  cleanName,
  loadMyName,
  nameProblem,
  nextChangeAt,
  saveDisplayName,
  type MyName,
} from "../lib/displayName";
import Sheet from "./Sheet";

// "Your name" from Your profile on Manage account: pick the name classmates see, or go back to your first name.
// The rules are in lib/displayName.ts and the database.
export default function NameEditor({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const [saved, setSaved] = useState<MyName | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    loadMyName()
      .then((n) => {
        if (!live) return;
        setSaved(n);
        setDraft(n.display_name ?? "");
      })
      .catch((e: Error) => {
        if (!live) return;
        setError(e.message);
        setSaved({ display_name: null, display_name_changed_at: null });
      });
    return () => {
      live = false;
    };
  }, []);

  const accountName = me?.accountName ?? "your first name";
  // An email account from before signup asked for a first name has none to go back to
  const hasAccountName = me?.accountNamed ?? true;
  const clean = cleanName(draft);
  const problem = nameProblem(draft);
  const lockedUntil = saved ? nextChangeAt(saved.display_name_changed_at, now) : null;
  const changed = saved !== null && clean !== (saved.display_name ?? "");
  // A new name can wait a week; going back to your first name can't
  const blocked = !!lockedUntil && clean !== "" && changed;
  const until = lockedUntil?.toLocaleDateString("en-CA", { month: "long", day: "numeric", timeZone: "America/Edmonton" });

  async function save(name: string | null) {
    setBusy(true);
    setError("");
    try {
      await saveDisplayName(name);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!changed || problem || blocked || busy) return;
    save(clean || null);
  }

  return (
    <Sheet title="Your name" onClose={busy ? () => {} : onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <p className="muted text-sm">
          What classmates see in chats, group chats and on your invite link.{" "}
          {hasAccountName
            ? `Leave it empty to use ${accountName}, the first name from your account.`
            : "Until you add one, they see “Classmate”."}
        </p>
        <label className="field">
          <span className="sr-only">Name classmates see</span>
          <input
            className="input"
            value={draft}
            maxLength={MAX_DISPLAY_NAME + 10}
            placeholder={saved === null ? "Loading…" : hasAccountName ? accountName : "Your first name"}
            disabled={saved === null}
            autoComplete="nickname"
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <div className="flex items-start justify-between gap-3 text-xs">
          <span className={problem || blocked ? "text-danger" : "text-ink-3"} aria-live="polite">
            {problem ??
              (lockedUntil
                ? `You can change it again on ${until}, or go back to ${accountName} any time.`
                : `Letters only, up to ${MAX_DISPLAY_NAME}. You can change it once every ${NAME_CHANGE_DAYS} days.`)}
          </span>
          <span className={`shrink-0 ${[...clean].length > MAX_DISPLAY_NAME ? "text-danger" : "text-ink-3"}`}>
            {[...clean].length}/{MAX_DISPLAY_NAME}
          </span>
        </div>
        {error && <p className="error-text">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {saved?.display_name ? (
            <button type="button" className="btn btn-sm btn-quiet" disabled={busy} onClick={() => save(null)}>
              Use {accountName}
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-sm btn-primary" disabled={!changed || !!problem || blocked || busy}>
              {busy && <span className="spinner" />}
              Save
            </button>
          </div>
        </div>
      </form>
    </Sheet>
  );
}
