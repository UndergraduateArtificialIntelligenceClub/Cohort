import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import Avatar from "../components/Avatar";
import { IconPlus, IconSearch, IconUsers, IconX } from "../components/Icons";
import NotificationPrompt from "../components/NotificationPrompt";
import type { ForwardTarget } from "../components/ForwardSheet";
import StudyChatThread from "../components/StudyChatThread";
import { StudyGroupCreate } from "../components/StudyGroupCreate";
import { StudyGroupInvitePane } from "../components/StudyGroupInvites";
import { loadBuddyAvatars, type AvatarLook } from "../lib/avatar";
import { oneLine } from "../lib/chatMessages";
import { normalizeCourse } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import { todayISO } from "../lib/planner";
import { wasAsked } from "../lib/notifications";
import {
  MAX_BUDDIES_PER_COURSE,
  MAX_NEW_PER_DAY,
  REQUEST_DAYS,
  cancelRequest,
  endedNotice,
  findBuddy,
  loadConversations,
  loadEndedMatches,
  loadGroupInvites,
  loadPairMatches,
  loadRequests,
  resolveStudyConversation,
  subscribeStudyInbox,
  takeVanishedPairs,
  type StudyConversation,
  type StudyGroupInvite,
} from "../lib/studyBuddy";
import { supabaseConfigured } from "../lib/supabase";
import { useIsPhone } from "../lib/useIsPhone";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

// Chats shown in a course before "Show more". Unread ones and the open one always show, so nothing new is hidden.
const CHATS_SHOWN = 3;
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

// last_body names a GIF or a file ("GIF", "📎 notes.pdf"; study_message_preview in
// 20261208144500_chat_previews.sql). It's only null for one before that migration has run. Code fences are
// dropped so the line shows the code.
function previewText(chat: StudyConversation) {
  if (chat.last_at !== null) {
    const text = chat.last_body === null ? "Sent a GIF or file" : oneLine(chat.last_body);
    return chat.last_from_me ? `You: ${text}` : text;
  }
  if (chat.kind === "pair") return chat.unread ? "New match. Say hi!" : "No messages yet. Say hi!";
  if (!chat.can_send) return "Waiting for a buddy to join";
  return "No messages yet. Say hi!";
}

// What the right side shows instead of a chat: starting a group in a course, or one invitation
type Pane = { kind: "create"; course: string } | { kind: "invite"; invite: StudyGroupInvite };

