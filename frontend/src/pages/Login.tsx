import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { GoogleIcon, IconAlert, IconCheck, IconExternal, IconEye, IconEyeOff, IconInfo, Logo } from "../components/Icons";
import InstallCard from "../components/InstallCard";
import LoginDemo from "../components/LoginDemo";
import { APP_NAME } from "../lib/config";
import { MAX_DISPLAY_NAME, cleanName, nameProblem } from "../lib/displayName";
import { alreadyRegistered, authErrorText, returnUrl, supabase } from "../lib/supabase";
import ForgotPassword from "./ForgotPassword";

// Login and signup with @ualberta.ca emails: issue #31. Continue with Google: issue #65.
// Shown by App.tsx instead of the whole app when nobody is logged in (no route of its own).
// The real domain check is the Supabase signup hook in supabase/migrations/. The check here just gives a faster message.
// The same hook also blocks new Google accounts that aren't @ualberta.ca.
// Look ported from CalendarAI Mini's login page: intro and demo on the left, sign-in card on the right.
// Colors and fonts come from the shared tokens in index.css.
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

const FACTS = [
  "Reads PDFs and pasted text",
  "Nothing is added until you confirm it",
  "Use deadlines a classmate already shared",
  "Find a study buddy in the same course",
];

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";
const btn = `inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 font-medium transition-colors active:enabled:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`;
const btnSecondary = `${btn} border-(--border-strong) bg-(--surface) shadow-[0_1px_2px_rgba(28,26,23,0.05)] hover:enabled:border-(--border-hover) hover:enabled:bg-(--subtle)`;
const btnPrimary = `${btn} border-(--primary) bg-(--primary) text-(--on-primary) shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(28,26,23,0.2)] hover:enabled:border-(--primary-hover) hover:enabled:bg-(--primary-hover)`;
// pointer-coarse: 16px text on phones, because iOS zooms the whole page into a field with smaller text, and that was
// the first thing anyone signing up on an iPhone saw. The shared .input class does the same in index.css.
const input =
  "h-8 w-full pointer-coarse:text-[16px] rounded-md border border-(--input-border) bg-(--surface) px-2.5 shadow-[0_1px_2px_rgba(28,26,23,0.05)] transition-[border-color,box-shadow] placeholder:text-(--ink-3) hover:not-focus:border-(--input-border-hover) focus:border-(--accent) focus:shadow-[0_0_0_3px_var(--accent-subtle)] focus:outline-none";

