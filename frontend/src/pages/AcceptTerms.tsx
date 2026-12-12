import { useId, useRef, useState, type FormEvent } from "react";
import AuthCard, { AuthMessage, type Message } from "../components/AuthCard";
import { APP_NAME } from "../lib/config";
import { acceptTerms } from "../lib/legal";
import { useLogOut } from "../lib/logout";

// Shown by App.tsx after login, instead of the app, until the account has agreed to the Terms of Service and
// Privacy Policy (issue #61): new Google and email accounts, and accounts from before #61. Once is enough. Later
// changes to the wording never bring it back (see lib/legal.ts).
type Props = {
  email: string | undefined;
  onAccepted: () => void;
};

function AcceptTerms({ email, onAccepted }: Props) {
  const id = useId();
  // Starts unticked on purpose: agreeing has to be the user's own click
  const [agreed, setAgreed] = useState(false);
  const [agreeError, setAgreeError] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const { loggingOut, logOut } = useLogOut();
  const agreeRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (!agreed) {
      setAgreeError(true);
      agreeRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await acceptTerms();
      onAccepted();
    } catch (e) {
      // The real reason, for whoever is helping: #292 (a database refusal) looked like a bad connection here
      console.error(e);
      setMessage({ text: "Couldn't save that. Check your connection and try again.", kind: "error" });
      setBusy(false);
    }
  }

  return (
    <AuthCard
      title="Before you start"
      description={`Please read our Terms of Service and Privacy Policy and agree to them to start using ${APP_NAME}.`}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-start gap-2 text-ink-2">
            <input
              ref={agreeRef}
              id={`${id}-agree`}
              type="checkbox"
              checked={agreed}
              onChange={(e) => {
                setAgreed(e.target.checked);
                if (e.target.checked) setAgreeError(false);
              }}
              aria-invalid={agreeError}
              aria-describedby={agreeError ? `${id}-agree-error` : undefined}
              className="checkbox mt-0.5"
            />
            {/* Clicking a link inside the label opens it without ticking the box (browsers skip links in labels).
                The pages open in a new tab so this screen keeps its place; App.tsx lets them load before agreeing. */}
            <label htmlFor={`${id}-agree`}>
              I agree to the{" "}
              <a href="/terms" target="_blank" rel="noopener noreferrer" className="link">
                Terms of Service
                <span className="sr-only"> (opens in a new tab)</span>
              </a>{" "}
              and{" "}
              <a href="/privacy" target="_blank" rel="noopener noreferrer" className="link">
                Privacy Policy
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </label>
          </div>
          {agreeError && (
            <p id={`${id}-agree-error`} className="error-text text-xs">
              Please tick the box to agree first.
            </p>
          )}
        </div>

        {message && <AuthMessage message={message} />}

        <button type="submit" disabled={busy} className="btn btn-primary btn-block">
          {busy && <span className="spinner" />}
          Continue
        </button>

        {/* A way out for someone who doesn't agree, or who signed in with the wrong account */}
        <p className="muted text-center text-xs">
          {email ? `Signed in as ${email}. ` : ""}
          <button type="button" onClick={logOut} disabled={loggingOut} className="link">
            {loggingOut ? "Logging out…" : "Log out"}
          </button>
        </p>
      </form>
    </AuthCard>
  );
}

export default AcceptTerms;
