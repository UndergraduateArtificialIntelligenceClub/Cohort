// Study buddy page: issue #67
// Pick one of your courses, get paired with a classmate who's also looking, then chat.
// The list is an inbox grouped by course: each chat shows its last message, time and an unread dot
// (my_study_chats in 20261201140000_study_buddy_inbox.sql), and each course ends with its Find a buddy row.
// Up to 5 buddies per course at once and 3 new ones a day (20261129120000_multiple_study_buddies.sql).
// The rules (who can match, what a match sees, block and report) live in
// supabase/migrations/20261119120000_study_buddy.sql. Calls to Supabase are in lib/studyBuddy.ts.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import Avatar from "../components/Avatar";
import BuddyProfile from "../components/BuddyProfile";
import { loadBuddyAvatars, type AvatarLook } from "../lib/avatar";
import ConfirmDialog from "../components/ConfirmDialog";
import { normalizeCourse } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import { todayISO } from "../lib/library";
import { closeNotifications, markAsked, wasAsked } from "../lib/notifications";
import {
  MAX_BUDDIES_PER_COURSE,
  MAX_MESSAGE,
  MAX_NEW_PER_DAY,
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
import Sheet from "../components/Sheet";
import { IconChevronLeft, IconMore, IconPlus, IconSearch, IconSend, IconUsers, IconX } from "../components/Icons";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

// Their messages are grouped like Discord: the avatar shows on the first of a run, and a pause this long starts
// a new run
const RUN_GAP_MS = 10 * 60 * 1000;

// "Nov 19"
// The id of a course's heading in the list, also what a ?course= link scrolls to
const courseHeadingId = (course: string) => `buddy-course-${course.replace(/\s+/g, "-")}`;

function shortDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// A chat row's time: "3:05 PM" today, "Nov 19" on other days
function listTime(timestamp: string) {
  const date = new Date(timestamp);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : shortDate(timestamp);
}

// A chat row's second line: the last message, or a nudge if nobody has written yet
function previewText(chat: StudyChat) {
  if (chat.last_body === null) return chat.unread ? "New match. Say hi!" : "No messages yet. Say hi!";
  return chat.last_from_me ? `You: ${chat.last_body}` : chat.last_body;
}

// "3:05 PM" today, "Nov 19, 3:05 PM" on other days
function messageTime(timestamp: string) {
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? time : `${shortDate(timestamp)}, ${time}`;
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
  // Each chat's buddy picture (lib/avatar.ts), by match id. Missing means their grey letter.
  const [avatars, setAvatars] = useState<Record<number, AvatarLook>>({});
  // The chat on screen. Kept even if the match ends, so we can say whose chat ended.
  const [openMatch, setOpenMatch] = useState<StudyMatch | null>(null);
  const [busyCourse, setBusyCourse] = useState<string | null>(null);
  // The one-time "turn on notifications?" card, shown after the first buddy search (lib/notifications.ts)
  const [askNotify, setAskNotify] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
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
        .catch((e) => setError(errorText(e, "Couldn't load study buddies."))),
    []
  );

  // Open a chat. It's read now, so its dot goes at once instead of waiting for the server to catch up.
  const openChat = useCallback((match: StudyMatch) => {
    setOpenMatch(match);
    setNotice("");
    setChats((current) => current.map((c) => (c.id === match.id ? { ...c, unread: false } : c)));
  }, []);

  // Who I am, and which courses I can look for a buddy in
  useEffect(() => {
    if (!supabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => setMe(data.session?.user.id ?? null));
    loadDeadlines()
      .then((deadlines) => {
        const today = todayISO();
        // Personal items have no course, so they never count as being in one
        const upcoming = deadlines.flatMap((d) => (d.date >= today && d.course !== null ? [normalizeCourse(d.course)] : []));
        setMyCourses([...new Set(upcoming)].filter(Boolean));
      })
      .catch((e) => {
        setMyCourses([]);
        setCoursesFailed(true);
        setError(errorText(e, "Couldn't load your courses."));
      });
  }, []);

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

  // Buddies' pictures, loaded again only when the set of chats changes, not on every new message (a photo is
  // about 15 KB)
  const chatIds = chats.map((c) => c.id).join(",");
  useEffect(() => {
    if (!supabaseConfigured || !chatIds) return;
    let active = true;
    loadBuddyAvatars().then((newAvatars) => active && setAvatars(newAvatars));
    return () => {
      active = false;
    };
  }, [chatIds]);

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
      .catch((e) => setError(errorText(e, "Couldn't open that chat.")));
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
      <main className="page">
        <h1 className="page-title">Study buddy</h1>
        <p className="page-sub">Study buddy needs login. Add the Supabase keys to frontend/.env (see the README).</p>
      </main>
    );
  }

  // My calendar's courses, plus any I'm still waiting or matched in
  const courses = [
    ...new Set([...(myCourses ?? []), ...requests.map((r) => r.course), ...chats.map((c) => c.course)]),
  ].sort();
  const openIsActive = openMatch !== null && chats.some((c) => c.id === openMatch.id);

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
    <main className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Study buddy</h1>
          <p className="page-sub">
          Get paired with a classmate who's also looking in one of your courses, then message them here. Your buddy
          only sees your first name, never your email.
          </p>
        </div>
      </div>

      {error && <p className="notice notice-error mb-4">{error}</p>}
      {notice && <p className="notice notice-info mb-4">{notice}</p>}
      {askNotify && (
        <NotificationPrompt
          title="Want to know when you're matched?"
          text="Cohort can tell you as soon as a classmate pairs with you, and when your buddy sends a message."
          onClose={() => setAskNotify(false)}
        />
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <section aria-labelledby="buddy-courses" className="panel p-4">
          <div className="section-head mb-1">
            <h2 id="buddy-courses" className="section-title">
              Your courses
            </h2>
            <span className="muted text-xs">
              Up to {MAX_BUDDIES_PER_COURSE} per course, {MAX_NEW_PER_DAY} new a day
            </span>
          </div>

          {myCourses === null && <p className="muted">Loading…</p>}
          {myCourses !== null && courses.length === 0 && (
            <p className="muted">
              No upcoming deadlines yet.{" "}
              <Link to="/upload" className="link">
                Upload a syllabus
              </Link>{" "}
              and your courses show up here.
            </p>
          )}

          {courses.map((course) => {
            // Most recent activity first, since loadChats orders them that way
            const courseChats = chats.filter((c) => c.course === course);
            const waiting = requests.find((r) => r.course === course);
            const full = courseChats.length >= MAX_BUDDIES_PER_COURSE;
            // Finding a buddy needs an upcoming deadline in the course (find_study_buddy refuses otherwise).
            // A finished course stays listed while you have buddies in it, and those chats keep working.
            const finished = myCourses !== null && !coursesFailed && !myCourses.includes(course);
            const busy = busyCourse !== null;
            const headingId = courseHeadingId(course);
            return (
              <section
                key={course}
                aria-labelledby={headingId}
                className={`buddy-course${course === linkedCourse ? " is-linked" : ""}`}
              >
                <div className="buddy-course-head">
                  <h3 id={headingId} className="buddy-course-name">
                    {course}
                  </h3>
                  {finished && !waiting ? (
                    <p className="row-meta">No upcoming deadlines, so no new buddies here. Your chats stay open.</p>
                  ) : full && (
                    <p className="row-meta">{MAX_BUDDIES_PER_COURSE} buddies is the most. Unmatch one to find someone new.</p>
                  )}
                </div>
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
                            <Avatar name={name} look={avatars[chat.id]} size="lg" />
                            <span className="row-text">
                              <span className="chat-row-top">
                                <span className="row-title">{name}</span>
                                <time dateTime={chat.last_at ?? chat.created_at} className="row-meta">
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
                    <li className="chat-row">
                      <span className="chat-row-icon">
                        <IconSearch size={16} />
                      </span>
                      <span className="row-text">
                        <span className="row-title">Looking for a classmate</span>
                        <span className="row-meta">
                          Since {shortDate(waiting.created_at)}. You'll be paired as soon as one joins. We stop after{" "}
                          {REQUEST_DAYS} days.
                        </span>
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => stopSearching(course)}
                        className="btn btn-quiet btn-sm"
                      >
                        <IconX size={14} />
                        Stop
                      </button>
                    </li>
                  ) : (
                    !full &&
                    !finished && (
                      <li>
                        <button type="button" disabled={busy} onClick={() => find(course)} className="chat-row chat-row-find">
                          <span className="chat-row-icon">
                            {busyCourse === course ? <span className="spinner" /> : <IconPlus size={16} />}
                          </span>
                          <span className="row-text">
                            <span className="row-title">
                              {busyCourse === course
                                ? "Searching…"
                                : courseChats.length
                                  ? "Find another buddy"
                                  : "Find a buddy"}
                            </span>
                            {courseChats.length === 0 && busyCourse !== course && (
                              <span className="row-meta">Get paired with a classmate who's also looking</span>
                            )}
                          </span>
                        </button>
                      </li>
                    )
                  )}
                </ul>
              </section>
            );
          })}
        </section>

        {!isPhone && (
          <section aria-label="Chat" className="panel flex h-[min(640px,75vh)] min-h-[28rem] flex-col">
            {openMatch && me && openIsActive ? (
              // A fresh chat for each match, so messages and drafts don't carry over
              <Chat key={openMatch.id} match={openMatch} me={me} look={avatars[openMatch.id]} onLeave={leaveChat} />
            ) : openMatch && me ? (
              <div className="m-auto flex max-w-sm flex-col items-center gap-3 p-6 text-center">
                <p className="muted">
                  Your chat with {partnerName(openMatch, me)} in {openMatch.course} has ended.
                </p>
                <button
                  type="button"
                  onClick={() => setOpenMatch(null)}
                  className="btn btn-sm"
                >
                  Close
                </button>
              </div>
            ) : (
              <div className="m-auto flex max-w-sm flex-col items-center p-6 text-center">
                <span className="icon-tile">
                  <IconUsers />
                </span>
                <h2 className="section-title">{chats.length ? "Pick a chat" : "No buddies yet"}</h2>
                <p className="muted mt-1">
                  {chats.length
                    ? "Choose a chat under one of your courses to open it."
                    : "Choose Find a buddy under a course. If no one is waiting, you'll be paired with the next classmate who joins."}
                </p>
              </div>
            )}
          </section>
        )}
      </div>

      {isPhone && openMatch && me && (
        <section aria-label="Chat" className="chat-screen">
          {openIsActive ? (
            <Chat
              key={openMatch.id}
              match={openMatch}
              me={me}
              look={avatars[openMatch.id]}
              onLeave={leaveChat}
              onBack={() => setOpenMatch(null)}
            />
          ) : (
            <>
              <div className="chat-top">
                <button type="button" className="icon-btn" aria-label="Back to your courses" onClick={() => setOpenMatch(null)}>
                  <IconChevronLeft size={22} />
                </button>
              </div>
              <p className="muted m-auto max-w-xs p-6 text-center">
                Your chat with {partnerName(openMatch, me)} in {openMatch.course} has ended.
              </p>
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
  // Their picture, if they've picked one
  look: AvatarLook | undefined;
  onLeave: (notice: string) => void;
  // Phones only: back to the course list. Also swaps the header buttons for a ⋮ menu.
  onBack?: () => void;
};

function Chat({ match, me, look, onLeave, onBack }: ChatProps) {
  const [messages, setMessages] = useState<StudyMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  // Their profile popup (components/BuddyProfile.tsx), opened from the header or their avatar on a message
  const [profileOpen, setProfileOpen] = useState(false);
  // Unmatch or Block was pressed: asks in ConfirmDialog first
  const [asking, setAsking] = useState<"unmatch" | "block" | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const name = partnerName(match, me);

  // Add messages we don't have yet (my own send and the live echo both arrive)
  const merge = useCallback((incoming: StudyMessage[]) => {
    setMessages((current) => {
      const seen = new Set(current.map((m) => m.id));
      const added = incoming.filter((m) => !seen.has(m.id));
      return added.length ? [...current, ...added].sort((a, b) => a.id - b.id) : current;
    });
  }, []);

  // Load the chat, mark it read, and listen for new messages while it's open
  useEffect(() => {
    loadMessages(match.id)
      .then(merge)
      .catch((e) => setError(errorText(e, "Couldn't load messages.")));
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

  return (
    <>
      {onBack ? (
        <div className="chat-top">
          <button type="button" className="icon-btn" aria-label="Back to your courses" onClick={onBack}>
            <IconChevronLeft size={22} />
          </button>
          <button type="button" className="chat-profile" onClick={() => setProfileOpen(true)}>
            <Avatar name={name} look={look} size="lg" />
            <span className="row-text">
              <span className="row-title">{name}</span>
              <span className="row-meta">{match.course}</span>
            </span>
            <span className="sr-only">View profile</span>
          </button>
          <button type="button" className="icon-btn" aria-label="Chat options" disabled={busy} onClick={() => setMenuOpen(true)}>
            <IconMore size={22} />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1 border-b border-border px-4 py-3">
          <button type="button" className="chat-profile" onClick={() => setProfileOpen(true)}>
            <Avatar name={name} look={look} size="lg" />
            <span className="row-text">
              <span className="row-title">{name}</span>
              <span className="row-meta">{match.course}</span>
            </span>
            <span className="sr-only">View profile</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={confirmUnmatch}
            className="btn btn-quiet btn-sm"
          >
            Unmatch
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={confirmBlock}
            className="btn btn-quiet btn-sm btn-danger-text"
          >
            Block
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setReporting(!reporting)}
            className="btn btn-quiet btn-sm btn-danger-text"
          >
            Report
          </button>
        </div>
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
          look={look}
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

      {menuOpen && (
        <Sheet title={`Chat with ${name}`} showTitle={false} onClose={() => setMenuOpen(false)}>
          <ul className="sheet-list">
            <li>
              <button
                type="button"
                className="sheet-item sheet-item-2"
                onClick={() => {
                  setMenuOpen(false);
                  confirmUnmatch();
                }}
              >
                Unmatch
                <small>End the chat. You won't be paired again in {match.course} for a day.</small>
              </button>
            </li>
            <li>
              <button
                type="button"
                className="sheet-item sheet-item-2 text-danger"
                onClick={() => {
                  setMenuOpen(false);
                  confirmBlock();
                }}
              >
                Block {name}
                <small>You won't be paired with them again, in any course, unless you unblock them.</small>
              </button>
            </li>
            <li>
              <button
                type="button"
                className="sheet-item sheet-item-2 text-danger"
                onClick={() => {
                  setMenuOpen(false);
                  setReporting(true);
                }}
              >
                Report {name}
                <small>Goes to the Cohort team with a copy of this chat. Also blocks them.</small>
              </button>
            </li>
          </ul>
          <button type="button" className="btn btn-lg btn-block mt-3" onClick={() => setMenuOpen(false)}>
            Cancel
          </button>
        </Sheet>
      )}

      {reporting && (
        <form onSubmit={sendReport} className="flex flex-col gap-2 border-b border-border bg-danger-subtle px-4 py-3">
          <label className="field">
            <span className="field-label">
              What happened? This goes to the Cohort team with a copy of this chat, not to {name}. Reporting also
              blocks them.
            </span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={MAX_REPORT}
              className="input h-20"
              autoFocus
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !reason.trim()}
              className="btn btn-danger btn-sm"
            >
              Send report and block
            </button>
            <button
              type="button"
              onClick={() => setReporting(false)}
              className="btn btn-quiet btn-sm"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <p className="border-b border-border bg-bg px-4 py-2 text-xs text-ink-3">
        Meet somewhere public on campus, and don't share personal details until you're comfortable.
      </p>

      <div ref={listRef} aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
        {messages.length === 0 && (
          <p className="muted m-auto text-xs">No messages yet. Say hi and suggest a time and place to study.</p>
        )}
        {messages.map((m, i) => {
          const bubble = (
            <>
              {m.body}
              <time dateTime={m.created_at}>{messageTime(m.created_at)}</time>
            </>
          );
          if (m.sender === me) {
            return (
              <div key={m.id} className="bubble mine">
                {bubble}
              </div>
            );
          }
          const prev = messages[i - 1];
          const startsRun =
            !prev || prev.sender !== m.sender || Date.parse(m.created_at) - Date.parse(prev.created_at) > RUN_GAP_MS;
          return (
            <div key={m.id} className="msg-row">
              {/* Out of the tab order and hidden from screen readers: the header button opens the same profile */}
              {startsRun ? (
                <button
                  type="button"
                  className="msg-avatar"
                  tabIndex={-1}
                  aria-hidden="true"
                  title={`${name}'s profile`}
                  onClick={() => setProfileOpen(true)}
                >
                  <Avatar name={name} look={look} size="lg" />
                </button>
              ) : (
                <span className="w-8 flex-none" />
              )}
              <div className="bubble">{bubble}</div>
            </div>
          );
        })}
      </div>

      {error && <p className="error-text px-4 pb-2">{error}</p>}

      <form onSubmit={send} className="flex gap-2 border-t border-border px-4 py-3">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={MAX_MESSAGE}
          placeholder={`Message ${name}`}
          aria-label="Message"
          className="input min-w-0 flex-1"
          autoFocus
        />
        <button
          type="submit"
          disabled={busy || !draft.trim()}
          className="btn btn-primary"
        >
          <IconSend />
          Send
        </button>
      </form>
    </>
  );
}

export default StudyBuddy;
