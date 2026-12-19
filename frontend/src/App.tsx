import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useNavigationType, type NavLinkProps } from "react-router";
import type { Session } from "@supabase/supabase-js";
import { APP_NAME } from "./lib/config";
import { loadTermsStatus, type TermsStatus } from "./lib/legal";
import { clearCache } from "./lib/cache";
import { afterLogout, logOut } from "./lib/logout";
import { logEvent, logSignupSource, rememberSource } from "./lib/metrics";
import { rememberResetting, resettingPassword } from "./lib/recovery";
import { supabase, supabaseConfigured } from "./lib/supabase";
import { loadLibrary } from "./lib/library";
import { useUnreadCount } from "./lib/useUnreadCount";
import { SEARCH_SHORTCUT, useSearchShortcut } from "./lib/useSearchShortcut";
import AccountMenu from "./components/AccountMenu";
import AuthCard from "./components/AuthCard";
import { PageErrorBoundary } from "./components/ErrorBoundary";
import Footer from "./components/Footer";
import Glider from "./components/Glider";
import StudyBuddyBadge from "./components/StudyBuddyBadge";
import UploadBadge from "./components/UploadBadge";
import { IconBell, IconCalendar, IconGift, IconSearch, IconTimer, IconTrophy, IconUpload, IconUsers, Logo } from "./components/Icons";
import LockInBar from "./components/LockInBar";
import { forgetLockIn, useLockIn } from "./lib/lockIn";
import CoinPill from "./components/CoinPill";
import { useLook } from "./lib/shop";
import NotificationListener from "./components/NotificationListener";
import NotificationSettings from "./components/NotificationSettings";
import PageLoader from "./components/PageLoader";
import SearchPalette from "./components/SearchPalette";
import StardustShine from "./components/StardustShine";
import StormWeather from "./components/StormWeather";
import BatFlock from "./components/BatFlock";
import FirstLove from "./components/FirstLove";
import Arcane from "./components/Arcane";
import Aurora from "./components/Aurora";
import Moonstone from "./components/Moonstone";
import Nocturne from "./components/Nocturne";
import Obsidian from "./components/Obsidian";
import Shirayuki from "./components/Shirayuki";
import Sincerely from "./components/Sincerely";
import Welcome from "./components/Welcome";
import Tour from "./components/Tour";
import { needsWelcome } from "./lib/welcome";
import { stopTour, useTour } from "./lib/tour";
import { lazyPage } from "./lib/lazyPage";
import { rememberTab } from "./lib/lastTab";
import { openCoins, useCoinsSheet } from "./lib/coinsSheet";
import CoinsSheet from "./components/CoinsSheet";
import { contestTabShown } from "./lib/inviteContest";
import Login from "./pages/Login";

// Every other page downloads only when it's opened, so the login page doesn't wait for the calendar library,
// study buddy, Admin and Wrapped (#24). Login stays in the first download because logged out visitors see it first.
const AcceptTerms = lazyPage(() => import("./pages/AcceptTerms"));
const Account = lazyPage(() => import("./pages/Account"));
const Admin = lazyPage(() => import("./pages/Admin"));
const loadCalendar = () => import("./pages/Calendar");
const Calendar = lazyPage(loadCalendar);
const loadContest = () => import("./pages/Contest");
const Contest = lazyPage(loadContest);
const Course = lazyPage(() => import("./pages/Course"));
const Invite = lazyPage(() => import("./pages/Invite"));
const loadLockIn = () => import("./pages/LockIn");
const LockIn = lazyPage(loadLockIn);
const NotFound = lazyPage(() => import("./pages/NotFound"));
const Privacy = lazyPage(() => import("./pages/Privacy"));
const ReportBug = lazyPage(() => import("./pages/ReportBug"));
const ResetPassword = lazyPage(() => import("./pages/ResetPassword"));
const loadStudyBuddy = () => import("./pages/StudyBuddy");
const StudyBuddy = lazyPage(loadStudyBuddy);
const loadRewards = () => import("./pages/Rewards");
const Rewards = lazyPage(loadRewards);
const loadShop = () => import("./pages/Shop");
const Shop = lazyPage(loadShop);
const Terms = lazyPage(() => import("./pages/Terms"));
const loadUpload = () => import("./pages/Upload");
const Upload = lazyPage(loadUpload);
const Vault = lazyPage(() => import("./pages/Vault"));
const Wrapped = lazyPage(() => import("./pages/Wrapped"));

