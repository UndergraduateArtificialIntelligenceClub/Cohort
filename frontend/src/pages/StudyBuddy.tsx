// Study buddy page: issue #67
// Pick one of your courses, get paired with a classmate who's also looking, then chat.
// The list is an inbox grouped by course: each chat shows its last message, time and an unread dot
// (my_study_chats in 20261201140000_study_buddy_inbox.sql), and each course ends with its Find a buddy row.
// Up to 5 buddies per course at once and 3 new ones a day (20261129120000_multiple_study_buddies.sql).
// The rules (who can match, what a match sees, block and report) live in
// supabase/migrations/20261119120000_study_buddy.sql. Calls to Supabase are in lib/studyBuddy.ts.
// Laid out like the calendar list: plain rows on the white page, course names as small headings, and the open
// chat beside the list with one hairline between them. Phones open a chat full screen.
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import BuddyProfile from "../components/BuddyProfile";
import ConfirmDialog from "../components/ConfirmDialog";
import { normalizeCourse } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import { todayISO } from "../lib/library";
import { closeNotifications, markAsked, wasAsked } from "../lib/notifications";
import {
  MAX_BUDDIES_PER_COURSE,
  MAX_MESSAGE,
  MAX_REPORT,
  REQUEST_DAYS,
  block,
  cancelRequest,
  findBuddy,
  loadChats,
  loadMessages,
  loadRequests,
  markRead,
  partnerName,
  report,
  sendMessage,
  unmatch,
  type StudyChat,
  type StudyMatch,
  type StudyMessage,
  type StudyRequest,
} from "../lib/studyBuddy";
import { supabase, supabaseConfigured } from "../lib/supabase";
import { useIsPhone } from "../lib/useIsPhone";
import NotificationPrompt from "../components/NotificationPrompt";
import { Avatar, Button, EmptyState, Field, FieldError, IconButton, Input, MenuItem, MenuList, Notice, PageHeader, Sheet, Skeleton, SkeletonBar, SkeletonCircle, SkeletonLines, SkeletonRow, Spinner, Textarea } from "../components/ui";
import { IconAlert, IconChevronLeft, IconMore, IconPlus, IconSearch, IconSend, IconUsers, IconX } from "../components/Icons";
import { failure, fixFor } from "../lib/errors";

// Something that didn't load: what, and the fix. Never the raw error.
const loadErrorText = (e: unknown, what: string) => {
  console.error(e);
  return `${what} ${fixFor(e)}`;
};

// Something I did that didn't work. The study buddy functions word their refusals for people (why a search was
// refused, say), so those are shown as they are; a request that never got through gets the fix instead.
function errorText(e: unknown, what: string) {
  if (failure(e) !== "server" || !(e instanceof Error)) return `${what} ${fixFor(e)}`;
  return e.message;
}

// The other person's user id, from my side of the match. Seeds their avatar color (lib/avatarColor.ts), so the same
// buddy has the same color in every course and on every device.
const partnerId = (match: StudyMatch, me: string) => (match.user_a === me ? match.user_b : match.user_a);

// Messages are grouped by sender: a run of messages from one person, with no pause this long, shares one avatar
// and one time
const RUN_GAP_MS = 10 * 60 * 1000;

// "Nov 19"
// The id of a course's heading in the list, also what a ?course= link scrolls to
const courseHeadingId = (course: string) => `buddy-course-${course.replace(/\s+/g, "-")}`;

function shortDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// "3:05 PM"
function clockTime(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// A chat row's time: "3:05 PM" today, "Nov 19" on other days
function listTime(timestamp: string) {
  return new Date(timestamp).toDateString() === new Date().toDateString() ? clockTime(timestamp) : shortDate(timestamp);
}

// A chat row's second line: the last message, or a nudge if nobody has written yet
function previewText(chat: StudyChat) {
  if (chat.last_body === null) return chat.unread ? "New match. Say hi!" : "No messages yet. Say hi!";
  return chat.last_from_me ? `You: ${chat.last_body}` : chat.last_body;
}

// The line between days in a chat: "Today", "Yesterday", "Wednesday, Dec 2"
function dayLabel(timestamp: string) {
  const date = new Date(timestamp);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === new Date().toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

// A run of messages from one sender. day is set on the first run of each day, for the line above it.
type Run = { mine: boolean; day: string | null; messages: StudyMessage[] };

function toRuns(messages: StudyMessage[], me: string): Run[] {
  const runs: Run[] = [];
  messages.forEach((m, i) => {
    const prev = messages[i - 1];
    const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
    const sameRun =
      prev && !newDay && prev.sender === m.sender && Date.parse(m.created_at) - Date.parse(prev.created_at) <= RUN_GAP_MS;
    if (sameRun) runs[runs.length - 1].messages.push(m);
    else runs.push({ mine: m.sender === me, day: newDay ? dayLabel(m.created_at) : null, messages: [m] });
  });
  return runs;
}

function StudyBuddy() {
  const [me, setMe] = useState<string | null>(null);
  // Courses with an upcoming deadline on my calendar. null while loading.
  const [myCourses, setMyCourses] = useState<string[] | null>(null);
  // Loading the calendar failed, so we can't tell which courses are finished
  const [coursesFailed, setCoursesFailed] = useState(false);
  const [requests, setRequests] = useState<StudyRequest[]>([]);
  // My active chats, most recent activity first
  const [chats, setChats] = useState<StudyChat[]>([]);
  // The chat on screen. Kept even if the match ends, so we can say whose chat ended.
  const [openMatch, setOpenMatch] = useState<StudyMatch | null>(null);
  const [busyCourse, setBusyCourse] = useState<string | null>(null);
  // The one-time "turn on notifications?" card, shown after the first buddy search (lib/notifications.ts)
  const [askNotify, setAskNotify] = useState(false);
  const [notice, setNotice] = useState("");
  // Something I did that didn't work (a search, Stop)
  const [error, setError] = useState("");
  // The page's own data (courses, requests, chats) didn't load; offered again with Try again
  const [loadError, setLoadError] = useState("");
  // Phones: the course list fills the page, and an open chat covers the whole screen like a messaging app
  const isPhone = useIsPhone();
  // Tapping a study buddy notification opens /study-buddy?chat=<match id>
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedChat = searchParams.get("chat");
  // "Find a study buddy in CMPUT 174" on the calendar opens /study-buddy?course=CMPUT 174 (buddyLink)
  const linkedCourse = searchParams.get("course");

  // Reload my requests and chats from Supabase
  const refresh = useCallback(
    () =>
      Promise.all([loadRequests(), loadChats()])
        .then(([newRequests, newChats]) => {
          setRequests(newRequests);
          setChats(newChats);
        })
        .catch((e) => setLoadError(loadErrorText(e, "Couldn't load your study buddies."))),
    []
  );

  // Open a chat. It's read now, so its dot goes at once instead of waiting for the server to catch up.
  const openChat = useCallback((match: StudyMatch) => {
    setOpenMatch(match);
    setNotice("");
    setChats((current) => current.map((c) => (c.id === match.id ? { ...c, unread: false } : c)));
  }, []);

  // Which courses I can look for a buddy in
  const loadCourses = useCallback(
    () =>
      loadDeadlines()
        .then((deadlines) => {
          const today = todayISO();
          // Personal items have no course, so they never count as being in one
          const upcoming = deadlines.flatMap((d) => (d.date >= today && d.course !== null ? [normalizeCourse(d.course)] : []));
          setMyCourses([...new Set(upcoming)].filter(Boolean));
          setCoursesFailed(false);
        })
        .catch((e) => {
          setMyCourses([]);
          setCoursesFailed(true);
          setLoadError(loadErrorText(e, "Couldn't load your courses."));
        }),
    []
  );

  // Who I am, and my courses
  useEffect(() => {
    if (!supabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => setMe(data.session?.user.id ?? null));
    loadCourses();
  }, [loadCourses]);

  // Try again after a load failed: everything the page loads, from the start
  function reload() {
    setLoadError("");
    setMyCourses(null);
    setCoursesFailed(false);
    loadCourses();
    refresh();
  }

  // Load my requests and chats, then keep them live: someone matching with me, a chat ending or being read,
  // and new messages (for the previews). Supabase only sends my own rows. A new match shows up as an unread
  // "New match. Say hi!" row, so there's no separate notice for it.
  useEffect(() => {
    if (!supabaseConfigured || !me) return;
    refresh();
    const channel = supabase
      .channel("study-buddy-page")
      .on("postgres_changes", { event: "*", schema: "public", table: "study_matches" }, () => refresh())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "study_messages" }, () => refresh())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [me, refresh]);

  // Open the chat a notification pointed to, then tidy the address bar.
  // Loads the matches fresh, since a brand new match may not be in the list yet.
  useEffect(() => {
    if (!supabaseConfigured || !linkedChat || !me) return;
    let active = true;
    loadChats()
      .then((newChats) => {
        if (!active) return;
        setChats(newChats);
        const chat = newChats.find((c) => String(c.id) === linkedChat);
        if (chat) openChat(chat);
        setSearchParams({}, { replace: true });
      })
      .catch((e) => setError(loadErrorText(e, "Couldn't open that chat.")));
    return () => {
      active = false;
    };
  }, [linkedChat, me, openChat, setSearchParams]);

  // Bring the linked course into view once the list is drawn. It stays outlined until the page is left.
  const coursesLoaded = myCourses !== null;
  useEffect(() => {
    if (!linkedCourse || !coursesLoaded) return;
    document.getElementById(courseHeadingId(linkedCourse))?.scrollIntoView({ block: "center" });
  }, [linkedCourse, coursesLoaded]);

  if (!supabaseConfigured) {
    return (
      <main className="page buddy-page">
        <PageHeader
          title="Study buddy"
          sub="Study buddy needs login. Add the Supabase keys to frontend/.env (see the README)."
          className="mb-0"
        />
      </main>
    );
  }

  // My calendar's courses, plus any I'm still waiting or matched in
  const courses = [
    ...new Set([...(myCourses ?? []), ...requests.map((r) => r.course), ...chats.map((c) => c.course)]),
  ].sort();
  const openIsActive = openMatch !== null && chats.some((c) => c.id === openMatch.id);
  const noCourses = myCourses !== null && !coursesFailed && !loadError && courses.length === 0;

  async function find(course: string) {
    setBusyCourse(course);
    setError("");
    setNotice("");
    try {
      const match = await findBuddy(course);
      // Refresh first, so the new match is in the list before its chat opens
      await refresh();
      // No match means I'm waiting now, which the course's "Looking for a classmate" row shows
      if (match) openChat(match);
      // Asked once, ever: the first search is when knowing about a match or a reply starts to matter
      if (!wasAsked("study-buddy")) {
        markAsked("study-buddy");
        setAskNotify(true);
      }
    } catch (e) {
      setError(errorText(e, "Couldn't search for a buddy."));
    } finally {
      setBusyCourse(null);
    }
  }

  async function stopSearching(course: string) {
    setBusyCourse(course);
    setError("");
    try {
      await cancelRequest(course);
      setNotice("");
      await refresh();
    } catch (e) {
      setError(errorText(e, "Couldn't stop searching."));
    } finally {
      setBusyCourse(null);
    }
  }

  // After unmatching, blocking or reporting from the chat
  function leaveChat(message: string) {
    setOpenMatch(null);
    setNotice(message);
    refresh();
  }

  return (
    <main className="page buddy-page">
      <PageHeader title="Study buddy" className="buddy-head" />

      {/* Didn't load: the one fix right in it. What did load (chats from before) stays usable below. */}
      {loadError && (
        <Notice
          tone="error"
          role="alert"
          className="mb-4"
          icon={<IconAlert size={18} />}
          action={
            <Button size="sm" onClick={reload}>
              Try again
            </Button>
          }
        >
          {loadError}
        </Notice>
      )}
      {error && (
        <Notice tone="error" role="alert" className="mb-4">
          <IconAlert size={18} />
          <span className="flex-1">{error}</span>
          <IconButton label="Close" onClick={() => setError("")}>
            <IconX size={16} />
          </IconButton>
        </Notice>
      )}
      {notice && (
        <Notice tone="info" className="mb-4">
          {notice}
        </Notice>
      )}
      {askNotify && (
        <NotificationPrompt
          title="Want to know when you're matched?"
          text="Cohort can tell you as soon as a classmate pairs with you, and when your buddy sends a message."
          onClose={() => setAskNotify(false)}
        />
      )}

      {/* No courses at all: the whole page is one invitation (.is-empty drops the empty chat pane beside it) */}
      <div className={`buddy-layout${noCourses ? " is-empty" : ""}`}>
        <div className="buddy-list">
          {/* Buddies are matched by course, so the way in is adding some. (Not when the courses failed to load: the
              error above says so instead.) */}
          {noCourses && (
            <EmptyState
              icon={<IconUsers size={24} />}
              title="Find classmates to study with"
              text="Buddies are matched by course, so add yours first."
              actions={
                <Button to="/upload" variant="primary" size="lg">
                  Upload a syllabus
                </Button>
              }
            />
          )}
          {/* Loading: course headings and rows in grey (only if it takes a moment) */}
          {myCourses === null && (
            <div role="status">
              <span className="sr-only">Loading your courses</span>
              <Skeleton>
                {[0, 1].map((section) => (
                  <div key={section} className="buddy-course">
                    <SkeletonBar width={64} height={10} style={{ margin: "6px 0 12px" }} />
                    {[0, 1].map((row) => (
                      <SkeletonRow key={row}>
                        <SkeletonCircle size={40} />
                        <SkeletonLines>
                          <SkeletonBar width={row ? "40%" : "55%"} />
                          <SkeletonBar width="70%" height={9} />
                        </SkeletonLines>
                      </SkeletonRow>
                    ))}
                  </div>
                ))}
              </Skeleton>
            </div>
          )}

          {/* After my courses are in, so the list appears once, in order, instead of under the loading rows */}
          {myCourses !== null &&
            courses.map((course) => {
              // Most recent activity first, since loadChats orders them that way
              const courseChats = chats.filter((c) => c.course === course);
              const waiting = requests.find((r) => r.course === course);
              const full = courseChats.length >= MAX_BUDDIES_PER_COURSE;
              // Finding a buddy needs an upcoming deadline in the course (find_study_buddy refuses otherwise).
              // A finished course stays listed while you have buddies in it, and those chats keep working.
              const finished = myCourses !== null && !coursesFailed && !myCourses.includes(course);
              const busy = busyCourse !== null;
              const headingId = courseHeadingId(course);
              // Why there's no Find a buddy row, in its place
              const why =
                finished && !waiting
                  ? "No upcoming deadlines, so no new buddies here. Your chats stay open."
                  : full
                    ? `${MAX_BUDDIES_PER_COURSE} buddies is the most. Unmatch one to find someone new.`
                    : null;
              return (
                <section
                  key={course}
                  aria-labelledby={headingId}
                  className={`buddy-course${course === linkedCourse ? " is-linked" : ""}`}
                >
                  <h2 id={headingId} className="buddy-course-name">
                    {course}
                  </h2>
                  <ul className="buddy-chats">
                    {me &&
                      courseChats.map((chat) => {
                        const name = partnerName(chat, me);
                        const open = openMatch?.id === chat.id;
                        // The open chat is being read, even if the server hasn't caught up yet
                        const unread = chat.unread && !open;
                        return (
                          <li key={chat.id}>
                            <button
                              type="button"
                              onClick={() => openChat(chat)}
                              aria-current={open || undefined}
                              className={`chat-row ${unread ? "is-unread" : ""}`}
                            >
                              <Avatar name={name} seed={partnerId(chat, me)} size="lg" />
                              <span className="row-text">
                                <span className="chat-row-top">
                                  <span className="row-title">{name}</span>
                                  <time dateTime={chat.last_at ?? chat.created_at} className="chat-row-time">
                                    {listTime(chat.last_at ?? chat.created_at)}
                                  </time>
                                </span>
                                <span className="chat-row-preview">{previewText(chat)}</span>
                              </span>
                              {unread && (
                                <span className="unread-dot">
                                  <span className="sr-only">Unread</span>
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    {waiting ? (
                      <li>
                        <div className="chat-row is-looking">
                          <span className="chat-row-icon">
                            <IconSearch size={16} />
                          </span>
                          <span className="row-text">
                            <span className="row-title">Looking for a classmate</span>
                            <span className="chat-row-preview">
                              Since {shortDate(waiting.created_at)} · stops after {REQUEST_DAYS} days
                            </span>
                          </span>
                          <Button
                            variant="quiet"
                            size="sm"
                            icon={<IconX size={14} />}
                            disabled={busy}
                            onClick={() => stopSearching(course)}
                          >
                            Stop
                          </Button>
                        </div>
                      </li>
                    ) : (
                      !full &&
                      !finished && (
                        <li>
                          <button type="button" disabled={busy} onClick={() => find(course)} className="chat-row chat-row-find">
                            <span className="chat-row-icon">
                              {busyCourse === course ? <Spinner /> : <IconPlus size={16} />}
                            </span>
                            <span className="row-title">
                              {busyCourse === course
                                ? "Searching…"
                                : courseChats.length
                                  ? "Find another buddy"
                                  : "Find a buddy"}
                            </span>
                          </button>
                        </li>
                      )
                    )}
                    {why && (
                      <li>
                        <p className="chat-row-why">{why}</p>
                      </li>
                    )}
                  </ul>
                </section>
              );
            })}
        </div>

        {!isPhone && !noCourses && (
          <section aria-label="Chat" className="buddy-chat">
            {openMatch && me && openIsActive ? (
              // A fresh chat for each match, so messages and drafts don't carry over
              <Chat key={openMatch.id} match={openMatch} me={me} onLeave={leaveChat} />
            ) : openMatch && me ? (
              <div key={`ended-${openMatch.id}`} className="chat-blank">
                <p>
                  Your chat with {partnerName(openMatch, me)} in {openMatch.course} has ended.
                </p>
                <Button size="sm" onClick={() => setOpenMatch(null)}>
                  Close
                </Button>
              </div>
            ) : (
              <div className="chat-blank">
                {me && chats.length > 0 ? (
                  <>
                    <span className="chat-blank-faces">
                      {chats.slice(0, 3).map((chat) => (
                        <Avatar key={chat.id} name={partnerName(chat, me)} seed={partnerId(chat, me)} size="xl" />
                      ))}
                    </span>
                    <p>Pick a chat to open it</p>
                  </>
                ) : (
                  // Nothing to open yet; the Find a buddy rows beside it are how one starts. (Not while loading, or when
                  // the chats didn't load: then it isn't known.)
                  myCourses !== null && !loadError && (
                    <EmptyState tone="quiet" icon={<IconUsers size={24} />} titleAs="p" title="No chats yet" />
                  )
                )}
              </div>
            )}
          </section>
        )}
      </div>

      {isPhone && openMatch && me && (
        <section aria-label="Chat" className="chat-screen">
          {openIsActive ? (
            <Chat key={openMatch.id} match={openMatch} me={me} onLeave={leaveChat} onBack={() => setOpenMatch(null)} />
          ) : (
            <>
              <div className="chat-head">
                <IconButton label="Back to your courses" onClick={() => setOpenMatch(null)}>
                  <IconChevronLeft size={22} />
                </IconButton>
              </div>
              <div className="chat-blank">
                <p>
                  Your chat with {partnerName(openMatch, me)} in {openMatch.course} has ended.
                </p>
              </div>
            </>
          )}
        </section>
      )}
    </main>
  );
}

type ChatProps = {
  match: StudyMatch;
  me: string;
  onLeave: (notice: string) => void;
  // Phones only: back to the course list. Also opens the ··· menu as a bottom sheet instead of a dropdown.
  onBack?: () => void;
};

function Chat({ match, me, onLeave, onBack }: ChatProps) {
  const [messages, setMessages] = useState<StudyMessage[]>([]);
  // The newest message that was already there when the chat opened. Only messages after it pop in, so opening a
  // chat doesn't replay the whole conversation. null until the first load is back.
  const [settledId, setSettledId] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The messages didn't load: what to do about it. Bumping loadCount (Try again) loads them again.
  const [loadFailed, setLoadFailed] = useState("");
  const [loadCount, setLoadCount] = useState(0);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  // The ··· menu: Unmatch, Block and Report
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // Their profile popup (components/BuddyProfile.tsx), opened from the header or their avatar on a message
  const [profileOpen, setProfileOpen] = useState(false);
  // Unmatch or Block was pressed: asks in ConfirmDialog first
  const [asking, setAsking] = useState<"unmatch" | "block" | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const name = partnerName(match, me);
  const seed = partnerId(match, me);

  // Add messages we don't have yet (my own send and the live echo both arrive)
  const merge = useCallback((incoming: StudyMessage[]) => {
    setMessages((current) => {
      const seen = new Set(current.map((m) => m.id));
      const added = incoming.filter((m) => !seen.has(m.id));
      return added.length ? [...current, ...added].sort((a, b) => a.id - b.id) : current;
    });
  }, []);

  // Load the chat (again after Try again)
  useEffect(() => {
    loadMessages(match.id)
      .then((loaded) => {
        merge(loaded);
        setSettledId(loaded.reduce((newest, m) => Math.max(newest, m.id), 0));
      })
      .catch((e) => {
        console.error(e);
        setLoadFailed(fixFor(e));
      });
  }, [match.id, merge, loadCount]);

  // Mark it read, and listen for new messages while it's open
  useEffect(() => {
    markRead(match.id).catch(console.error);
    // Its notification is old news now
    closeNotifications(`chat-${match.id}`).catch(console.error);
    const channel = supabase
      .channel(`study-chat-${match.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "study_messages", filter: `match_id=eq.${match.id}` },
        (payload) => {
          const message = payload.new as StudyMessage;
          merge([message]);
          // I'm looking at it, so it's not unread. Only if I really am: a chat left open in a background tab
          // used to mark every new message read, so no notification ever went out for it.
          if (message.sender !== me && document.visibilityState === "visible") markRead(match.id).catch(console.error);
        }
      )
      .subscribe();
    // Back on the tab: now it's been seen
    const onVisible = () => {
      if (document.visibilityState === "visible") markRead(match.id).catch(console.error);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      supabase.removeChannel(channel);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [match.id, me, merge]);

  // Keep the newest message in view
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length]);

  // The desktop dropdown closes on Escape or a click anywhere else, like the + menu (components/AddMenu.tsx)
  useEffect(() => {
    if (!menuOpen || onBack) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    function onPointerDown(e: PointerEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menuOpen, onBack]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    setError("");
    try {
      merge([await sendMessage(match.id, body)]);
    } catch (err) {
      // Put it back so it isn't lost
      setDraft(body);
      setError(errorText(err, "Couldn't send."));
    }
  }

  // Run unmatch, block or report, then close the chat with a message
  async function run(action: () => Promise<void>, notice: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      onLeave(notice);
    } catch (e) {
      setError(errorText(e, "Something went wrong. Please try again."));
      setBusy(false);
    }
  }

  function confirmUnmatch() {
    setAsking("unmatch");
  }

  function confirmBlock() {
    setAsking("block");
  }

  function sendReport(e: FormEvent) {
    e.preventDefault();
    run(() => report(match.id, reason), `Thanks for telling us. The Cohort team will look at your report, and ${name} is blocked.`);
  }

  // The ··· menu's items: a dropdown on desktop, a bottom sheet on phones
  function pick(action: () => void) {
    setMenuOpen(false);
    action();
  }
  const menuItems = (
    <MenuList>
      <MenuItem onClick={() => pick(confirmUnmatch)}>Unmatch</MenuItem>
      <MenuItem danger onClick={() => pick(confirmBlock)}>
        Block {name}
      </MenuItem>
      <MenuItem danger onClick={() => pick(() => setReporting(true))}>
        Report {name}
      </MenuItem>
    </MenuList>
  );

  const runs = toRuns(messages, me);

  return (
    <div className="chat-pane">
      <div className="chat-head">
        {onBack && (
          <IconButton label="Back to your courses" onClick={onBack}>
            <IconChevronLeft size={22} />
          </IconButton>
        )}
        <button type="button" className="chat-profile" onClick={() => setProfileOpen(true)}>
          <Avatar name={name} seed={seed} size="lg" />
          <span className="row-text">
            <span className="row-title">{name}</span>
            <span className="row-meta">{match.course}</span>
          </span>
          <span className="sr-only">View profile</span>
        </button>
        <div ref={menuRef} className="chat-menu">
          <IconButton
            label="Chat options"
            title="Chat options"
            className="chat-more"
            aria-haspopup="true"
            aria-expanded={menuOpen}
            disabled={busy}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <IconMore size={20} />
          </IconButton>
          {menuOpen && !onBack && <div className="account-menu chat-menu-list">{menuItems}</div>}
        </div>
      </div>

      {menuOpen && onBack && (
        <Sheet title={`Chat with ${name}`} showTitle={false} onClose={() => setMenuOpen(false)}>
          {menuItems}
          <Button size="lg" block className="mt-3" onClick={() => setMenuOpen(false)}>
            Cancel
          </Button>
        </Sheet>
      )}

      {asking === "unmatch" && (
        <ConfirmDialog
          title={`Unmatch with ${name}?`}
          confirmLabel="Unmatch"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            run(() => unmatch(match.id), `You unmatched with ${name}. You won't be paired again in ${match.course} for a day.`);
          }}
        >
          The chat closes for both of you, and you won't be paired again in {match.course} for a day. To never be
          paired with {name} again, block them instead.
        </ConfirmDialog>
      )}

      {asking === "block" && (
        <ConfirmDialog
          title={`Block ${name}?`}
          confirmLabel="Block"
          danger
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            run(() => block(match.id), `You blocked ${name}. You won't be paired with them again. You can undo this on the Manage account page.`);
          }}
        >
          The chat ends now and you won't be paired with them again, in any course, unless you unblock them from
          Manage account. They'll only see that the chat ended.
        </ConfirmDialog>
      )}

      {profileOpen && (
        <BuddyProfile
          matchId={match.id}
          name={name}
          seed={seed}
          course={match.course}
          onClose={() => setProfileOpen(false)}
          onBlock={() => {
            setProfileOpen(false);
            confirmBlock();
          }}
          onReport={() => {
            setProfileOpen(false);
            setReporting(true);
          }}
        />
      )}

      {reporting && (
        <form onSubmit={sendReport} className="chat-report">
          <Field
            label={
              <>
                What happened? This goes to the Cohort team with a copy of this chat, not to {name}. Reporting also
                blocks them.
              </>
            }
          >
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={MAX_REPORT}
              className="h-20"
              autoFocus
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="danger" size="sm" disabled={busy || !reason.trim()}>
              Send report and block
            </Button>
            <Button variant="quiet" size="sm" onClick={() => setReporting(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      <div ref={listRef} aria-live="polite" className="chat-log">
        <p className="chat-safety">Meet somewhere public on campus, and don't share personal details until you're comfortable.</p>

        {/* Couldn't load: in the middle of the chat, where the messages would be */}
        {loadFailed && messages.length === 0 && (
          <EmptyState
            tone="error"
            role="alert"
            className="chat-state"
            icon={<IconAlert size={24} />}
            title="Couldn't load messages"
            titleAs="p"
            text={loadFailed}
            actions={
              <Button
                onClick={() => {
                  setLoadFailed("");
                  setLoadCount((n) => n + 1);
                }}
              >
                Try again
              </Button>
            }
          />
        )}

        {messages.length === 0 && settledId !== null && (
          <div className="chat-hello">
            <Avatar name={name} seed={seed} size="xl" />
            <p>Say hi to {name} and suggest a time and place to study.</p>
          </div>
        )}

        {runs.map((run) => {
          const last = run.messages[run.messages.length - 1];
          return (
            <Fragment key={run.messages[0].id}>
              {run.day && <p className="chat-day">{run.day}</p>}
              <div className={`msg-run ${run.mine ? "mine" : ""}`}>
                {/* Out of the tab order and hidden from screen readers: the header button opens the same profile */}
                {!run.mine && (
                  <button
                    type="button"
                    className="msg-avatar"
                    tabIndex={-1}
                    aria-hidden="true"
                    title={`${name}'s profile`}
                    onClick={() => setProfileOpen(true)}
                  >
                    <Avatar name={name} seed={seed} size="lg" />
                  </button>
                )}
                <div className="msg-stack">
                  {run.messages.map((m) => (
                    <div
                      key={m.id}
                      title={`${dayLabel(m.created_at)}, ${clockTime(m.created_at)}`}
                      className={`bubble ${settledId !== null && m.id > settledId ? "is-new" : ""}`}
                    >
                      {m.body}
                    </div>
                  ))}
                  <time dateTime={last.created_at} className="msg-time">
                    <span className="sr-only">{run.mine ? "You" : name}, </span>
                    {clockTime(last.created_at)}
                  </time>
                </div>
              </div>
            </Fragment>
          );
        })}
      </div>

      {error && <FieldError className="chat-error">{error}</FieldError>}

      <form onSubmit={send} className="composer">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={MAX_MESSAGE}
          placeholder={`Message ${name}`}
          aria-label="Message"
          className="composer-input"
          autoFocus
        />
        <Button
          type="submit"
          variant="primary"
          className="send-btn"
          aria-label="Send"
          title="Send"
          disabled={busy || !draft.trim()}
        >
          <IconSend size={18} />
        </Button>
      </form>
    </div>
  );
}

export default StudyBuddy;
