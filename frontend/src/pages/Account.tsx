// Manage account: opened from the account menu (components/AccountMenu.tsx).
// Your bio for study buddies, notifications, the people you've blocked, and deleting your account, in that order,
// so the one you can't undo is last and set apart. Plain rows on the white page, no boxes, like the rest of the app.
import { useEffect, useState, type FormEvent } from "react";
import ConfirmDialog from "../components/ConfirmDialog";
import DeleteAccount from "../components/DeleteAccount";
import { IconCheck, IconChevronRight, IconTrash } from "../components/Icons";
import { NotificationOptions } from "../components/NotificationSettings";
import { Avatar, Button, FieldError, PageTitle, Textarea } from "../components/ui";
import { MAX_BIO_CHARS, MAX_BIO_WORDS, countWords, loadMyBio, saveBio } from "../lib/profile";
import { loadBlocked, unblock, type BlockedPerson } from "../lib/studyBuddy";
import { supabaseConfigured } from "../lib/supabase";
import { toast } from "../lib/toast";

function Account({ email }: { email: string | undefined }) {
  const [deleting, setDeleting] = useState(false);

  return (
    <main className="page acct">
      <div className="acct-head">
        {/* The same first-letter circle as the account button in the nav (AccountMenu.tsx), so not Avatar, which
            would give it a study buddy's color */}
        {email && (
          <span className="avatar avatar-xl" aria-hidden="true">
            {email[0].toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <PageTitle>Manage account</PageTitle>
          {email && <p className="acct-email">{email}</p>}
        </div>
      </div>

      <section className="acct-sec" aria-labelledby="about-title">
        <h2 id="about-title" className="acct-sec-title">
          About you
        </h2>
        {supabaseConfigured ? (
          <BioForm />
        ) : (
          <p className="set-meta">Your bio needs login. Add the Supabase keys to frontend/.env (see the README).</p>
        )}
      </section>

      <section className="acct-sec" aria-labelledby="notifications-title">
        <h2 id="notifications-title" className="acct-sec-title">
          Notifications
        </h2>
        <NotificationOptions />
      </section>

      {supabaseConfigured && (
        <section className="acct-sec" aria-label="Blocked people">
          <BlockedPeople />
        </section>
      )}

      {/* Set apart at the bottom in red, and it still asks you to type "delete" first */}
      <section className="acct-sec acct-danger" aria-label="Delete account">
        <button type="button" className="set-row set-row-btn set-row-danger" onClick={() => setDeleting(true)}>
          <IconTrash size={20} />
          <span className="set-text">
            <span className="set-label">Delete account</span>
            <span className="set-meta">With your deadlines, shared syllabi, study buddy chats and study group messages</span>
          </span>
        </button>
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
    <form onSubmit={save} className="acct-bio">
      <Textarea
        aria-label="About you"
        rows={3}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setJustSaved(false);
        }}
        maxLength={MAX_BIO_CHARS}
        disabled={saved === null}
        aria-describedby="bio-who"
        placeholder={saved === null ? "Loading…" : "Second year CS. Free most afternoons, happy to work through labs together."}
      />
      {/* Who sees it, and what to leave out: a privacy boundary, so it stays (short) */}
      <div className="acct-bio-foot">
        <p id="bio-who" className="set-meta">
          Only your study buddies see this, with your first name. Leave out your phone number and socials.
        </p>
        {/* Save and the word count only once there's something to save */}
        {changed ? (
          <span className="acct-bio-save">
            <span className={`text-xs tabular ${tooLong ? "text-danger" : "text-ink-3"}`} aria-live="polite">
              {words} / {MAX_BIO_WORDS} words
            </span>
            <Button type="submit" variant="primary" size="sm" disabled={tooLong} loading={busy}>
              Save
            </Button>
          </span>
        ) : (
          justSaved && (
            <span className="acct-saved" role="status">
              <IconCheck size={14} />
              Saved
            </span>
          )
        )}
      </div>
      {error && <FieldError>{error}</FieldError>}
    </form>
  );
}

// "Blocked people": one row, closed until clicked, then everyone you've blocked in study buddy, each with Unblock.
// Unblocking lets you be paired again in any course you share; only a chat that ended in the last day keeps
// its course closed a little longer (20261203120000_rematch_after_unmatch.sql). They aren't told either way.
function BlockedPeople() {
  // null while loading
  const [people, setPeople] = useState<BlockedPerson[] | null>(null);
  const [error, setError] = useState("");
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
      toast(`Unblocked ${person.name}`);
      setAsking(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't unblock. Please try again.");
      setAsking(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="acct-blocked">
      <summary className="set-row set-row-btn">
        <IconBlock />
        <span className="set-text">
          <span className="set-label">Blocked people</span>
        </span>
        {people !== null && people.length > 0 && <span className="set-count tabular">{people.length}</span>}
        <IconChevronRight size={18} className="acct-chevron" />
      </summary>

      <div className="acct-blocked-list">
        {error && <FieldError>{error}</FieldError>}
        {people === null ? (
          <p className="set-meta py-2">Loading…</p>
        ) : people.length === 0 ? (
          <p className="set-meta py-2">You haven't blocked anyone.</p>
        ) : (
          <ul className="rows">
            {people.map((person) => (
              <li key={person.user_id} className="set-row">
                <Avatar name={person.name} seed={person.user_id} size="lg" />
                <span className="set-text">
                  <span className="set-label">{person.name}</span>
                  <span className="set-meta">
                    {[person.course, `Blocked ${shortDate(person.blocked_at)}`, person.reported && "Reported"]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Button size="sm" disabled={busy} onClick={() => setAsking(person)}>
                  Unblock
                </Button>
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
            You could be paired with {asking.name} again in any course you share. Your old chat stays closed, and{" "}
            {asking.name} isn't told.
          </p>
          {asking.reported && <p className="mt-2">Your report stays with the Cohort team.</p>}
        </ConfirmDialog>
      )}
    </details>
  );
}

// A circle with a slash, the usual "blocked" sign, in the same line style as components/Icons.tsx
function IconBlock() {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      className="flex-none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m5.6 5.6 12.8 12.8" />
    </svg>
  );
}

// "Nov 30"
function shortDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export default Account;