// Which link brought this visitor (?utm_source=...), saved before they log in. See lib/metrics.ts.
rememberSource();

// Each page lives in its own file in src/pages so pairs don't edit the same file.
// Popups (like the review step after upload) live in src/components.
// Add new pages here and in the routes below. Phones show them as bottom tabs with these icons.
// `load` fetches the page's code; pointing at or touching a tab starts it, so the page is usually there by the tap.
const links = [
  { to: "/", label: "Calendar", icon: IconCalendar, load: loadCalendar },
  { to: "/upload", label: "Upload", icon: IconUpload, load: loadUpload },
  // Study with a timer running, where the people you chat with can see you're at it (pages/LockIn.tsx)
  { to: "/lockin", label: "Lock in", icon: IconTimer, load: loadLockIn },
  { to: "/classmates", label: "Classmates", icon: IconUsers, load: loadStudyBuddy },
  // Coins, quests, badges and the shop (Cohort 2). Called the Locker, not "Rewards", which sounded like a
  // gambling app; the page file is still pages/Rewards.tsx.
  { to: "/locker", label: "Locker", icon: IconTrophy, load: loadRewards },
];

// The invite contest's tab: only while it runs and the week after (lib/inviteContest.ts), then it goes away.
// The page itself stays at /contest.
const contestLink = { to: "/contest", label: "Win", icon: IconGift, load: loadContest };
const tabLinks = () => (contestTabShown() ? [...links, contestLink] : links);

// Start downloading a tab's page early. A failure is ignored here; opening the tab shows it with a way to try again.
const preload = (load: () => Promise<unknown>) => () => void load().catch(() => {});