function StudyBuddy({ userId }: { userId?: string }) {
  const [myCourses, setMyCourses] = useState<string[] | null>(null);
  const [coursesFailed, setCoursesFailed] = useState(false);
  const [chats, setChats] = useState<StudyConversation[]>([]);
  const [requests, setRequests] = useState<Awaited<ReturnType<typeof loadRequests>>>([]);
  const [invites, setInvites] = useState<Awaited<ReturnType<typeof loadGroupInvites>>>([]);
  const [matches, setMatches] = useState<Awaited<ReturnType<typeof loadPairMatches>>>([]);
  // Each pair chat's buddy picture (lib/avatar.ts), by match id. Missing means their grey letter.
  const [avatars, setAvatars] = useState<Record<number, AvatarLook>>({});
  const [inboxLoaded, setInboxLoaded] = useState(false);
  const [stateRevision, setStateRevision] = useState(0);
  const [checkedLocation, setCheckedLocation] = useState<string>();
  const [openedPane, setPane] = useState<Pane | null>(null);
  const [busyCourse, setBusyCourse] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [askNotify, setAskNotify] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const mounted = useRef(false);
  const refreshVersion = useRef(0);
  const conversationVersion = useRef(0);
  const stateVersion = useRef(0);
  // Pair chats closed from their own thread (unmatch, block, report, or "has ended" already shown there)
  const closedPairs = useRef(new Set<number>());
  const isPhone = useIsPhone();
  const locationKey = useLocation().key;
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedConversation = searchParams.get("conversation");
  const linkedMatch = searchParams.get("chat");
  const linkedCourse = searchParams.get("course");
  const hasThreadLink = linkedConversation !== null || linkedMatch !== null;
  const selected = resolveStudyConversation(chats, linkedConversation, linkedMatch);
  const unavailable = hasThreadLink && !selected && checkedLocation === locationKey;
  // The open invitation was accepted somewhere else (another device or tab): I'm in its group now, so the
  // group opens (the effect below) instead of the invitation saying "no longer available"
  const openedInvite = !hasThreadLink && openedPane?.kind === "invite" ? openedPane.invite : null;
  const joinedGroup = openedInvite && chats.some((chat) => chat.conversation_id === openedInvite.conversation_id)
    ? openedInvite.conversation_id
    : null;
  // A chat link (a push, or the back button) wins over a form or invitation left open
  const pane = hasThreadLink || joinedGroup !== null ? null : openedPane;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // A pair chat that left the inbox without the person closing it ended from the other side.
  // Added to any notice already showing, which is true too: blocking someone ends every chat with them.
  const announceEnded = useCallback((me: string, vanished: number[]) => {
    const ids = vanished.filter((id) => !closedPairs.current.has(id));
    if (!ids.length) return;
    loadEndedMatches(ids)
      .then((ended) => {
        if (!mounted.current || !ended.length) return;
        const text = endedNotice(ended, me);
        setNotice((current) => (current && !current.includes(text) ? `${current} ${text}` : text));
      })
      .catch(console.error);
  }, []);

  const refresh = useCallback((stateChanged = false) => {
    if (!mounted.current) return Promise.resolve(null);
    const version = ++refreshVersion.current;
    const conversations = loadConversations()
      .then((newChats) => {
        if (mounted.current && version >= conversationVersion.current) {
          conversationVersion.current = version;
          setChats(newChats);
          setInboxLoaded(true);
          setLoadError("");
          if (userId) announceEnded(userId, takeVanishedPairs(userId, newChats));
        }
        return newChats;
      })
      .catch((e) => {
        if (mounted.current && version >= conversationVersion.current) setLoadError(errorText(e, "Couldn't load your inbox."));
        return null;
      });
    if (stateChanged) {
      // Waits for the chats too, so an invitation accepted on another device turns into its group before it
      // leaves the invite list. Otherwise its open card would flash "no longer available" first.
      void Promise.allSettled([loadRequests(), loadGroupInvites(), loadPairMatches(), conversations]).then(([nextRequests, nextInvites, nextMatches]) => {
        if (!mounted.current || version < stateVersion.current) return;
        stateVersion.current = version;
        if (nextRequests.status === "fulfilled") setRequests(nextRequests.value);
        if (nextInvites.status === "fulfilled") setInvites(nextInvites.value);
        if (nextMatches.status === "fulfilled") setMatches(nextMatches.value);
        const failure = [nextRequests, nextInvites, nextMatches].find((result) => result.status === "rejected");
        if (failure?.status === "rejected") setError(errorText(failure.reason, "Couldn't load study buddies."));
      });
    }
    return conversations.finally(() => {
      if (mounted.current && stateChanged) setStateRevision((current) => current + 1);
    });
  }, [userId, announceEnded]);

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

  const openThread = useCallback((conversationId: number) => {
    if (!mounted.current) return;
    setNotice("");
    setPane(null);
    updateThreadLink(conversationId);
  }, [updateThreadLink]);

  function openPane(next: Pane) {
    setNotice("");
    setPane(next);
    updateThreadLink(null);
  }

  useEffect(() => {
    if (joinedGroup !== null) openThread(joinedGroup);
  }, [joinedGroup, openThread]);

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

  // Buddies' pictures, loaded again only when the set of pair chats changes, not on every new message (a photo
  // is about 15 KB)
  const pairIds = chats.flatMap((chat) => (chat.kind === "pair" ? [chat.match_id] : [])).join(",");
  useEffect(() => {
    if (!supabaseConfigured || !pairIds) return;
    let active = true;
    loadBuddyAvatars().then((newAvatars) => active && setAvatars(newAvatars));
    return () => {
      active = false;
    };
  }, [pairIds]);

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

  // Every course with something in it, so a chat or invitation in a course that's over still has a place.
  // Like a messaging app, courses with something new come first, then the most recently active.
  const hasNew = (course: string) =>
    invites.some((invite) => invite.course === course) || chats.some((chat) => chat.course === course && chat.unread);
  const lastActive = (course: string) =>
    Math.max(0, ...chats.filter((chat) => chat.course === course).map((chat) => Date.parse(chat.last_at ?? chat.created_at)));
  const courses = [...new Set([
    ...(myCourses ?? []),
    ...requests.map((request) => request.course),
    ...chats.map((chat) => chat.course),
    ...invites.map((invite) => invite.course),
  ])].sort((a, b) => Number(hasNew(b)) - Number(hasNew(a)) || lastActive(b) - lastActive(a) || a.localeCompare(b));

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
      // NotificationPrompt marks it as asked once the card is on screen, so leaving mid-search or a browser
      // where the card can't show doesn't use it up
      if (!wasAsked("study-buddy")) setAskNotify(true);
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

  const side = pane?.kind === "create" ? (
    <StudyGroupCreate
      key={pane.course}
      course={pane.course}
      onClose={() => setPane(null)}
      onCreated={(conversationId) => {
        void refreshState();
        openThread(conversationId);
      }}
    />
  ) : pane?.kind === "invite" ? (
    <StudyGroupInvitePane
      key={pane.invite.invite_id}
      invite={pane.invite}
      open={invites.some((invite) => invite.invite_id === pane.invite.invite_id)}
      showBack={isPhone}
      onBack={() => setPane(null)}
      onChanged={refreshState}
      onAccepted={openThread}
    />
  ) : null;

  // Forward can go to any of my other chats that can take messages, pairs and groups
  const forwardTargets: ForwardTarget[] = chats
    .filter((chat) => chat.can_send && chat.conversation_id !== selected?.conversation_id)
    .map((chat) => ({
      id: String(chat.conversation_id),
      key: chat.conversation_id,
      name: chat.label,
      course: chat.course,
      group: chat.kind === "group",
    }));

  const thread = selected && userId && (
    <StudyChatThread
      key={selected.conversation_id}
      chat={selected}
      me={userId}
      matches={matches}
      avatars={avatars}
      stateRevision={stateRevision}
      onChanged={refreshState}
      onLeave={(message) => {
        if (selected.kind === "pair") closedPairs.current.add(selected.match_id);
        closeThread(message);
      }}
      onNotice={setNotice}
      forwardTargets={forwardTargets}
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
          place="study-buddy"
          title="Want to know when you're matched?"
          text="Cohort can tell you as soon as a classmate pairs with you, and when someone sends you a message."
          onClose={() => setAskNotify(false)}
        />
      )}

      <div className="grid items-start gap-4 min-[721px]:grid-cols-[minmax(250px,340px)_minmax(0,1fr)]">
        <section
          aria-labelledby="buddy-courses"
          className="panel min-w-0 p-4 min-[721px]:h-[min(640px,75vh)] min-[721px]:min-h-[28rem] min-[721px]:overflow-y-auto"
        >
          <div className="section-head mb-1">
            <h2 id="buddy-courses" className="section-title">Your courses</h2>
            <span className="muted text-xs">Up to {MAX_BUDDIES_PER_COURSE} per course, {MAX_NEW_PER_DAY} new a day</span>
          </div>

          {(!coursesLoaded || !inboxLoaded) && <p className="muted">Loading.</p>}
          {coursesLoaded && inboxLoaded && !courses.length && (
            <p className="muted">
              No upcoming deadlines yet. <Link to="/upload" className="link">Upload a syllabus</Link> and your courses show up here.
            </p>
          )}

          {courses.map((course) => {
            const courseChats = chats.filter((chat) => chat.course === course);
            const open = expanded.includes(course);
            const shownChats = open
              ? courseChats
              : courseChats.filter((chat, i) => i < CHATS_SHOWN || chat.unread || chat.conversation_id === selected?.conversation_id);
            const hiddenCount = courseChats.length - shownChats.length;
            const courseInvites = invites.filter((invite) => invite.course === course);
            const buddyCount = courseChats.filter((chat) => chat.kind === "pair").length;
            const waiting = requests.find((request) => request.course === course);
            const full = buddyCount >= MAX_BUDDIES_PER_COURSE;
            const finished = coursesLoaded && !coursesFailed && !myCourses.includes(course);
            const busy = busyCourse !== null;
            const headingId = courseHeadingId(course);
            return (
              <section key={course} aria-labelledby={headingId} className={`buddy-course${course === linkedCourse ? " is-linked" : ""}`}>
                <div className="buddy-course-head">
                  <div className="buddy-course-title">
                    <h3 id={headingId} className="buddy-course-name">{course}</h3>
                    {/* A group needs at least 2 buddies from the course to invite */}
                    {buddyCount >= 2 && (
                      <button
                        type="button"
                        onClick={() => openPane({ kind: "create", course })}
                        aria-current={(pane?.kind === "create" && pane.course === course) || undefined}
                        className="btn btn-sm btn-start-group"
                      >
                        <IconUsers size={14} />
                        Start a study group
                      </button>
                    )}
                  </div>
                  {finished && !waiting ? (
                    <p className="row-meta">No upcoming deadlines, so no new buddies here. Your chats stay open.</p>
                  ) : full && (
                    <p className="row-meta">{MAX_BUDDIES_PER_COURSE} buddies is the most. Unmatch one to find someone new.</p>
                  )}
                </div>

                <ul className="buddy-chats">
                  {courseInvites.map((invite) => (
                    <li key={`invite-${invite.invite_id}`}>
                      <button
                        type="button"
                        onClick={() => openPane({ kind: "invite", invite })}
                        aria-current={(pane?.kind === "invite" && pane.invite.invite_id === invite.invite_id) || undefined}
                        className="chat-row is-unread"
                      >
                        <span className="chat-row-icon is-group"><IconUsers size={16} /></span>
                        <span className="row-text">
                          <span className="row-title">{invite.label}</span>
                          <span className="chat-row-preview">Group invitation from {invite.inviter_name}</span>
                        </span>
                        <span className="unread-dot"><span className="sr-only">New</span></span>
                      </button>
                    </li>
                  ))}
                  {shownChats.map((chat) => {
                    const time = chat.last_at ?? chat.created_at;
                    return (
                      <li key={chat.conversation_id}>
                        <button
                          type="button"
                          onClick={() => openThread(chat.conversation_id)}
                          aria-current={(!pane && selected?.conversation_id === chat.conversation_id) || undefined}
                          className={`chat-row${chat.unread ? " is-unread" : ""}`}
                        >
                          {chat.kind === "group" ? (
                            <span className="chat-row-icon is-group"><IconUsers size={16} /></span>
                          ) : (
                            <Avatar name={chat.label} look={avatars[chat.match_id]} size="lg" />
                          )}
                          <span className="row-text">
                            <span className="chat-row-top">
                              <span className="row-title">{chat.label}</span>
                              <time dateTime={time} className="row-meta">{listTime(time)}</time>
                            </span>
                            <span className="chat-row-preview">{previewText(chat)}</span>
                          </span>
                          {chat.unread && (
                            <span className="unread-dot"><span className="sr-only">Unread</span></span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                  {(hiddenCount > 0 || (open && courseChats.length > CHATS_SHOWN)) && (
                    <li>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setExpanded((current) => open ? current.filter((c) => c !== course) : [...current, course])}
                        className="chat-row chat-row-more"
                      >
                        {open ? "Show fewer" : `Show ${hiddenCount} more`}
                      </button>
                    </li>
                  )}
                </ul>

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

        {!isPhone && (
          <section aria-label="Chat" className="panel flex h-[min(640px,75vh)] min-h-[28rem] min-w-0 flex-col">
            {side || thread || (
              <div className="m-auto flex max-w-sm flex-col items-center p-6 text-center">
                <span className="icon-tile"><IconUsers /></span>
                <h2 className="section-title">{chats.length ? "Pick a chat" : "No chats yet"}</h2>
                <p className="muted mt-1">
                  {chats.length
                    ? "Choose a chat under one of your courses."
                    : "Choose Find a buddy under one of your courses to get started."}
                </p>
              </div>
            )}
          </section>
        )}
      </div>

      {isPhone && (side || thread) && <section aria-label="Chat" className="chat-screen">{side || thread}</section>}
    </main>
  );
}

export default StudyBuddy;
