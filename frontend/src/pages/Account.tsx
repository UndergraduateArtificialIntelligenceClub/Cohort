// Manage account: opened from the account menu (components/AccountMenu.tsx).
// Your bio and links for study buddies, notifications, the people you've blocked, and deleting your account, in that order,
// so the one you can't undo is last and set apart.
import { useEffect, useState, type FormEvent } from "react";
import Avatar from "../components/Avatar";
import ConfirmDialog from "../components/ConfirmDialog";
import DeleteAccount from "../components/DeleteAccount";
import { IconChevronRight } from "../components/Icons";
import { NotificationOptions } from "../components/NotificationSettings";
import {
  MAX_BIO_CHARS,
  MAX_BIO_WORDS,
  countWords,
  loadMyBio,
  loadMyLinks,
  parseEmail,
  parseInstagram,
  parseLinkedIn,
  saveBio,
  saveLinks,
  type ProfileLinks,
} from "../lib/profile";
import { loadBlocked, unblock, type BlockedPerson } from "../lib/studyBuddy";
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

      {supabaseConfigured && (
        <section className="panel p-5" aria-labelledby="links-title">
          <h2 id="links-title" className="section-title">
            Links on your profile
          </h2>
          <LinksForm />
        </section>
      )}

      <section className="panel p-5" aria-labelledby="notifications-title">
        <h2 id="notifications-title" className="section-title mb-3">
          Notifications
        </h2>
        <NotificationOptions />
      </section>

      {supabaseConfigured && (
        <section className="panel p-5">
          <BlockedPeople />
        </section>
      )}

      {/* Set apart in red, and it still asks you to type "delete" first */}
      <section className="panel border-danger/30 p-5" aria-labelledby="danger-title">
        <h2 id="danger-title" className="section-title text-danger">
          Danger zone
        </h2>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p className="muted max-w-[52ch] text-sm">
            Permanently delete your account, your deadlines, the syllabi you've shared, your study buddy chats and
            the messages you sent in study groups.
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
        or how you like to study. Add your Instagram or LinkedIn under Links on your profile, not here. Leave out your
        phone number and anything you wouldn't tell a classmate you've just met.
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

const NO_LINKS: ProfileLinks = { instagram: "", linkedin: "", email: "" };

// "Links on your profile": Instagram and LinkedIn show as buttons in the profile popup, the email as plain text
function LinksForm() {
  // What's saved. null while loading.
  const [saved, setSaved] = useState<ProfileLinks | null>(null);
  const [draft, setDraft] = useState<ProfileLinks>(NO_LINKS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    loadMyLinks()
      .then((links) => {
        setSaved(links);
        setDraft(links);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Couldn't load your links.");
        setSaved(NO_LINKS);
      });
  }, []);

  const changed =
    saved !== null &&
    (draft.instagram.trim() !== saved.instagram ||
      draft.linkedin.trim() !== saved.linkedin ||
      draft.email.trim() !== saved.email);

  function edit(field: keyof ProfileLinks, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setJustSaved(false);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!changed || busy) return;
    const instagram = parseInstagram(draft.instagram);
    const linkedin = parseLinkedIn(draft.linkedin);
    const email = parseEmail(draft.email);
    if (instagram === null) return setError("That doesn't look like an Instagram username.");
    if (linkedin === null) return setError("That doesn't look like a LinkedIn profile link.");
    if (email === null) return setError("That doesn't look like an email address.");
    setBusy(true);
    setError("");
    try {
      const links = await saveLinks({ instagram, linkedin, email });
      setSaved(links);
      setDraft(links);
      setJustSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save your links.");
    } finally {
      setBusy(false);
    }
  }

  const loading = saved === null;

  return (
    <form onSubmit={save} className="mt-1 flex flex-col gap-3">
      <p className="muted text-sm">Only study buddies you're matched with see these, on your profile.</p>
      <label className="field">
        <span className="field-label">Instagram</span>
        <input
          className="input"
          value={draft.instagram}
          onChange={(e) => edit("instagram", e.target.value)}
          disabled={loading || busy}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={loading ? "Loading…" : "@username or link"}
        />
      </label>
      <label className="field">
        <span className="field-label">LinkedIn</span>
        <input
          className="input"
          value={draft.linkedin}
          onChange={(e) => edit("linkedin", e.target.value)}
          disabled={loading || busy}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={loading ? "Loading…" : "linkedin.com/in/your-name"}
        />
      </label>
      <label className="field">
        <span className="field-label">Email</span>
        <input
          className="input"
          type="email"
          value={draft.email}
          onChange={(e) => edit("email", e.target.value)}
          disabled={loading || busy}
          placeholder={loading ? "Loading…" : "you@ualberta.ca"}
        />
        <span className="text-xs text-ink-3">Doesn't have to be the email you log in with.</span>
      </label>
      <div className="flex items-center justify-end gap-2">
        {justSaved && !changed && <span className="muted text-sm">Saved</span>}
        <button type="submit" className="btn btn-primary btn-sm" disabled={!changed || busy}>
          {busy && <span className="spinner" />}
          Save
        </button>
      </div>
      {error && <p className="error-text">{error}</p>}
    </form>
  );
}