function App() {
  const [session, setSession] = useState<Session | null>(null);
  // True until Supabase tells us whether someone is already logged in (skipped when there are no keys)
  const [checking, setChecking] = useState(supabaseConfigured);
  // Unread chats (#67), shown on the Classmates tab

  // Desktop: the Notifications sheet, opened from the bell in the nav (phones find it on the Manage account page)
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  // Search and quick add (components/SearchPalette.tsx), from the search button or ⌘K / Ctrl+K
  const [searchOpen, setSearchOpen] = useState(false);
  useSearchShortcut(setSearchOpen);
  // Opened from a reset-password email, so "Set a new password" shows first, even after a refresh (bug 68)
  const [recovering, setRecovering] = useState(resettingPassword);
  // Has this account agreed to the Terms and Privacy Policy? (issue #61). Kept with the user id it's for,
  // so logging in as someone else counts as not checked yet. "error": the check itself failed (#69).
  const [terms, setTerms] = useState<{ userId: string; status: TermsStatus | "error" } | null>(null);
  // Bumped by "Try again" to run the check once more
  const [termsAttempt, setTermsAttempt] = useState(0);
  const userId = session?.user.id;
  const unread = useUnreadCount(userId);
  // Who's locked in (lib/lockIn.ts): the count on the Lock in tab, and the floating timer while I am
  const lockIn = useLockIn(userId).state;
  const lockedInNow = lockIn?.live.length ?? 0;
  const tour = useTour();
  const touring = tour !== null;
  // The tour visits these pages one after another: have their code ready, so each step doesn't wait on a download
  useEffect(() => {
    if (!touring) return;
    for (const load of [loadCalendar, loadUpload, loadStudyBuddy, loadShop]) load().catch(() => {});
  }, [touring]);
  // A tour left running when someone logs out isn't the next person's to finish. Only when the account really
  // changes (not a cleanup, which development's double mount also runs)
  const tourUser = useRef(userId);
  useEffect(() => {
    if (tourUser.current === userId) return;
    tourUser.current = userId;
    stopTour();
    forgetLockIn();
  }, [userId]);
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
      // Another account logged in without a logout here (in another tab): the tabs' cached data was the old one's
      if (newSession && lastUserId && newSession.user.id !== lastUserId) clearCache();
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
    return <p className="error-text p-8 text-center">Supabase isn't set up for this site. Ask the project lead.</p>;
  }
  if (checking) return <p className="muted p-8 text-center">Loading…</p>;

  // Logged out: the login page, plus the Terms and Privacy pages so people can read them before signing up
  if (supabaseConfigured && !session) {
    return (
      <OutsideApp
        homeLabel="Sign in"
        courseLinks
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
    if (termsStatus === null) return <p className="muted p-8 text-center">Loading…</p>;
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
      {session && <LookLoader />}
      {session && <CoinsHost />}
      {/* A new account's first visit: the welcome card (hidden while the tour it starts is running) */}
      {session && needsWelcome(session.user) && !tour && <Welcome user={session.user} />}
      {/* Then the guided tour through each page, once */}
      {session && <Tour user={session.user} />}
      {/* Only draw anything while the Stardust, Storm, Bat Flock, First Love, Arcane, Aurora, Moonstone, Shirayuki, Obsidian, Sincerely or Nocturne theme is on */}
      <StardustShine />
      <StormWeather />
      <BatFlock />
      <FirstLove />
      <Arcane />
      <Aurora />
      <Moonstone />
      <Shirayuki />
      <Obsidian />
      <Sincerely />
      <Nocturne />
      {!supabaseConfigured && (
        <p className="border-b border-border bg-subtle px-6 py-2 text-xs text-ink-2">
          Supabase isn't set up, so login is off. Add the keys to frontend/.env (see the README) to use login.
        </p>
      )}
      {/* Sticky frosted bar: brand, page tabs (NavLink adds "active" to the current one), then the account */}
      <header className="nav-wrap">
        <nav className="nav">
          <NavLink to="/" className="brand">
            <Logo />
            <span className="brand-name">{APP_NAME}</span>
          </NavLink>
          <div className="tabs">
            <Glider className="tab-glider" selector="a.active" />
            {tabLinks().map((link) => (
              <TabLink key={link.to} to={link.to} end className="tab" onPointerEnter={preload(link.load)} onFocus={preload(link.load)}>
                {link.label}
                {link.to === "/classmates" && <StudyBuddyBadge count={unread} />}
                {link.to === "/upload" && <UploadBadge />}
                {link.to === "/lockin" && <LiveBadge count={lockedInNow} />}
              </TabLink>
            ))}
          </div>
          {session && (
            <div className="nav-right">
              <CoinPill />
              <button
                type="button"
                className="icon-btn nav-search"
                aria-label="Search"
                title={`Search (${SEARCH_SHORTCUT})`}
                onClick={() => setSearchOpen(true)}
              >
                <IconSearch size={18} />
              </button>
              {/* Desktop keeps the bell out in the bar. On phones, notifications are on the Manage account page. */}
              <span className="nav-desktop">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Notifications"
                  title="Notifications"
                  onClick={() => setNotificationsOpen(true)}
                >
                  <IconBell size={18} />
                </button>
              </span>
              <AccountMenu email={session.user.email} />
            </div>
          )}
        </nav>
      </header>
      {notificationsOpen && <NotificationSettings onClose={() => setNotificationsOpen(false)} />}
      {session && searchOpen && <SearchPalette onClose={() => setSearchOpen(false)} />}
      {/* Phones: the pages as tabs along the bottom, where thumbs reach (hidden on desktop in index.css) */}
      <nav className={`bottom-tabs has-${tabLinks().length}`} aria-label="Pages">
        <Glider className="btab-glider" selector="a.active" />
        {tabLinks().map(({ to, label, icon: Icon, load }) => (
          <TabLink key={to} to={to} end className="btab" onTouchStart={preload(load)}>
            <Icon size={22} />
            {label}
            {to === "/classmates" && <StudyBuddyBadge count={unread} />}
            {to === "/upload" && <UploadBadge />}
            {to === "/lockin" && <LiveBadge count={lockedInNow} />}
          </TabLink>
        ))}
      </nav>
      {session && <LockInBar state={lockIn} />}
      {/* Only the page waits for its code, or crashes; the nav and tabs stay put */}
      <PageSlot>
        <PageErrorBoundary>
          <AppPages>
            <Routes>
              <Route path="/" element={<Calendar />} />
              <Route path="/upload" element={<Upload />} />
              <Route path="/classmates" element={<StudyBuddy key={userId} userId={userId} />} />
              <Route path="/lockin" element={<LockIn key={userId} userId={userId} />} />
              <Route path="/locker" element={<Rewards key={userId} />} />
              {/* Not a tab: the shop, opened from the Coins sheet, the Locker, the account menu and search. The
                  Locker tab stays lit while it's open. */}
              <Route path="/shop" element={<Shop key={userId} />} />
              <Route path="/contest" element={<Contest key={userId} />} />
              {/* Its old address, so links and bookmarks from before the rename still work */}
              <Route path="/rewards" element={<ToLocker />} />
              {/* The tab was called Study buddy until Dec 2026: old pushes, installed apps and links still open
                  /study-buddy, so send them on with their ?conversation= and ?chat= */}
              <Route path="/study-buddy" element={<ToClassmates />} />
              {/* Not a tab: opened from the account menu */}
              <Route path="/account" element={<Account email={session?.user.email} />} />
              {/* Not a tab: the end-of-term summary, opened from the calendar's card or its notification */}
              <Route path="/wrapped" element={<Wrapped />} />
              {/* Not a tab: a friend's invite link or scanned QR code (lib/friends.ts). Logged out, the login page
                  keeps this address, so it opens after signing in or up. */}
              <Route path="/i/:code" element={<Invite key={userId} />} />
              {/* Not a tab: a course link (lib/courseLink.ts). The one page that also opens logged out (OutsideApp). */}
              <Route path="/c/:course" element={<Course signedIn />} />
              <Route path="/terms" element={<Terms />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/report-bug" element={<ReportBug />} />
              {/* Launch metrics for the team. Not in the nav; only people in metrics_admins can load it. */}
              <Route path="/admin" element={<Admin />} />
              {/* Only opens from the crack on the 404 page; otherwise it's the 404 page */}
              <Route path="/vault" element={<Vault key={userId} />} />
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
      </PageSlot>
      {/* Small Terms and Privacy links at the bottom of every page, so they're always reachable (#61) */}
      <Footer inApp />
    </BrowserRouter>
  );
}

// How many of the people I chat with are locked in right now, on the Lock in tab: the reason to open it
function LiveBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="live-badge">
      {count}
      <span className="sr-only"> locked in now</span>
    </span>
  );
}

