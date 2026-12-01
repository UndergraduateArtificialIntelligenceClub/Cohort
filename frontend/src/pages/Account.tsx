// Manage account: opened from the account menu (components/AccountMenu.tsx).
// Your bio for study buddies, notifications, and deleting your account, in that order, so the one you can't
// undo is last and set apart.
import { useEffect, useState, type FormEvent } from "react";
import DeleteAccount from "../components/DeleteAccount";
import { NotificationOptions } from "../components/NotificationSettings";
import { MAX_BIO_CHARS, MAX_BIO_WORDS, countWords, loadMyBio, saveBio } from "../lib/profile";
import { supabaseConfigured } from "../lib/supabase";

function Account({ email }: { email: string | undefined }) {
  const [deleting, setDeleting] = useState(false);

  return (
    <main className="page flex max-w-2xl flex-col gap-4">
      <div className="page-head mb-0">
        <div>
          <h1 className="page-title">Manage account</h1>
          {email && <p className="page-sub">Signed in as {email}</p>}
        </div>
      </div>

      <section className="panel p-5" aria-labelledby="about-title">
        <h2 id="about-title" className="section-title">
          About you
        </h2>
        {supabaseConfigured ? (
          <BioForm />
        ) : (
          <p className="muted mt-2 text-sm">Your bio needs login. Add the Supabase keys to frontend/.env (see the README).</p>
        )}
      </section>

      <section className="panel p-5" aria-labelledby="notifications-title">
        <h2 id="notifications-title" className="section-title mb-3">
          Notifications
        </h2>
        <NotificationOptions />
      </section>

      {/* Set apart in red, and it still asks you to type "delete" first */}
      <section className="panel border-danger/30 p-5" aria-labelledby="danger-title">
        <h2 id="danger-title" className="section-title text-danger">
          Danger zone
        </h2>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p className="muted max-w-[52ch] text-sm">
            Permanently delete your account, your deadlines, the syllabi you've shared and your study buddy chats.
          </p>
          <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>
            Delete account
          </button>
        </div>
      </section>

      {deleting && <DeleteAccount onClose={() => setDeleting(false)} />}
    </main>
  );
}

// "About you": shown to your study buddies in the profile popup (components/BuddyProfile.tsx), nobody else
function BioForm() {
  // What's saved. null while loading.
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    loadMyBio()
      .then((bio) => {
        setSaved(bio);
        setDraft(bio);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Couldn't load your bio.");
        setSaved("");
      });
  }, []);

  const words = countWords(draft);
  const tooLong = words > MAX_BIO_WORDS;
  const changed = saved !== null && draft.trim() !== saved;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!changed || tooLong || busy) return;
    setBusy(true);
    setError("");
    try {
      const bio = await saveBio(draft);
      setSaved(bio);
      setDraft(bio);
      setJustSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save your bio.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-1 flex flex-col gap-2">
      <p className="muted text-sm">
        Your study buddies see this with your first name. Nobody else does. Say what you're studying, when you're free
        or how you like to study. Leave out your phone number, socials and anything you wouldn't tell a classmate
        you've just met.
      </p>
      <label className="field">
        <span className="sr-only">About you</span>
        <textarea
          className="input h-32 py-2"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setJustSaved(false);
          }}
          maxLength={MAX_BIO_CHARS}
          disabled={saved === null}
          placeholder={saved === null ? "Loading…" : "Second year CS. Free most afternoons, happy to work through labs together."}
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-xs ${tooLong ? "text-danger" : "text-ink-3"}`} aria-live="polite">
          {words} / {MAX_BIO_WORDS} words
        </span>
        <div className="flex items-center gap-2">
          {justSaved && !changed && <span className="muted text-sm">Saved</span>}
          <button type="submit" className="btn btn-primary btn-sm" disabled={!changed || tooLong || busy}>
            {busy && <span className="spinner" />}
            Save
          </button>
        </div>
      </div>
      {error && <p className="error-text">{error}</p>}
    </form>
  );
}

export default Account;
