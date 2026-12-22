import { useEffect, useId, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { AuthMessage, type Message } from "../components/AuthCard";
import Glider from "../components/Glider";
import { GoogleIcon, IconArrowRight, IconCheck, IconExternal, IconEye, IconEyeOff, Logo } from "../components/Icons";
import InstallCard from "../components/InstallCard";
import LoginDemo from "../components/LoginDemo";
import { APP_NAME } from "../lib/config";
import { alreadyRegistered, authErrorText, returnUrl, supabase } from "../lib/supabase";
import ForgotPassword from "./ForgotPassword";

// Login and signup with @ualberta.ca emails: issue #31. Continue with Google: issue #65.
// Shown by App.tsx instead of the whole app when nobody is logged in (no route of its own).
// The real domain check is the Supabase signup hook in supabase/migrations/. The check here just gives a faster message.
// The same hook also blocks new Google accounts that aren't @ualberta.ca.
// Laid out like the app it opens: the floating bar, a big tight headline, and the sign-in card and demo as panels,
// built from the shared classes (.nav, .panel, .btn, .input, .seg) so it follows the app's look, dark mode and any
// theme this device remembers. Its own few rules are under "Login page" in index.css.
const SCHOOL_DOMAIN = "ualberta.ca";
// Sign-up is UAlberta-only, so visitors (recruiters, mostly) get a hosted walkthrough instead
const TOUR_URL = "https://cohort-landing-pg.vercel.app/";
// "Forgot password?" gets its own address, so the phone's Back button returns to sign in instead of leaving
// the site (#70). Shown here rather than as a route in App.tsx, so it keeps the email typed on this page.
const FORGOT_PATH = "/forgot-password";

type Mode = "signin" | "signup";
// Which button is waiting, so only that one shows a spinner
type Busy = Mode | "google" | null;

// If Supabase rejected a Google login (e.g. the signup hook blocked a non-UAlberta account),
// it sends the browser back here with ?error_description=... or #error_description=...
function oauthError(): Message | null {
  const params = new URLSearchParams(window.location.search + "&" + window.location.hash.slice(1));
  const text = params.get("error_description");
  // Supabase always sends an error code with it. Text alone is someone's made-up link ("?error_description=
  // Sign in at another site"), which would otherwise show in our own error box.
  if (!text || !(params.get("error") || params.get("error_code"))) return null;
  return { text: text.slice(0, 200), kind: "error" };
}

const FACTS = [
  "Reads PDFs and pasted text",
  "Nothing is added until you confirm it",
  "Use deadlines a classmate already shared",
  "Find a study buddy in the same course",
];

function Login() {
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState<Message | null>(oauthError);
  const [busy, setBusy] = useState<Busy>(null);
  const location = useLocation();
  const navigate = useNavigate();
  // Opened from a friend's invite link (/i/<code>): the address is kept, so the invite opens once they're in
  // (pages/Invite.tsx). Most people a friend invites are new, so the card starts on Create account.
  const invited = location.pathname.startsWith("/i/");
  // One form, switched between signing in and creating an account, so Enter and password managers do the right one
  const [mode, setMode] = useState<Mode>(invited ? "signup" : "signin");

  function switchTo(next: Mode) {
    if (next === mode) return;
    setMode(next);
    setMessage(null);
  }

  // Clear a Google error out of the address bar so a refresh doesn't show it again. Only the error goes:
  // the rest of the address is the page they were going to, which opens once they sign in (#67).
  useEffect(() => {
    if (!oauthError()) return;
    const url = new URL(window.location.href);
    for (const key of ["error", "error_code", "error_description"]) url.searchParams.delete(key);
    url.hash = "";
    window.history.replaceState(null, "", url);
  }, []);

  // Back from Google's page without signing in: the browser shows this page as it was left (its back/forward
  // cache), with "Opening Google…" still spinning and every button disabled until a refresh. Put it back as new.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  async function signInWithGoogle() {
    setMessage(null);
    setBusy("google");
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        // hd tells Google to only offer UAlberta accounts in its account picker. It's only a hint, the signup hook enforces it.
        // Google sends the user back to the page they were on (see returnUrl for Supabase's Redirect URLs)
        options: { redirectTo: returnUrl(), queryParams: { hd: SCHOOL_DOMAIN } },
      });
      if (error) {
        setMessage({ text: authErrorText(error), kind: "error" });
        setBusy(null);
      }
      // On success the browser is already leaving for Google, so keep the button disabled
    } catch {
      setMessage({ text: "Something went wrong. Check your connection and try again.", kind: "error" });
      setBusy(null);
    }
  }

  async function submit() {
    setMessage(null);
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !password) {
      setMessage({ text: "Enter your email and password.", kind: "error" });
      return;
    }
    if (mode === "signup" && !cleanEmail.endsWith(`@${SCHOOL_DOMAIN}`)) {
      setMessage({ text: `Please sign up with your @${SCHOOL_DOMAIN} email.`, kind: "error" });
      return;
    }
    setBusy(mode);
    try {
      if (mode === "signin") {
        // On success App.tsx sees the new session and shows the app, so there's nothing else to do here
        const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (error) {
          const text =
            error.code === "email_not_confirmed"
              ? "Please confirm your email first. Check your inbox for the link."
              : authErrorText(error);
          setMessage({ text, kind: "error" });
        }
      } else {
        // The confirmation link brings the user back to the page they were on (see returnUrl)
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          // No name here: email signups are asked "What should classmates call you?" on the guided tour's
          // Classmates card instead (components/Tour.tsx), so making an account is just email and password
          options: { emailRedirectTo: returnUrl() },
        });
        if (error) {
          setMessage({ text: authErrorText(error), kind: "error" });
        } else if (alreadyRegistered(data.user)) {
          // No email is sent for this, so don't say one was. The password stays typed in and the card switches to
          // Sign in, since the next step is usually pressing that. Google is named because an account made with
          // Google has no password.
          setMode("signin");
          setMessage({
            text: "You already have an account with this email. Sign in instead, with Google if that's how you signed up, or use Forgot password.",
            kind: "error",
          });
        } else if (!data.session) {
          // Email confirmation is on, so there's no session until they click the link. Signing in is what's next.
          setPassword("");
          setMode("signin");
          setMessage({ text: "Check your email to confirm your account, then sign in.", kind: "info" });
        }
      }
    } catch {
      // Supabase usually returns problems as `error` above. This catches anything unexpected so the button never stays stuck.
      setMessage({ text: "Something went wrong. Check your connection and try again.", kind: "error" });
    } finally {
      setBusy(null);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submit();
  }

  if (location.pathname === FORGOT_PATH) {
    // Came from this page: step back, so Back afterwards doesn't return to the reset form.
    // Opened straight from a link ("default" is the first page this tab loaded): go to sign in instead of leaving.
    const back = () => (location.key === "default" ? navigate("/", { replace: true }) : navigate(-1));
    // The reset link should open the page they were on before Forgot password (#67), not this form's address
    const from = (location.state as { from?: string } | null)?.from ?? "/";
    return <ForgotPassword email={email} returnTo={window.location.origin + from} onBack={back} />;
  }

  const signingUp = mode === "signup";
  return (
    // flex-1 (not full screen height) leaves room for the Terms/Privacy footer that App.tsx puts under this page
    <div className="flex flex-1 flex-col">
      {/* The app's floating bar, with the one thing a visitor can do without an account */}
      <header className="nav-wrap">
        <div className="nav">
          <span className="brand">
            <Logo />
            <span className="brand-name">{APP_NAME}</span>
          </span>
          <div className="nav-right">
            <span className="muted text-sm max-md:hidden">Just exploring?</span>
            <a href={TOUR_URL} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
              Take a tour
              <IconExternal size={13} />
            </a>
          </div>
        </div>
      </header>

      <main className="login">
        {/* On one column, display: contents lets the sign-in card sit between the headline and the demo */}
        <section className="login-intro">
          <div>
            <p className="eyebrow">
              <i className="dot login-dot" />
              For University of Alberta students
            </p>
            <h1 className="login-title">Every deadline from your syllabi, on one calendar.</h1>
            <p className="login-sub">
              Upload a course syllabus and {APP_NAME} finds the assignments, labs, quizzes and exams in it. You check
              each date before it's saved.
            </p>
          </div>
          <LoginDemo />
          <ul className="login-facts">
            {FACTS.map((fact) => (
              <li key={fact}>
                <span>
                  <IconCheck size={12} />
                </span>
                {fact}
              </li>
            ))}
          </ul>
        </section>

        {/* Phones only: add Cohort to the Home Screen before signing in. Sits just above the sign-in card. */}
        <InstallCard />

        <section aria-labelledby={`${id}-heading`} className="panel login-card">
          <div className="seg" role="group" aria-label="Sign in or create an account">
            <Glider className="seg-glider" selector='[aria-pressed="true"]' />
            <button type="button" aria-pressed={!signingUp} disabled={busy !== null} onClick={() => switchTo("signin")}>
              Sign in
            </button>
            <button type="button" aria-pressed={signingUp} disabled={busy !== null} onClick={() => switchTo("signup")}>
              Create account
            </button>
          </div>

          <div>
            <h2 id={`${id}-heading`} className="modal-title">
              {signingUp ? "Create your account" : "Welcome back"}
            </h2>
            <p className="muted mt-1">
              {signingUp ? `Sign up with your @${SCHOOL_DOMAIN} email.` : `Use your @${SCHOOL_DOMAIN} account.`}
            </p>
            {invited && (
              <p className="notice notice-info mt-3">
                A friend invited you to {APP_NAME}. Sign in or create an account to connect with them.
              </p>
            )}
          </div>

          {/* Works for both signing in and creating an account */}
          <button type="button" onClick={signInWithGoogle} disabled={busy !== null} className="btn btn-lg btn-block">
            {busy === "google" ? <span className="spinner" /> : <GoogleIcon />}
            {busy === "google" ? "Opening Google…" : "Continue with Google"}
          </button>

          <div className="login-or">or with your email</div>

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            <div className="field">
              <label htmlFor={`${id}-email`} className="field-label">
                Email
              </label>
              <input
                id={`${id}-email`}
                type="email"
                autoComplete="email"
                placeholder={`you@${SCHOOL_DOMAIN}`}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input"
              />
            </div>

            <div className="field">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor={`${id}-password`} className="field-label">
                  Password
                </label>
                {/* Stays on the label's row, where people look for it. Not while creating an account: there's no
                    password to have forgotten yet. */}
                {!signingUp && (
                  <button
                    type="button"
                    onClick={() => navigate(FORGOT_PATH, { state: { from: location.pathname + location.search } })}
                    disabled={busy !== null}
                    className="link text-xs no-underline hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  id={`${id}-password`}
                  type={showPassword ? "text" : "password"}
                  autoComplete={signingUp ? "new-password" : "current-password"}
                  placeholder={signingUp ? "At least 6 characters" : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="icon-btn absolute top-1/2 right-1.5 -translate-y-1/2"
                >
                  {showPassword ? <IconEyeOff /> : <IconEye />}
                </button>
              </div>
            </div>

            {message && <AuthMessage message={message} />}

            <button type="submit" disabled={busy !== null} className="btn btn-primary btn-lg btn-block">
              {busy === mode && <span className="spinner" />}
              {signingUp ? "Create account" : "Sign in"}
              {busy !== mode && <IconArrowRight size={16} />}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}

export default Login;