// A page tab. The shop isn't a tab, so while it's open the Locker tab, where it belongs, stays lit.
function TabLink({ className, ...props }: NavLinkProps & { className: string }) {
  const { pathname } = useLocation();
  const lit = props.to === "/locker" && pathname === "/shop";
  return <NavLink {...props} className={({ isActive }) => `${className}${isActive || lit ? " active" : ""}`} />;
}

// The Coins sheet (components/CoinsSheet.tsx), opened by the coin pill, or by ?coins=quests / ?coins=history on any
// address (search, links from before quests moved out of the Locker). The ?coins= is taken off once it's open.
function CoinsHost() {
  const view = useCoinsSheet();
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const asked = params.get("coins");
    if (!asked) return;
    openCoins(asked === "history" ? "history" : "quests");
    params.delete("coins");
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : "" }, { replace: true });
  }, [location, navigate]);
  return view ? <CoinsSheet view={view} /> : null;
}

// Loads my look from the shop once I'm logged in, which puts my theme on the page (lib/shop.ts)
function LookLoader() {
  useLook();
  return null;
}

// /study-buddy (the tab's old address) to /classmates, keeping which chat to open
function ToLocker() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: "/locker", search }} replace />;
}

function ToClassmates() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: "/classmates", search }} replace />;
}

