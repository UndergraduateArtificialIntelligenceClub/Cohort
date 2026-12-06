import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import Avatar from "../components/Avatar";
import { IconUsers } from "../components/Icons";
import { MAX_FRIENDS, acceptInvite, previewInvite, type InvitePreview } from "../lib/friends";
import { supabaseConfigured } from "../lib/supabase";

// What a friend's invite link (/i/<code>) or a scanned QR code opens: whose link it is, and Connect.
// Not a tab. Logged out, the login page shows instead and keeps this address, so this opens after signing up.
// Shows the inviter's first name and picture only while the link works for you (friend_link_preview in
// supabase/migrations/20261211100000_friends.sql).

const chatLink = (conversationId: number) => `/study-buddy?conversation=${conversationId}`;

function Invite() {
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let active = true;
    previewInvite(code)
      .then((value) => active && setPreview(value))
      .catch((e) => active && setError(e instanceof Error ? e.message : "Couldn't open this invite."));
    return () => { active = false; };
  }, [code]);

  async function connect() {
    setBusy(true);
    setError("");
    try {
      navigate(chatLink(await acceptInvite(code)), { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't connect.");
      setBusy(false);
    }
  }

  const name = preview?.name ?? "";
  let body;
  if (!supabaseConfigured) {
    body = <p className="muted">Invites need login. Add the Supabase keys to frontend/.env (see the README).</p>;
  } else if (!preview) {
    body = error ? null : <p className="muted">Loading…</p>;
  } else if (preview.status === "ok") {
    body = (
      <>
        <Avatar name={name} look={preview.look} size="xl" />
        <h1 className="page-title">{name} invited you to be friends</h1>
        <p className="muted">
          You'll have a chat with {name} on Cohort, whatever courses you take. You both see each other's first name
          and picture, never your email or calendar.
        </p>
        <div className="flex w-full flex-col gap-2">
          <button type="button" className="btn btn-primary btn-lg btn-block" disabled={busy} onClick={connect}>
            {busy ? "Connecting…" : `Connect with ${name}`}
          </button>
          <Link to="/study-buddy" className="btn btn-quiet btn-block">Not now</Link>
        </div>
      </>
    );
  } else if (preview.status === "already" && preview.conversationId !== null) {
    body = (
      <>
        <Avatar name={name} look={preview.look} size="xl" />
        <h1 className="page-title">You and {name} already have a chat</h1>
        <Link to={chatLink(preview.conversationId)} replace className="btn btn-primary btn-lg btn-block">
          Open the chat
        </Link>
      </>
    );
  } else if (preview.status === "mine") {
    body = (
      <>
        <span className="icon-tile"><IconUsers /></span>
        <h1 className="page-title">This is your invite link</h1>
        <p className="muted">Send it to a friend, or show them your QR code from Add a friend on the Study buddy page.</p>
        <Link to="/study-buddy" className="btn btn-block">Go to Study buddy</Link>
      </>
    );
  } else if (preview.status === "you_full" || preview.status === "they_full") {
    body = (
      <>
        <Avatar name={name} look={preview.look} size="xl" />
        <h1 className="page-title">Can't add {name} right now</h1>
        <p className="muted">
          {preview.status === "you_full"
            ? `You have ${MAX_FRIENDS} friends, the most at once. Remove one from Study buddy to add ${name}.`
            : `${name} has ${MAX_FRIENDS} friends, the most at once.`}
        </p>
        <Link to="/study-buddy" className="btn btn-block">Go to Study buddy</Link>
      </>
    );
  } else {
    body = (
      <>
        <span className="icon-tile"><IconUsers /></span>
        <h1 className="page-title">This invite link doesn't work</h1>
        <p className="muted">It may have been replaced with a new one. Ask your friend to send you their link again.</p>
        <Link to="/study-buddy" className="btn btn-block">Go to Study buddy</Link>
      </>
    );
  }

  return (
    <main className="page">
      <section className="panel mx-auto flex max-w-md flex-col items-center gap-3 p-6 text-center">
        {error && <p role="alert" className="notice notice-error w-full">{error}</p>}
        {body}
      </section>
    </main>
  );
}

export default Invite;
