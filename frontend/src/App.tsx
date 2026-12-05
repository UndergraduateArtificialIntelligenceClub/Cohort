import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import type { Session } from "@supabase/supabase-js";
import { APP_NAME } from "./lib/config";
import { loadTermsStatus, type TermsStatus } from "./lib/legal";
import { afterLogout, logOut } from "./lib/logout";
import { logEvent, logSignupSource, rememberSource } from "./lib/metrics";
import { rememberResetting, resettingPassword } from "./lib/recovery";
import { supabase, supabaseConfigured } from "./lib/supabase";
import { useUnreadCount } from "./lib/useUnreadCount";
import AccountMenu from "./components/AccountMenu";
import AuthCard from "./components/AuthCard";
import { PageErrorBoundary } from "./components/ErrorBoundary";
import Footer from "./components/Footer";
import StudyBuddyBadge from "./components/StudyBuddyBadge";
import Toaster from "./components/Toaster";
import AddMenu from "./components/AddMenu";
import CommandMenu, { useCommandMenuShortcut } from "./components/CommandMenu";
import { IconBell, IconSearch, IconUsers, IconWifiOff, Logo } from "./components/Icons";
import NotificationListener from "./components/NotificationListener";
import NotificationSettings from "./components/NotificationSettings";
import { Button, FieldError, IconButton, iconButtonClass, Spinner } from "./components/ui";
import PageLoader from "./components/PageLoader";
import { lazyPage } from "./lib/lazyPage";
import Login from "./pages/Login";

// Whether the device has a connection, kept live. Every page loads and saves through Supabase, so while it's gone
// one quiet line says so (rather than each page failing on its own with no reason given).
function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

// Waiting on Supabase before anything can show: one small spinner, faded in only if the wait is noticeable
// (.boot in index.css), so a quick start never flashes it
// Whether the page has scrolled at all. The top bar's frosted backdrop (and its feathered edge) only shows then: at
// the top nothing sits under the bar, and its blur would only smear the page title just below into a grey haze.
function useScrolled() {
  const [scrolled, setScrolled] = useState(() => window.scrollY > 0);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return scrolled;
}

function NavWrap({ children }: { children: ReactNode }) {
  const scrolled = useScrolled();
  return <header className={`nav-wrap${scrolled ? " is-scrolled" : ""}`}>{children}</header>;
}

function Booting() {
  return (
    <div className="boot" role="status">
      <Spinner />
      <span className="sr-only">Loading</span>
    </div>
  );
}

// The search shortcut as this computer writes it
const SEARCH_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";

// Every other page downloads only when it's opened, so the login page doesn't wait for the calendar library,
// study buddy, Admin and Wrapped (#24). Login stays in the first download because logged out visitors see it first.
const AcceptTerms = lazyPage(() => import("./pages/AcceptTerms"));
const Account = lazyPage(() => import("./pages/Account"));
const Admin = lazyPage(() => import("./pages/Admin"));
const Calendar = lazyPage(() => import("./pages/Calendar"));
const NotFound = lazyPage(() => import("./pages/NotFound"));
const Privacy = lazyPage(() => import("./pages/Privacy"));
const ResetPassword = lazyPage(() => import("./pages/ResetPassword"));
const loadStudyBuddy = () => import("./pages/StudyBuddy");
const StudyBuddy = lazyPage(loadStudyBuddy);
const Terms = lazyPage(() => import("./pages/Terms"));
const loadUpload = () => import("./pages/Upload");
const Upload = lazyPage(loadUpload);
const Wrapped = lazyPage(() => import("./pages/Wrapped"));

// Which link brought this visitor (?utm_source=...), saved before they log in. See lib/metrics.ts.
rememberSource();

// Each page lives in its own file in src/pages so pairs don't edit the same file.
// Popups (like the review step after upload) live in src/components.
// There are no page tabs: the calendar is home (the logo), Study buddy is the chat icon at the top right, your
// account is your avatar, and the + at the top right adds a date or opens Upload.