function Login() {
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // Email signups have no name from Google, so classmates saw "Classmate". The first name field shows once Create
  // account is pressed (Sign in doesn't need it) and is saved as the account's name, like Google's.
  const [firstName, setFirstName] = useState("");
  const [askName, setAskName] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<Message | null>(oauthError);
  const [busy, setBusy] = useState<Busy>(null);
  const location = useLocation();
  const navigate = useNavigate();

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
    const name = cleanName(firstName);
    if (mode === "signup" && (!name || nameProblem(name))) {
      setMessage({
        text: !name ? "Add your first name. It's what classmates see in chats." : (nameProblem(name) ?? ""),
        kind: askName ? "error" : "info",
      });
      setAskName(true);
      // After the field has rendered
      setTimeout(() => nameRef.current?.focus(), 0);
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
          // full_name is where Google puts its name too, so study_buddy_first_name() and Manage account's "Use my
          // first name" find it the same way
          options: { emailRedirectTo: returnUrl(), data: { full_name: name } },
        });
        if (error) {
          setMessage({ text: authErrorText(error), kind: "error" });
        } else if (alreadyRegistered(data.user)) {
          // No email is sent for this, so don't say one was. The password stays typed in, since the next step
          // is usually pressing Sign in with it. Google is named because an account made with Google has no password.
          setMessage({
            text: "You already have an account with this email. Sign in instead, with Google if that's how you signed up, or use Forgot password.",
            kind: "error",
          });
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
    <div className="flex flex-1 flex-col bg-bg">
      <main className="mx-auto grid w-full flex-1 max-w-[960px] grid-cols-1 content-start gap-8 px-4 py-8 md:px-6 md:py-12 lg:grid-cols-[minmax(0,1fr)_380px] lg:content-center lg:items-center lg:gap-12">
        {/* On one column, display: contents lets the sign-in card sit between the intro and the demo */}
        <section className="max-lg:contents">
          <div className="inline-flex items-center gap-2 font-semibold max-lg:-mb-3 lg:mb-8">
            <Logo />
            <span className="brand-name">{APP_NAME}</span>
          </div>
          <h1 className="max-w-[18ch] text-balance font-(family-name:--font-heading) text-[28px] leading-[1.2] font-semibold tracking-[-0.01em] max-lg:-mt-3">
            Every deadline from your syllabi, on one calendar.
          </h1>
          <p className="mt-3 max-w-[48ch] text-pretty text-(--ink-2) max-lg:-mt-3">
            Upload a course syllabus and {APP_NAME} finds the assignments, labs, quizzes and exams in it. You check each
            date before it's saved.
          </p>
          <LoginDemo />
          <ul className="mt-6 grid grid-cols-1 gap-x-6 text-xs text-(--ink-2) md:grid-cols-2 max-lg:order-2 max-lg:mt-0">
            {FACTS.map((fact) => (
              <li key={fact} className="flex min-w-0 items-center gap-2 border-t border-(--border) py-2">
                <IconCheck className="text-accent" size={14} />
                {fact}
              </li>
            ))}
          </ul>
        </section>

        {/* Phones only: add Cohort to the Home Screen before signing in. Sits just above the sign-in card. */}
        <InstallCard />

        <section
          aria-labelledby={`${id}-heading`}
          className="flex flex-col gap-4 rounded-md border border-(--border) bg-(--surface) p-6 shadow-[0_1px_2px_rgba(28,26,23,0.06),0_8px_24px_rgba(28,26,23,0.1)]"
        >
          <div>
            <h2 id={`${id}-heading`} className="font-semibold">
              Sign in
            </h2>
            <p className="mt-1 text-(--ink-2)">
              For University of Alberta students. Use your @{SCHOOL_DOMAIN} account.
            </p>
            {/* Opened from a friend's invite link (/i/<code>): the address is kept, so the invite opens once
                they're in (pages/Invite.tsx) */}
            {location.pathname.startsWith("/i/") && (
              <p className="mt-3 rounded-md bg-(--accent-subtle) px-3 py-2 text-sm">
                A friend invited you to {APP_NAME}. Sign in or create an account to connect with them.
              </p>
            )}
          </div>

          {/* Works for both signing in and creating an account */}
          <button type="button" onClick={signInWithGoogle} disabled={busy !== null} className={`${btnSecondary} w-full`}>
            {busy === "google" ? <Spinner /> : <GoogleIcon />}
            {busy === "google" ? "Opening Google…" : "Continue with Google"}
          </button>

          <div className="flex items-center gap-3 text-xs text-(--ink-3) before:h-px before:flex-1 before:bg-(--border) after:h-px after:flex-1 after:bg-(--border)">
            or
          </div>

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-email`} className="text-xs font-medium text-(--ink-2)">
                Email
              </label>
              <input
                id={`${id}-email`}
                type="email"
                autoComplete="email"
                placeholder={`you@${SCHOOL_DOMAIN}`}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={input}
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor={`${id}-password`} className="text-xs font-medium text-(--ink-2)">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => navigate(FORGOT_PATH, { state: { from: location.pathname + location.search } })}
                  disabled={busy !== null}
                  className={`text-xs font-medium text-(--accent) underline-offset-[3px] hover:underline ${focusRing}`}
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <input
                  id={`${id}-password`}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="At least 6 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`${input} pr-9`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className={`absolute top-1/2 right-0.5 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-(--ink-3) hover:text-(--ink) ${focusRing}`}
                >
                  {showPassword ? <IconEyeOff /> : <IconEye />}
                </button>
              </div>
            </div>

            {askName && (
              <div className="flex flex-col gap-1">
                <label htmlFor={`${id}-name`} className="text-xs font-medium text-(--ink-2)">
                  First name
                </label>
                <input
                  ref={nameRef}
                  id={`${id}-name`}
                  type="text"
                  autoComplete="given-name"
                  maxLength={MAX_DISPLAY_NAME + 10}
                  placeholder="What classmates call you"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter here creates the account, not Sign in
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    submit("signup");
                  }}
                  className={input}
                />
                <p className="text-xs text-(--ink-3)">Shown in chats instead of your email. You can change it later.</p>
              </div>
            )}

            {message && (
              <p
                role="status"
                className={`flex items-start gap-2 rounded-md border px-3 py-2 ${
                  message.kind === "error"
                    ? "border-(--danger)/25 bg-(--danger-subtle) text-(--danger)"
                    : "border-(--border) bg-(--subtle) text-(--ink-2)"
                }`}
              >
                {message.kind === "error" ? <IconAlert className="mt-0.5" /> : <IconInfo className="mt-0.5" />}
                <span>{message.text}</span>
              </p>
            )}

            <div className="mt-1 flex gap-2 max-md:[&>button]:flex-1">
              <button type="submit" disabled={busy !== null} className={btnPrimary}>
                {busy === "signin" && <Spinner />}
                Sign in
              </button>
              <button type="button" onClick={() => submit("signup")} disabled={busy !== null} className={btnSecondary}>
                {busy === "signup" && <Spinner />}
                Create account
              </button>
            </div>
          </form>

          <p className="border-t border-(--border) pt-4 text-xs text-(--ink-3)">
            Just exploring?{" "}
            <a
              href={TOUR_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex items-center gap-1 font-medium text-(--accent) no-underline underline-offset-[3px] hover:underline ${focusRing}`}
            >
              Take a tour of the app
              <IconExternal size={13} />
            </a>
          </p>
        </section>
      </main>
    </div>
  );
}

function Spinner() {
  return <span className="inline-block size-3 flex-none animate-spin rounded-full border-[1.5px] border-current border-t-transparent" />;
}

export default Login;
