// Study buddy page: issue #67
// Pick one of your courses, get paired with a classmate who's also looking, then chat.
// Up to 5 buddies per course at once and 3 new ones a day (20261129120000_multiple_study_buddies.sql).
// The rules (who can match, what a match sees, block and report) live in
// supabase/migrations/20261119120000_study_buddy.sql. Calls to Supabase are in lib/studyBuddy.ts.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import Avatar from "../components/Avatar";
import BuddyProfile from "../components/BuddyProfile";
import ConfirmDialog from "../components/ConfirmDialog";
import { normalizeCourse } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import { todayISO } from "../lib/library";
import { closeNotifications } from "../lib/notifications";
import {
  MAX_BUDDIES_PER_COURSE,
  MAX_MESSAGE,
  MAX_NEW_PER_DAY,
  MAX_REPORT,
  REQUEST_DAYS,
  block,
  cancelRequest,
  findBuddy,
  loadMatches,
  loadMessages,
  loadRequests,
  markRead,
  partnerName,
  report,
  sendMessage,
  unmatch,
  type StudyMatch,
  type StudyMessage,
  type StudyRequest,
} from "../lib/studyBuddy";
import { supabase, supabaseConfigured } from "../lib/supabase";
import { useIsPhone } from "../lib/useIsPhone";
import NotificationPrompt from "../components/NotificationPrompt";
import Sheet from "../components/Sheet";
import { IconChevronLeft, IconMore, IconSend, IconUsers, IconX } from "../components/Icons";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

// Their messages are grouped like Discord: the avatar shows on the first of a run, and a pause this long starts
// a new run
const RUN_GAP_MS = 10 * 60 * 1000;