function App() {
  const [session, setSession] = useState<Session | null>(null);
  // True until Supabase tells us whether someone is already logged in (skipped when there are no keys)
  const [checking, setChecking] = useState(supabaseConfigured);
  // Unread study buddy chats (#67), shown on the Study buddy tab

  // Desktop: the Notifications sheet, opened from the bell in the nav (phones find it on the Manage account page)
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  // Search (⌘K / Ctrl K, or the search button): every deadline, page and action in one box
  const [searchOpen, setSearchOpen] = useState(false);
  useCommandMenuShortcut(setSearchOpen);
  const online = useOnline();
  // Opened from a reset-password email, so "Set a new password" shows first, even after a refresh (bug 68)
  const [recovering, setRecovering] = useState(resettingPassword);
  // Has this account agreed to the Terms and Privacy Policy? (issue #61). Kept with the user id it's for,
  // so logging in as someone else counts as not checked yet. "error": the check itself failed (#69).
  const [terms, setTerms] = useState<{ userId: string; status: TermsStatus | "error" } | null>(null);
  // Bumped by "Try again" to run the check once more
  const [termsAttempt, setTermsAttempt] = useState(0);
  const userId = session?.user.id;
  const unread = useUnreadCount(userId);
  const termsStatus = userId && terms?.userId === userId ? terms.status : null;

  // On page load: are we already logged in? Then keep listening for login/logout
  useEffect(() => {
    if (!supabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecking(false);
      // Not logged in (the link expired, or they logged out in another tab): a later login is a normal one
      if (!data.session) setRecovering(false);
    });
    // Who was logged in, so a session that ends on its own can still remember their notifications
    let lastUserId: string | undefined;
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      setSession(newSession);
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      if (event === "SIGNED_OUT") setRecovering(false);
      // Logged out by any route, including one that happened while Cohort was closed (#66)
      if (!newSession && (event === "SIGNED_OUT" || event === "INITIAL_SESSION")) afterLogout(lastUserId);
      lastUserId = newSession?.user.id;
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => rememberResetting(recovering), [recovering]);

  // Once someone is logged in, check their Terms agreement. Keyed on the user id, not the session, so the
  // hourly token refresh doesn't check again.
  useEffect(() => {
    if (!userId) return;
    let stale = false;
    loadTermsStatus()
      .then((status) => !stale && setTerms({ userId, status }))
      // Couldn't check (offline, or a slow network): say so and offer a retry. Not the agree screen, which
      // would ask people who already agreed to agree again (#69), and not the app, which they may not have agreed to.
      .catch(() => !stale && setTerms({ userId, status: "error" }));
    return () => {
      stale = true;
    };
  }, [userId, termsAttempt]);

  // Usage counts (lib/metrics.ts): one app open per day, and where a new account came from. Only once they're
  // in the app, so it isn't counted before they've agreed to the Privacy Policy that describes it.
  useEffect(() => {
    if (!userId || termsStatus !== "agreed") return;
    logEvent("app_open");
    logSignupSource();
  }, [userId, termsStatus]);

  // No Supabase keys in frontend/.env: in development, skip login so teammates can still work on other pages.
  // On the live site, show an error instead of letting anyone in.
  if (!supabaseConfigured && !import.meta.env.DEV) {
    return <FieldError className="p-8 text-center">Supabase isn't set up for this site. Ask the project lead.</FieldError>;
  }
  if (checking) return <Booting />;

  // Logged out: the login page, plus the Terms and Privacy pages so people can read them before signing up
  if (supabaseConfigured && !session) {
    return (
      <OutsideApp
        homeLabel="Sign in"
        home={
          <>
            <Login />
            <Footer />
          </>
        }
      />
    );
  }
  if (recovering && session) {
    return (
      <PageLoader>
        <ResetPassword email={session.user.email} onDone={() => setRecovering(false)} />
      </PageLoader>
    );
  }
  // Logged in but never agreed to the Terms (issue #61): ask once before showing the app
  if (session && userId) {
    if (termsStatus === null) return <Booting />;
    if (termsStatus === "error") {
      return (
        <TermsCheckFailed
          email={session.user.email}
          onRetry={() => {
            setTerms(null);
            setTermsAttempt((n) => n + 1);
          }}
        />
      );
    }
    if (termsStatus !== "agreed") {
      return (
        <OutsideApp
          homeLabel="Back"
          home={
            <PageLoader>
              <AcceptTerms
                email={session.user.email}
                onAccepted={() => setTerms({ userId, status: "agreed" })}
              />
            </PageLoader>
          }
        />
      );
    }
  }

  return (
    <BrowserRouter>
      {session && <NotificationListener />}
      {!supabaseConfigured && (
        <p className="border-b border-border bg-subtle px-6 py-2 text-xs text-ink-2">
          Supabase isn't set up, so login is off. Add the keys to frontend/.env (see the README) to use login.
        </p>
      )}
      {/* A quiet top bar: the logo (home), then Study buddy, notifications and your account at the right */}
      <NavWrap>
        <nav className="nav" aria-label="Cohort">
          <NavLink to="/" className="brand" aria-label={`${APP_NAME}: calendar`} title="Calendar">
            <Logo size={26} />
          </NavLink>
          {session && (
            <div className="nav-right">
              <button type="button" className="nav-search" aria-label="Search" onClick={() => setSearchOpen(true)}>
                <IconSearch size={18} />
                <span className="nav-search-label">Search</span>
                <kbd className="nav-search-key">{SEARCH_KEY}</kbd>
              </button>
              <AddMenu />
              <NavLink
                to="/study-buddy"
                className={iconButtonClass({ className: "nav-icon" })}
                aria-label={unread > 0 ? `Study buddy, ${unread} unread` : "Study buddy"}
                title="Study buddy"
              >
                <IconUsers size={20} />
                <StudyBuddyBadge count={unread} />
              </NavLink>
              {/* Desktop keeps the bell out in the bar. On phones, notifications are on the Manage account page. */}
              <span className="nav-desktop">
                <IconButton label="Notifications" title="Notifications" onClick={() => setNotificationsOpen(true)}>
                  <IconBell size={20} />
                </IconButton>
              </span>
              <AccountMenu email={session.user.email} />
            </div>
          )}
        </nav>
      </NavWrap>
      {notificationsOpen && <NotificationSettings onClose={() => setNotificationsOpen(false)} />}
      {session && <CommandMenu open={searchOpen} onClose={() => setSearchOpen(false)} />}
      {/* Only the page waits for its code, or crashes; the nav stays put */}
      <PageErrorBoundary>
        <AppPages>
          <Routes>
            <Route path="/" element={<Calendar />} />
            <Route path="/upload" element={<Upload />} />
            <Route path="/study-buddy" element={<StudyBuddy key={userId} userId={userId} />} />
            {/* Not a tab: opened from the account menu */}
            <Route path="/account" element={<Account email={session?.user.email} />} />
            {/* Not a tab: the end-of-term summary, opened from the calendar's card or its notification */}
            <Route path="/wrapped" element={<Wrapped />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/privacy" element={<Privacy />} />
            {/* Launch metrics for the team. Not in the nav; only people in metrics_admins can load it. */}
            <Route path="/admin" element={<Admin />} />
            {/* A logged-out visitor's address is kept so it opens after login, so typing /login and signing in
                lands here. Send that, Forgot password's address (Login.tsx) and addresses people guess for the
                calendar, to the calendar. */}
            {["/login", "/signup", "/forgot-password", "/calendar", "/home"].map((path) => (
              <Route key={path} path={path} element={<Navigate to="/" replace />} />
            ))}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AppPages>
      </PageErrorBoundary>
      {/* Small Terms and Privacy links at the bottom of every page, so they're always reachable (#61) */}
      <Footer inApp />
      <Toaster />
      {!online && (
        <p className="offline" role="status">
          <IconWifiOff size={16} />
          You're offline. Changes won't save until you're back.
        </p>
      )}
    </BrowserRouter>
  );
}

// The app's pages, reset on each new address so a page that couldn't download doesn't block the other tabs.
// Inside PageErrorBoundary, which handles a page that crashed rather than one that couldn't download.
function AppPages({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  // Once the first page has had a moment, fetch the other two tabs in the background so switching to them doesn't
  // wait on campus data. A failure is ignored here; opening the tab shows it with a way to try again.
  useEffect(() => {
    const timer = setTimeout(() => {
      loadUpload().catch(() => {});
      loadStudyBuddy().catch(() => {});
    }, 2000);
    return () => clearTimeout(timer);
  }, []);
  return <PageLoader resetKey={pathname}>{children}</PageLoader>;
}

// The Terms check failed (#69), so we don't know yet whether this account has agreed
function TermsCheckFailed({ email, onRetry }: { email: string | undefined; onRetry: () => void }) {
  return (
    <AuthCard title="Couldn't load your account" description="Check your connection and try again.">
      <Button variant="primary" block onClick={onRetry}>
        Try again
      </Button>
      <p className="muted text-center text-xs">
        {email ? `Signed in as ${email}. ` : ""}
        <button type="button" onClick={logOut} className="link">
          Log out
        </button>
      </p>
    </AuthCard>
  );
}

// Before the app opens (logged out, or not agreed to the Terms yet): no app nav, just `home` and the Terms and
// Privacy pages, which have to be readable before signing up or agreeing. Any other address shows `home`, and
// keeps that address, so it opens once they're in.
function OutsideApp({ home, homeLabel }: { home: ReactNode; homeLabel: string }) {
  return (
    <BrowserRouter>
      {/* A full-height column, so the footer (margin-top: auto) sits at the bottom of short pages */}
      <div className="flex min-h-svh flex-col">
        <Routes>
          <Route path="/terms" element={<LegalShell homeLabel={homeLabel}><Terms /></LegalShell>} />
          <Route path="/privacy" element={<LegalShell homeLabel={homeLabel}><Privacy /></LegalShell>} />
          <Route path="*" element={home} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}

// Terms or Privacy before the app opens: a slim bar with a way back instead of the app's nav
function LegalShell({ homeLabel, children }: { homeLabel: string; children: ReactNode }) {
  return (
    <>
      <NavWrap>
        <nav className="nav">
          <Link to="/" className="brand">
            <Logo />
            {APP_NAME}
          </Link>
          <div className="nav-right">
            <Button to="/" size="sm">
              {homeLabel}
            </Button>
          </div>
        </nav>
      </NavWrap>
      <PageLoader>{children}</PageLoader>
      <Footer />
    </>
  );
}

export default App;
