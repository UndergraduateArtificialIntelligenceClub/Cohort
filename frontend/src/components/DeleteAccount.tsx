import { useEffect, useState, type FormEvent } from "react";
import { deleteMyChatFiles } from "../lib/chatMessages";
import { API } from "../lib/config";
import { logOut } from "../lib/logout";
import { authHeaders, NETWORK_ERROR } from "../lib/supabase";
import Sheet from "./Sheet";

// The word you type to unlock the delete button.
const CONFIRM_WORD = "delete";
// The backend is on Render, which puts it to sleep when nobody's used it for a while, and waking it takes up to
// a minute. Past this, stop waiting so the sheet doesn't say "Deleting…" forever (#70).
const GIVE_UP_MS = 90_000;
// When to say why it's taking a while
const SLOW_MS = 5_000;

// Files sent in chats are deleted first, since storage keeps them after the account is gone. Then DELETE /account
// removes the login and triggers the database's account cleanup.
// You have to type "delete" first, so someone who opens this out of curiosity can't delete
// their account by clicking the red button without reading. Any capitals count, because
// phones often capitalize the first letter.
function DeleteAccount({ onClose }: { onClose: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState("");
  const [slow, setSlow] = useState(false);
  const confirmed = typed.trim().toLowerCase() === CONFIRM_WORD;

  // Wake the backend while they read and type, so deleting doesn't also wait for it to start (#70)
  useEffect(() => {
    fetch(`${API}/`).catch(() => {});
  }, []);

  async function handleDelete(e: FormEvent) {
    e.preventDefault();
    if (!confirmed || deleting) return;
    setDeleting(true);
    setError("");
    const slowTimer = setTimeout(() => setSlow(true), SLOW_MS);
    try {
      await deleteMyChatFiles();
      const res = await fetch(`${API}/account`, {
        method: "DELETE",
        headers: await authHeaders(),
        signal: AbortSignal.timeout(GIVE_UP_MS),
      });
      if (!res.ok) {
        let message = `Server error (${res.status})`;
        try {
          const body = await res.json();
          if (body.detail) message = body.detail;
        } catch {
          // the body wasn't JSON, so keep the generic message
        }
        throw new Error(message);
      }
      await logOut();
    } catch (e) {
      // fetch throws a TypeError ("Failed to fetch") when the server can't be reached at all
      if (e instanceof TypeError) setError(NETWORK_ERROR);
      else if (e instanceof DOMException && e.name === "TimeoutError")
        setError("The server didn't answer. Try again in a minute.");
      else setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      setDeleting(false);
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
    }
  }

  return (
    <Sheet title="Delete your account?" onClose={deleting ? () => {} : onClose}>
      <p className="mb-3">
        This deletes your account, your deadlines, the syllabi you've shared, your study-buddy chats, the
        messages you sent in study groups and the files you sent in chats. This can't be undone.
      </p>
      <form onSubmit={handleDelete}>
        <label className="field mb-3">
          <span className="field-label">Type "{CONFIRM_WORD}" to confirm</span>
          <input
            className="input"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={CONFIRM_WORD}
            disabled={deleting}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        {error && <p className="error-text mb-3">{error}</p>}
        {slow && <p className="muted mb-3">Waking up the server. This can take up to a minute.</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={deleting}>
            Cancel
          </button>
          <button type="submit" className="btn btn-danger" disabled={!confirmed || deleting}>
            {deleting ? "Deleting…" : "Delete account"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

export default DeleteAccount;