// "Nov 19"
function shortDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
  const [requests, setRequests] = useState<StudyRequest[]>([]);
  const [matches, setMatches] = useState<StudyMatch[]>([]);
  // The chat on screen. Kept even if the match ends, so we can say whose chat ended.
  const [openMatch, setOpenMatch] = useState<StudyMatch | null>(null);
  const [busyCourse, setBusyCourse] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // Phones: the course list fills the page, and an open chat covers the whole screen like a messaging app
  const isPhone = useIsPhone();
  // Tapping a study buddy notification opens /study-buddy?chat=<match id>
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedChat = searchParams.get("chat");

  // Reload my requests and matches from Supabase
  const refresh = useCallback(
    () =>
      Promise.all([loadRequests(), loadMatches()])
        .then(([newRequests, newMatches]) => {
          setRequests(newRequests);
          setMatches(newMatches);
        })
        .catch((e) => setError(errorText(e, "Couldn't load study buddies."))),
    []
  );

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
        setError(errorText(e, "Couldn't load your courses."));
      });
  }, []);

  // Load my requests and matches, then keep them live: someone matching with me, or ending a chat
  useEffect(() => {
    if (!supabaseConfigured || !me) return;
    refresh();
    const channel = supabase
      .channel("study-buddy-page")
      .on("postgres_changes", { event: "*", schema: "public", table: "study_matches" }, (payload) => {
        if (payload.eventType === "INSERT") {
          const m = payload.new as StudyMatch;
          // Whoever clicked last made the match (user_a), so only the person who was waiting needs telling
          if (m.user_b === me) setNotice(`You're matched with ${m.user_a_name} in ${m.course}. Say hi!`);
        }
        refresh();
      })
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
    loadMatches()
      .then((newMatches) => {
        if (!active) return;
        setMatches(newMatches);
        const match = newMatches.find((m) => String(m.id) === linkedChat);
        if (match) {
          setOpenMatch(match);
          setNotice("");
        }
        setSearchParams({}, { replace: true });
      })
      .catch((e) => setError(errorText(e, "Couldn't open that chat.")));
    return () => {
      active = false;
    };
  }, [linkedChat, me, setSearchParams]);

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
    ...new Set([...(myCourses ?? []), ...requests.map((r) => r.course), ...matches.map((m) => m.course)]),
  ].sort();
  const openIsActive = openMatch !== null && matches.some((m) => m.id === openMatch.id);

  async function find(course: string) {
    setBusyCourse(course);
    setError("");
    setNotice("");
    try {
      const match = await findBuddy(course);
      // Refresh first, so the new match is in the list before its chat opens
      await refresh();
      if (match) {
        setOpenMatch(match);
      } else {
        setNotice(`You're in the queue for ${course}. You'll be paired as soon as a classmate joins.`);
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
      {requests.length > 0 && (
        <NotificationPrompt
          id="study-buddy"
          title="Want to know when you're matched?"
          text="Cohort can tell you as soon as a classmate pairs with you, and when your buddy sends a message."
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

          <ul className="rows">
            {courses.map((course) => {
              // Oldest first, since loadMatches orders them that way
              const courseMatches = matches.filter((m) => m.course === course);
              const waiting = requests.find((r) => r.course === course);
              const full = courseMatches.length >= MAX_BUDDIES_PER_COURSE;
              const busy = busyCourse !== null;
              return (
                <li key={course} className="row">
                  <div className="row-text">
                    <p className={`row-title ${courseMatches.some((m) => m.id === openMatch?.id) ? "text-accent" : ""}`}>
                      {course}
                    </p>
                    {waiting ? (
                      <p className="row-meta">
                        Waiting since {shortDate(waiting.created_at)}. We stop looking after {REQUEST_DAYS} days.
                      </p>
                    ) : (
                      full && (
                        <p className="row-meta">
                          {MAX_BUDDIES_PER_COURSE} buddies is the most. Unmatch one to find someone new.
                        </p>
                      )
                    )}
                  </div>
                  {waiting ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => stopSearching(course)}
                      className="btn btn-quiet btn-sm"
                    >
                      <IconX size={14} />
                      Stop searching
                    </button>
                  ) : (
                    !full && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => find(course)}
                        className="btn btn-sm"
                      >
                        {busyCourse === course && <span className="spinner" />}
                        {busyCourse === course ? "Searching…" : courseMatches.length ? "Find another" : "Find a buddy"}
                      </button>
                    )
                  )}
                  {courseMatches.length > 0 && me && (
                    <div className="buddy-list">
                      {courseMatches.map((match) => (
                        // Each buddy shown as a person (letter + first name) instead of a "Chat with ..." sentence
                        <button
                          key={match.id}
                          type="button"
                          onClick={() => {
                            setOpenMatch(match);
                            setNotice("");
                          }}
                          aria-pressed={openMatch?.id === match.id}
                          aria-label={`Chat with ${partnerName(match, me)}`}
                          className={`btn btn-sm buddy-btn ${openMatch?.id === match.id ? "btn-primary" : ""}`}
                        >
                          <Avatar name={partnerName(match, me)} />
                          {partnerName(match, me)}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {!isPhone && (
          <section aria-label="Chat" className="panel flex h-[min(640px,75vh)] min-h-[28rem] flex-col">
            {openMatch && me && openIsActive ? (
              // A fresh chat for each match, so messages and drafts don't carry over
              <Chat key={openMatch.id} match={openMatch} me={me} onLeave={leaveChat} />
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
                <h2 className="section-title">{matches.length ? "Pick a buddy" : "No buddies yet"}</h2>
                <p className="muted mt-1">
                  {matches.length
                    ? "Choose a buddy's name on one of your courses to open the conversation."
                    : "Choose Find a buddy on a course. If no one is waiting, you'll be paired with the next classmate who joins."}
                </p>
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
  onLeave: (notice: string) => void;
  // Phones only: back to the course list. Also swaps the header buttons for a ⋮ menu.
  onBack?: () => void;
};

function Chat({ match, me, onLeave, onBack }: ChatProps) {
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
          // I'm looking at it, so it's not unread
          if (message.sender !== me) markRead(match.id).catch(console.error);
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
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
            <Avatar name={name} size="lg" />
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
            <Avatar name={name} size="lg" />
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
            run(() => unmatch(match.id), `You unmatched with ${name}. You won't be paired again in ${match.course}.`);
          }}
        >
          The chat closes for both of you, and you won't be paired again in {match.course}.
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
                <small>End the chat. You won't be paired again in {match.course}.</small>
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
                  <Avatar name={name} size="lg" />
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