// The app's pages, reset on each new address so a page that couldn't download doesn't block the other tabs.
// Inside PageErrorBoundary, which handles a page that crashed rather than one that couldn't download.
function AppPages({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  // Once the first page has had a moment, fetch the other two tabs in the background so switching to them doesn't
  // wait on campus data
  useEffect(() => {
    const timer = setTimeout(() => {
      preload(loadUpload)();
      preload(loadLockIn)();
      preload(loadStudyBuddy)();
      // And the course library, so the Upload page can draw it with everything else instead of a moment later
      if (supabaseConfigured) preload(loadLibrary)();
    }, 2000);
    return () => clearTimeout(timer);
  }, []);
  return <PageLoader resetKey={pathname}>{children}</PageLoader>;
}

// Around the pages, outside PageErrorBoundary (which starts over on every address), so it remembers the last tab.
// display: contents, so it doesn't change the layout; index.css slides the page in by data-direction.
function PageSlot({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  // Where Manage account's Back goes (lib/lastTab.ts)
  useEffect(() => rememberTab(pathname, search), [pathname, search]);
  const navigationType = useNavigationType();
  // Which way the new page slides in: from the right when moving to a tab further along the bar, from the left
  // when going back toward Calendar, and the usual small rise for anything else (Manage account, Wrapped).
  // Worked out while rendering, so the page's first frame already has it.
  const [seen, setSeen] = useState({ pathname, direction: "" });
  if (seen.pathname !== pathname) {
    const from = tabLinks().findIndex((link) => link.to === seen.pathname);
    const to = tabLinks().findIndex((link) => link.to === pathname);
    setSeen({ pathname, direction: from < 0 || to < 0 ? "" : to > from ? "right" : "left" });
  }

  // Each tab opens at its top, like an app's tabs, instead of wherever the last page was scrolled to. The back
  // button keeps the browser's own scroll.
  useLayoutEffect(() => {
    if (navigationType !== "POP") window.scrollTo(0, 0);
  }, [pathname, navigationType]);

  return (
    <div className="page-slot" data-direction={seen.direction || undefined}>
      {children}
    </div>
  );
}

// The Terms check failed (#69), so we don't know yet whether this account has agreed
function TermsCheckFailed({ email, onRetry }: { email: string | undefined; onRetry: () => void }) {
  return (
    <AuthCard title="Couldn't load your account" description="Check your connection and try again.">
      <button type="button" onClick={onRetry} className="btn btn-primary btn-block">
        Try again
      </button>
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
// courseLinks: a course link (/c/cmput-174) shows the course instead, until they press its button to join.
function OutsideApp({ home, homeLabel, courseLinks = false }: { home: ReactNode; homeLabel: string; courseLinks?: boolean }) {
  return (
    <BrowserRouter>
      {/* A full-height column, so the footer (margin-top: auto) sits at the bottom of short pages */}
      <div className="flex min-h-svh flex-col">
        <Routes>
          <Route path="/terms" element={<LegalShell homeLabel={homeLabel}><Terms /></LegalShell>} />
          <Route path="/privacy" element={<LegalShell homeLabel={homeLabel}><Privacy /></LegalShell>} />
          {courseLinks && <Route path="/c/:course" element={<CourseGate home={home} />} />}
          <Route path="*" element={home} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}

// A course link opened logged out: the course's deadlines (pages/Course.tsx), then the login page at the same
// address once they press Add or Sign in, so the course is what opens after they're in.
function CourseGate({ home }: { home: ReactNode }) {
  const [joining, setJoining] = useState(false);
  if (joining) return home;
  return (
    <PageLoader>
      <Course signedIn={false} onJoin={() => setJoining(true)} />
      <Footer />
    </PageLoader>
  );
}

// Terms or Privacy before the app opens: a slim bar with a way back instead of the app's nav
function LegalShell({ homeLabel, children }: { homeLabel: string; children: ReactNode }) {
  return (
    <>
      <header className="nav-wrap">
        <nav className="nav">
          <Link to="/" className="brand">
            <Logo />
            <span className="brand-name">{APP_NAME}</span>
          </Link>
          <div className="nav-right">
            <Link to="/" className="btn btn-sm">
              {homeLabel}
            </Link>
          </div>
        </nav>
      </header>
      <PageLoader>{children}</PageLoader>
      <Footer />
    </>
  );
}

export default App;