// "Blocked people": closed until clicked, then lists everyone you've blocked in study buddy, each with Unblock.
// Unblocking lets you be paired again in any course you share; only a chat that ended in the last day keeps
// its course closed a little longer (20261203120000_rematch_after_unmatch.sql). They aren't told either way.
function BlockedPeople() {
  // null while loading
  const [people, setPeople] = useState<BlockedPerson[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Unblock was pressed for this person: asks first
  const [asking, setAsking] = useState<BlockedPerson | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadBlocked()
      .then(setPeople)
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Couldn't load the people you've blocked.");
        setPeople([]);
      });
  }, []);

  async function confirmUnblock() {
    if (!asking) return;
    const person = asking;
    setBusy(true);
    setError("");
    try {
      await unblock(person.user_id);
      setPeople((current) => current?.filter((p) => p.user_id !== person.user_id) ?? null);
      setNotice(`You unblocked ${person.name}.`);
      setAsking(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't unblock. Please try again.");
      setAsking(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
        <span>
          <h2 className="section-title inline">Blocked people</h2>
          {people !== null && people.length > 0 && <span className="muted ml-2 text-sm">{people.length}</span>}
        </span>
        <IconChevronRight className="text-ink-3 transition-transform group-open:rotate-90" />
      </summary>

      <div className="mt-2">
        <p className="muted text-sm">
          People you've blocked in study buddy. They aren't told if you block or unblock them.
        </p>
        {notice && <p className="mt-2 text-sm">{notice}</p>}
        {error && <p className="error-text mt-2">{error}</p>}
        {people === null ? (
          <p className="muted mt-3 text-sm">Loading…</p>
        ) : people.length === 0 ? (
          <p className="muted mt-3 text-sm">You haven't blocked anyone.</p>
        ) : (
          <ul className="mt-3">
            {people.map((person) => (
              <li key={person.user_id} className="flex items-center gap-3 border-t border-border py-3">
                <Avatar name={person.name} size="lg" />
                <span className="row-text">
                  <span className="row-title">{person.name}</span>
                  <span className="row-meta">
                    {[person.course, `Blocked ${shortDate(person.blocked_at)}`, person.reported && "Reported"]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setAsking(person)}>
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {asking && (
        <ConfirmDialog
          title={`Unblock ${asking.name}?`}
          confirmLabel="Unblock"
          busy={busy}
          onCancel={() => setAsking(null)}
          onConfirm={confirmUnblock}
        >
          <p>
            You could be paired with {asking.name} again in any course you share. Your old chat stays closed.
          </p>
          {asking.reported && <p className="mt-2">Your report stays with the Cohort team.</p>}
        </ConfirmDialog>
      )}
    </details>
  );
}

// "Nov 30"
function shortDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export default Account;
