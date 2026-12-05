import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import Avatar from "../components/Avatar";
import { IconPlus, IconSearch, IconUsers, IconX } from "../components/Icons";
import NotificationPrompt from "../components/NotificationPrompt";
import StudyChatThread from "../components/StudyChatThread";
import { StudyGroupCreate } from "../components/StudyGroupCreate";
import { StudyGroupInvites } from "../components/StudyGroupInvites";
import { normalizeCourse } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import { todayISO } from "../lib/library";
import { markAsked, wasAsked } from "../lib/notifications";
import {
  MAX_BUDDIES_PER_COURSE,
  MAX_NEW_PER_DAY,
  REQUEST_DAYS,
  cancelRequest,
  findBuddy,
  loadConversations,
  loadGroupInvites,
  loadPairMatches,
  loadRequests,
  resolveStudyConversation,
  subscribeStudyInbox,
  type StudyConversation,
} from "../lib/studyBuddy";
import { supabaseConfigured } from "../lib/supabase";
import { useIsPhone } from "../lib/useIsPhone";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const courseHeadingId = (course: string) => `buddy-course-${course.replace(/\s+/g, "-")}`;

function shortDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function listTime(timestamp: string) {
  const date = new Date(timestamp);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : shortDate(timestamp);
}

function previewText(chat: StudyConversation) {
  if (chat.last_body !== null) return chat.last_from_me ? `You: ${chat.last_body}` : chat.last_body;
  if (chat.kind === "pair") return chat.unread ? "New match. Say hi!" : "No messages yet. Say hi!";
  if (!chat.can_send) return "Waiting for a buddy to join";
  return "No messages yet. Say hi!";
}

