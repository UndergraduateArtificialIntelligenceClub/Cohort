import { useEffect, useId, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { GoogleIcon, IconAlert, IconChevronRight, IconExternal, IconEye, IconEyeOff, IconInfo, Logo } from "../components/Icons";
import InstallCard from "../components/InstallCard";
import LoginPreview from "../components/LoginPreview";
import { Button, Field, FieldLabel, Input, Notice } from "../components/ui";
import { APP_NAME } from "../lib/config";
import { authErrorText, returnUrl, supabase } from "../lib/supabase";
import ForgotPassword from "./ForgotPassword";

// Login and signup with @ualberta.ca emails: issue #31. Continue with Google: issue #65.
// Shown by App.tsx instead of the whole app when nobody is logged in (no route of its own).
// The real domain check is the Supabase signup hook in supabase/migrations/. The check here just gives a faster message.
// The same hook also blocks new Google accounts that aren't @ualberta.ca.
// One promise and one way in: the headline and Continue with Google, with email and password one tap away (they open
// by themselves when there's a message to show). Beside it, a live preview of the calendar (components/LoginPreview.tsx)
// so you can see the app before signing in. Colors and fonts come from the shared tokens in index.css.
const SCHOOL_DOMAIN = "ualberta.ca";
// Sign-up is UAlberta-only, so visitors (recruiters, mostly) get a hosted walkthrough instead
const TOUR_URL = "https://cohort-landing-pg.vercel.app/";
// "Forgot password?" gets its own address, so the phone's Back button returns to sign in instead of leaving
// the site (#70). Shown here rather than as a route in App.tsx, so it keeps the email typed on this page.
const FORGOT_PATH = "/forgot-password";

type Mode = "signin" | "signup";
type Message = { text: string; kind: "error" | "info" };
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

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

function Login() {
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState<Message | null>(oauthError);
  const [busy, setBusy] = useState<Busy>(null);
  const location = useLocation();
  const navigate = useNavigate();
  // Email and password stay folded behind "Use email instead" until asked for
  const [useEmail, setUseEmail] = useState(false);

  // Clear a Google error out of the address bar so a refresh doesn't show it again. Only the error goes:
  // the rest of the address is the page they were going to, which opens once they sign in (#67).
  useEffect(() => {
    if (!oauthError()) return;
    const url = new URL(window.location.href);
    for (const key of ["error", "error_code", "error_description"]) url.searchParams.delete(key);
    url.hash = "";
    window.history.replaceState(null, "", url);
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

  // "Sign in" submits the form (so Enter works); "Create account" calls this with "signup"
  async function submit(mode: Mode) {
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
          options: { emailRedirectTo: returnUrl() },
        });
        if (error) {
          setMessage({ text: authErrorText(error), kind: "error" });
        } else if (!data.session) {
          // Email confirmation is on, so there's no session until they click the link
          setPassword("");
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
    submit("signin");
  }

  if (location.pathname === FORGOT_PATH) {
    // Came from this page: step back, so Back afterwards doesn't return to the reset form.
    // Opened straight from a link ("default" is the first page this tab loaded): go to sign in instead of leaving.
    const back = () => (location.key === "default" ? navigate("/", { replace: true }) : navigate(-1));
    // The reset link should open the page they were on before Forgot password (#67), not this form's address
    const from = (location.state as { from?: string } | null)?.from ?? "/";
    return <ForgotPassword email={email} returnTo={window.location.origin + from} onBack={back} />;
  }

  return (
    // flex-1 (not full screen height) leaves room for the Terms/Privacy footer that App.tsx puts under this page
    <div className="login">
      <main className="login-main">
        <section className="login-side" aria-labelledby={`${id}-heading`}>
          <div className="brand">
            <Logo size={26} />
            <span>{APP_NAME}</span>
          </div>
          <h1 id={`${id}-heading`} className="login-title">
            Drop in your syllabi. Every deadline lands on your calendar.
          </h1>

          {/* Phones only: add Cohort to the Home Screen before signing in */}
          <InstallCard />

          <div className="login-actions">
            {/* Works for both signing in and creating an account */}
            <Button
              variant="primary"
              size="lg"
              className="login-google"
              icon={busy === "google" ? <Spinner /> : <GoogleIcon />}
              disabled={busy !== null}
              onClick={signInWithGoogle}
            >
              {busy === "google" ? "Opening Google…" : "Continue with Google"}
            </Button>
            <p className="login-hint">
              For{" "}
              <span className="login-school">
                <img src="/ualberta-shield.svg" alt="" width={14} height={18} />
                University of Alberta
              </span>{" "}
              students, use your @{SCHOOL_DOMAIN} account.
            </p>

            {useEmail ? (
              <form onSubmit={handleSubmit} noValidate className="login-form">
                <Field label="Email" id={`${id}-email`}>
                  <Input
                    type="email"
                    autoComplete="email"
                    placeholder={`you@${SCHOOL_DOMAIN}`}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoFocus
                  />
                </Field>

                <div className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <FieldLabel htmlFor={`${id}-password`}>Password</FieldLabel>
                    <button
                      type="button"
                      onClick={() => navigate(FORGOT_PATH, { state: { from: location.pathname + location.search } })}
                      disabled={busy !== null}
                      className={`text-xs text-(--accent) underline-offset-[3px] hover:underline ${focusRing}`}
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <Input
                      id={`${id}-password`}
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="At least 6 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className={`absolute top-1/2 right-1 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-(--ink-3) hover:text-(--ink) ${focusRing}`}
                    >
                      {showPassword ? <IconEyeOff /> : <IconEye />}
                    </button>
                  </div>
                </div>

                <div className="mt-1 flex gap-2 [&>button]:flex-1">
                  <Button type="submit" icon={busy === "signin" && <Spinner />} disabled={busy !== null}>
                    Sign in
                  </Button>
                  <Button icon={busy === "signup" && <Spinner />} disabled={busy !== null} onClick={() => submit("signup")}>
                    Create account
                  </Button>
                </div>
              </form>
            ) : (
              <button type="button" className="login-email-open" onClick={() => setUseEmail(true)}>
                Use email instead
                <IconChevronRight size={16} />
              </button>
            )}

            {message && (
              <Notice role="status" tone={message.kind === "error" ? "error" : undefined}>
                {message.kind === "error" ? <IconAlert className="mt-0.5" /> : <IconInfo className="mt-0.5" />}
                <span>{message.text}</span>
              </Notice>
            )}
          </div>

          <p className="login-tour">
            Just exploring?{" "}
            <a href={TOUR_URL} target="_blank" rel="noopener noreferrer" className={`login-tour-link ${focusRing}`}>
              Take a tour of the app
              <IconExternal size={13} />
            </a>
          </p>
        </section>

        <LoginPreview />
      </main>
    </div>
  );
}

function Spinner() {
  return <span className="inline-block size-3 flex-none animate-spin rounded-full border-[1.5px] border-current border-t-transparent" />;
}

export default Login;