function StudyBuddy({ userId }: { userId?: string }) {
  const [myCourses, setMyCourses] = useState<string[] | null>(null);
  const [coursesFailed, setCoursesFailed] = useState(false);
  const [chats, setChats] = useState<StudyConversation[]>([]);
  const [requests, setRequests] = useState<Awaited<ReturnType<typeof loadRequests>>>([]);
  const [invites, setInvites] = useState<Awaited<ReturnType<typeof loadGroupInvites>>>([]);
  const [matches, setMatches] = useState<Awaited<ReturnType<typeof loadPairMatches>>>([]);
  const [inboxLoaded, setInboxLoaded] = useState(false);
  const [stateRevision, setStateRevision] = useState(0);
  const [checkedLocation, setCheckedLocation] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [busyCourse, setBusyCourse] = useState<string | null>(null);
  const [askNotify, setAskNotify] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const mounted = useRef(false);
  const refreshVersion = useRef(0);
  const conversationVersion = useRef(0);
  const stateVersion = useRef(0);
  const isPhone = useIsPhone();
  const locationKey = useLocation().key;
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedConversation = searchParams.get("conversation");
  const linkedMatch = searchParams.get("chat");
  const linkedCourse = searchParams.get("course");
  const hasThreadLink = linkedConversation !== null || linkedMatch !== null;
  const selected = resolveStudyConversation(chats, linkedConversation, linkedMatch);
  const unavailable = hasThreadLink && !selected && checkedLocation === locationKey;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refresh = useCallback((stateChanged = false) => {
    if (!mounted.current) return Promise.resolve(null);
    const version = ++refreshVersion.current;
    if (stateChanged) {
      void Promise.allSettled([loadRequests(), loadGroupInvites(), loadPairMatches()]).then(([nextRequests, nextInvites, nextMatches]) => {
        if (!mounted.current || version < stateVersion.current) return;
        stateVersion.current = version;
        if (nextRequests.status === "fulfilled") setRequests(nextRequests.value);
        if (nextInvites.status === "fulfilled") setInvites(nextInvites.value);
        if (nextMatches.status === "fulfilled") setMatches(nextMatches.value);
        const failure = [nextRequests, nextInvites, nextMatches].find((result) => result.status === "rejected");
        if (failure?.status === "rejected") setError(errorText(failure.reason, "Couldn't load study buddies."));
      });
    }
    return loadConversations()
      .then((newChats) => {
        if (mounted.current && version >= conversationVersion.current) {
          conversationVersion.current = version;
          setChats(newChats);
          setInboxLoaded(true);
          setLoadError("");
        }
        return newChats;
      })
      .catch((e) => {
        if (mounted.current && version >= conversationVersion.current) setLoadError(errorText(e, "Couldn't load your inbox."));
        return null;
      })
      .finally(() => {
        if (mounted.current && stateChanged) setStateRevision((current) => current + 1);
      });
  }, []);

  const refreshState = useCallback(async () => { await refresh(true); }, [refresh]);

  const updateThreadLink = useCallback((conversationId: number | null, replace = false) => {
    if (!mounted.current) return;
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("chat");
      if (conversationId === null) next.delete("conversation");
      else next.set("conversation", String(conversationId));
      return next;
    }, { replace });
  }, [setSearchParams]);

  const closeThread = useCallback((message: string) => {
    setNotice(message);
    updateThreadLink(null, true);
    void refreshState();
  }, [refreshState, updateThreadLink]);

  function openThread(conversationId: number) {
    if (!mounted.current) return;
    setNotice("");
    updateThreadLink(conversationId);
  }

  useEffect(() => {
    if (!userId) return;
    let active = true;
    loadDeadlines()
      .then((deadlines) => {
        if (!active) return;
        const today = todayISO();
        const upcoming = deadlines.flatMap((d) => (d.date >= today && d.course !== null ? [normalizeCourse(d.course)] : []));
        setMyCourses([...new Set(upcoming)].filter(Boolean));
      })
      .catch((e) => {
        if (!active) return;
        setMyCourses([]);
        setCoursesFailed(true);
        setError(errorText(e, "Couldn't load your courses."));
      });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    void refresh(true);
    const unsubscribe = subscribeStudyInbox("study-buddy-page", userId, (reason) => {
      void refresh(reason !== "message");
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshState();
    };
    window.addEventListener("online", refreshState);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unsubscribe();
      window.removeEventListener("online", refreshState);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId, refresh, refreshState]);

  useEffect(() => {
    if (!userId || !hasThreadLink) return;
    let active = true;
    void refresh().then((newChats) => {
      if (!active || !newChats) return;
      const thread = resolveStudyConversation(newChats, linkedConversation, linkedMatch);
      if (thread && linkedConversation === null) updateThreadLink(thread.conversation_id, true);
      setCheckedLocation(locationKey);
    });
    return () => { active = false; };
  }, [userId, hasThreadLink, linkedConversation, linkedMatch, locationKey, refresh, updateThreadLink]);

  useEffect(() => {
    const expiry = Math.min(...invites.map((invite) => Date.parse(invite.expires_at)));
    if (!Number.isFinite(expiry)) return;
    const timer = window.setTimeout(refreshState, Math.max(1000, expiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [invites, refreshState]);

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

  const pairCourses = [...new Set(chats.filter((chat) => chat.kind === "pair").map((chat) => chat.course))].sort();
  const courses = [...new Set([...(myCourses ?? []), ...requests.map((request) => request.course), ...pairCourses])].sort();

  async function find(course: string) {
    setBusyCourse(course);
    setError("");
    setNotice("");
    try {
      const match = await findBuddy(course);
      const newChats = await refresh(true);
      const chat = match && newChats?.find((candidate) => candidate.kind === "pair" && candidate.match_id === match.id);
      if (chat) openThread(chat.conversation_id);
      else if (match && mounted.current) setSearchParams({ chat: String(match.id) });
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
      await refreshState();
    } catch (e) {
      setError(errorText(e, "Couldn't stop searching."));
    } finally {
      setBusyCourse(null);
    }
  }

  const thread = selected && userId && (
    <StudyChatThread
      key={selected.conversation_id}
      chat={selected}
      me={userId}
      matches={matches}
      stateRevision={stateRevision}
      onChanged={refreshState}
      onLeave={closeThread}
      onNotice={setNotice}
      onBack={isPhone ? () => updateThreadLink(null) : undefined}
    />
  );

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Study buddy</h1>
          <p className="page-sub">
            Find a classmate in one of your courses or make a group with your buddies. Only your first name is shared.
          </p>
        </div>
      </div>

      {(loadError || error) && <p role="alert" className="notice notice-error mb-4">{loadError || error}</p>}
      {(notice || unavailable) && (
        <p role="status" className="notice notice-info mb-4">{notice || "This chat is no longer available."}</p>
      )}
      {askNotify && (
        <NotificationPrompt
          title="Want to know when you're matched?"
          text="Cohort can tell you as soon as a classmate pairs with you, and when someone sends you a message."
          onClose={() => setAskNotify(false)}
        />
      )}

      <div className="grid items-start gap-4 min-[721px]:grid-cols-[minmax(250px,340px)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          <section aria-labelledby="buddy-inbox" className="panel min-w-0 p-4">
            <div className="section-head mb-2">
              <h2 id="buddy-inbox" className="section-title">Inbox</h2>
              <button type="button" className="btn btn-sm" onClick={() => setCreating(true)} disabled={!inboxLoaded}>
                <IconPlus size={14} />
                Create group
              </button>
            </div>

            <StudyGroupInvites invites={invites} onChanged={refreshState} onAccepted={openThread} />

            {!inboxLoaded && <p className="muted text-sm">Loading chats.</p>}
            {inboxLoaded && !chats.length && <p className="muted text-sm">Your chats will appear here.</p>}
            <ul className="buddy-chats">
              {chats.map((chat) => {
                const open = selected?.conversation_id === chat.conversation_id;
                const time = chat.last_at ?? chat.created_at;
                return (
                  <li key={chat.conversation_id}>
                    <button
                      type="button"
                      onClick={() => openThread(chat.conversation_id)}
                      aria-current={open || undefined}
                      className={`chat-row${chat.unread ? " is-unread" : ""}`}
                    >
                      {chat.kind === "group" ? (
                        <span className="chat-row-icon"><IconUsers size={16} /></span>
                      ) : (
                        <Avatar name={chat.label} size="lg" />
                      )}
                      <span className="row-text">
                        <span className="chat-row-top">
                          <span className="row-title">{chat.label}</span>
                          <time dateTime={time} className="row-meta">{listTime(time)}</time>
                        </span>
                        <span className="row-meta">{chat.course}{chat.kind === "group" && ` · ${chat.member_count} ${chat.member_count === 1 ? "member" : "members"}`}</span>
                        <span className="chat-row-preview">{previewText(chat)}</span>
                      </span>
                      {chat.unread && (
                        <span className="unread-dot"><span className="sr-only">Unread</span></span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="buddy-courses" className="panel p-4">
            <div className="section-head mb-1">
              <h2 id="buddy-courses" className="section-title">Your courses</h2>
              <span className="muted text-xs">Up to {MAX_BUDDIES_PER_COURSE} per course, {MAX_NEW_PER_DAY} new a day</span>
            </div>

            {!coursesLoaded && <p className="muted">Loading.</p>}
            {coursesLoaded && !courses.length && (
              <p className="muted">
                No upcoming deadlines yet. <Link to="/upload" className="link">Upload a syllabus</Link> and your courses show up here.
              </p>
            )}

            {courses.map((course) => {
              const buddyCount = chats.filter((chat) => chat.kind === "pair" && chat.course === course).length;
              const waiting = requests.find((request) => request.course === course);
              const full = buddyCount >= MAX_BUDDIES_PER_COURSE;
              const finished = coursesLoaded && !coursesFailed && !myCourses.includes(course);
              const busy = busyCourse !== null;
              const headingId = courseHeadingId(course);
              return (
                <section key={course} aria-labelledby={headingId} className={`buddy-course${course === linkedCourse ? " is-linked" : ""}`}>
                  <div className="buddy-course-head">
                    <h3 id={headingId} className="buddy-course-name">{course}</h3>
                    {finished && !waiting ? (
                      <p className="row-meta">No upcoming deadlines, so no new buddies here. Your chats stay open.</p>
                    ) : full && (
                      <p className="row-meta">{MAX_BUDDIES_PER_COURSE} buddies is the most. Unmatch one to find someone new.</p>
                    )}
                  </div>
                  {waiting ? (
                    <div className="chat-row">
                      <span className="chat-row-icon"><IconSearch size={16} /></span>
                      <span className="row-text">
                        <span className="row-title">Looking for a classmate</span>
                        <span className="row-meta">
                          Since {shortDate(waiting.created_at)}. You'll be paired as soon as one joins. We stop after {REQUEST_DAYS} days.
                        </span>
                      </span>
                      <button type="button" disabled={busy} onClick={() => stopSearching(course)} className="btn btn-quiet btn-sm">
                        <IconX size={14} />
                        Stop
                      </button>
                    </div>
                  ) : !full && !finished && (
                    <button type="button" disabled={busy || !inboxLoaded} onClick={() => find(course)} className="chat-row chat-row-find">
                      <span className="chat-row-icon">
                        {busyCourse === course ? <span className="spinner" /> : <IconPlus size={16} />}
                      </span>
                      <span className="row-text">
                        <span className="row-title">
                          {busyCourse === course ? "Searching." : buddyCount ? "Find another buddy" : "Find a buddy"}
                        </span>
                        {!buddyCount && busyCourse !== course && (
                          <span className="row-meta">Get paired with a classmate who's also looking</span>
                        )}
                      </span>
                    </button>
                  )}
                </section>
              );
            })}
          </section>
        </div>

        {!isPhone && (
          <section aria-label="Chat" className="panel flex h-[min(640px,75vh)] min-h-[28rem] min-w-0 flex-col">
            {thread || (
              <div className="m-auto flex max-w-sm flex-col items-center p-6 text-center">
                <span className="icon-tile"><IconUsers /></span>
                <h2 className="section-title">{chats.length ? "Pick a chat" : "No chats yet"}</h2>
                <p className="muted mt-1">
                  {chats.length
                    ? "Choose a conversation from your inbox."
                    : "Choose Find a buddy under one of your courses to get started."}
                </p>
              </div>
            )}
          </section>
        )}
      </div>

      {isPhone && thread && <section aria-label="Chat" className="chat-screen">{thread}</section>}

      {creating && (
        <StudyGroupCreate
          courses={pairCourses}
          initialCourse={linkedCourse && pairCourses.includes(linkedCourse) ? linkedCourse : undefined}
          onClose={() => setCreating(false)}
          onCreated={(conversationId) => {
            setCreating(false);
            openThread(conversationId);
          }}
        />
      )}
    </main>
  );
}

export default StudyBuddy;
