// Study buddy page: issue #67, with course study groups (#150) under their courses (#152).
// Pick one of your courses, get paired with a classmate who's also looking, then chat. With 2 or more buddies in a
// course you can start a study group there; invitations show under the course until they're answered.
// The list is an inbox grouped by course: each chat (a buddy or a group) shows its last message, time and an unread
// dot (my_study_conversations), and each course ends with its Find a buddy row.
// Up to 5 buddies per course at once and 3 new ones a day (20261129120000_multiple_study_buddies.sql).
// The rules (who can match, what a match sees, block and report) live in supabase/migrations; calls to Supabase are
// in lib/studyBuddy.ts, and one open chat is components/StudyChatThread.tsx.
// Laid out like the calendar list: plain rows on the white page, course names as small headings, and the open
// chat beside the list with one hairline between them. Phones open a chat full screen.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { IconAlert, IconPlus, IconSearch, IconUsers, IconX } from "../components/Icons";
import NotificationPrompt from "../components/NotificationPrompt";
import type { ForwardTarget } from "../components/ForwardSheet";
import StudyChatThread from "../components/StudyChatThread";
import { StudyGroupCreate } from "../components/StudyGroupCreate";
import { StudyGroupInvitePane } from "../components/StudyGroupInvites";
import {
  Avatar,
  Button,
  EmptyState,
  IconButton,
  Notice,
  PageHeader,
  Skeleton,
  SkeletonBar,
  SkeletonCircle,
  SkeletonLines,
  SkeletonRow,
  Spinner,
} from "../components/ui";
import { loadBuddyAvatars, type AvatarLook } from "../lib/avatar";
import { oneLine } from "../lib/chatMessages";
import { normalizeCourse } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import { failure, fixFor } from "../lib/errors";
import { wasAsked } from "../lib/notifications";
import { todayISO } from "../lib/planner";
import {
  MAX_BUDDIES_PER_COURSE,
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
  type StudyMatch,
} from "../lib/studyBuddy";
import { supabaseConfigured } from "../lib/supabase";
import { useIsPhone } from "../lib/useIsPhone";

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

// Chats shown in a course before "Show more". Unread ones and the open one always show, so nothing new is hidden.
const CHATS_SHOWN = 3;
// The id of a course's heading in the list, also what a ?course= link scrolls to
const courseHeadingId = (course: string) => `buddy-course-${course.replace(/\s+/g, "-")}`;

// The other person in a buddy chat, from my side of the match. Seeds their avatar color (lib/avatarColor.ts), so
// the same buddy has the same color in every course and on every device.
function partnerOf(chat: StudyConversation, matches: StudyMatch[], me: string | undefined): string | undefined {
  if (chat.kind !== "pair" || !me) return undefined;
  const match = matches.find((m) => m.id === chat.match_id);
  return match && (match.user_a === me ? match.user_b : match.user_a);
}

// "Nov 19"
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

// A chat row's second line: the last message, or a nudge if nobody has written yet.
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

// What the chat side shows instead of a chat: starting a group in a course, or one invitation
type Pane = { kind: "create"; course: string } | { kind: "invite"; invite: StudyGroupInvite };

function StudyBuddy({ userId }: { userId?: string }) {
  // Courses with an upcoming deadline on my calendar. null while loading.
  const [myCourses, setMyCourses] = useState<string[] | null>(null);
  // Loading the calendar failed, so we can't tell which courses are finished
  const [coursesFailed, setCoursesFailed] = useState(false);
  const [courseLoads, setCourseLoads] = useState(0);
  // My chats (buddies and groups), most recent activity first
  const [chats, setChats] = useState<StudyConversation[]>([]);
  const [requests, setRequests] = useState<Awaited<ReturnType<typeof loadRequests>>>([]);
  const [invites, setInvites] = useState<StudyGroupInvite[]>([]);
  const [matches, setMatches] = useState<StudyMatch[]>([]);
  // Each pair chat's buddy picture (lib/avatar.ts), by match id. Missing means their letter.
  const [avatars, setAvatars] = useState<Record<number, AvatarLook>>({});
  const [inboxLoaded, setInboxLoaded] = useState(false);
  // Goes up when who I'm matched or grouped with may have changed, so an open chat checks it can still be read
  const [stateRevision, setStateRevision] = useState(0);
  const [checkedLocation, setCheckedLocation] = useState<string>();
  const [openedPane, setPane] = useState<Pane | null>(null);
  const [busyCourse, setBusyCourse] = useState<string | null>(null);
  // Courses showing all their chats, past CHATS_SHOWN
  const [expanded, setExpanded] = useState<string[]>([]);
  // The one-time "turn on notifications?" card, shown after the first buddy search (lib/notifications.ts)
  const [askNotify, setAskNotify] = useState(false);
  const [notice, setNotice] = useState("");
  // Something I did that didn't work (a search, Stop)
  const [error, setError] = useState("");
  // The page's own data (the inbox) didn't load; offered again with Try again
  const [loadError, setLoadError] = useState("");
  const mounted = useRef(false);
  const refreshVersion = useRef(0);
  const conversationVersion = useRef(0);
  const stateVersion = useRef(0);
  // Pair chats closed from their own thread (unmatch, block, report, or "has ended" already shown there)
  const closedPairs = useRef(new Set<number>());
  // Phones: the course list fills the page, and an open chat covers the whole screen like a messaging app
  const isPhone = useIsPhone();
  const locationKey = useLocation().key;
  // A notification opens /study-buddy?conversation=<id> (or ?chat=<match id> from before groups)
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedConversation = searchParams.get("conversation");
  const linkedMatch = searchParams.get("chat");
  // "Find a study buddy in CMPUT 174" on the calendar opens /study-buddy?course=CMPUT 174 (buddyLink)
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
    return () => {
      mounted.current = false;
    };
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

  // Reload my chats, and with stateChanged also my requests, invitations and matches. Answers that come back out of
  // order never overwrite a newer one.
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
        if (mounted.current && version >= conversationVersion.current) {
          setLoadError(loadErrorText(e, "Couldn't load your study buddies."));
        }
        return null;
      });
    if (stateChanged) {
      // Waits for the chats too, so an invitation accepted on another device turns into its group before it
      // leaves the invite list. Otherwise its open card would flash "no longer available" first.
      void Promise.allSettled([loadRequests(), loadGroupInvites(), loadPairMatches(), conversations]).then(
        ([nextRequests, nextInvites, nextMatches]) => {
          if (!mounted.current || version < stateVersion.current) return;
          stateVersion.current = version;
          if (nextRequests.status === "fulfilled") setRequests(nextRequests.value);
          if (nextInvites.status === "fulfilled") setInvites(nextInvites.value);
          if (nextMatches.status === "fulfilled") setMatches(nextMatches.value);
          const failed = [nextRequests, nextInvites, nextMatches].find((result) => result.status === "rejected");
          if (failed?.status === "rejected") setError(loadErrorText(failed.reason, "Couldn't load your study buddies."));
        }
      );
    }
    return conversations.finally(() => {
      if (mounted.current && stateChanged) setStateRevision((current) => current + 1);
    });
  }, [userId, announceEnded]);

  const refreshState = useCallback(async () => {
    await refresh(true);
  }, [refresh]);

  const updateThreadLink = useCallback(
    (conversationId: number | null, replace = false) => {
      if (!mounted.current) return;
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete("chat");
          if (conversationId === null) next.delete("conversation");
          else next.set("conversation", String(conversationId));
          return next;
        },
        { replace }
      );
    },
    [setSearchParams]
  );

  // After unmatching, blocking, reporting or leaving from the chat
  const closeThread = useCallback(
    (message: string) => {
      setNotice(message);
      updateThreadLink(null, true);
      void refreshState();
    },
    [refreshState, updateThreadLink]
  );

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

  // Which courses I can look for a buddy in
  useEffect(() => {
    if (!userId) return;
    let active = true;
    loadDeadlines()
      .then((deadlines) => {
        if (!active) return;
        const today = todayISO();
        // Personal items have no course, so they never count as being in one
        const upcoming = deadlines.flatMap((d) => (d.date >= today && d.course !== null ? [normalizeCourse(d.course)] : []));
        setMyCourses([...new Set(upcoming)].filter(Boolean));
        setCoursesFailed(false);
      })
      .catch((e) => {
        if (!active) return;
        setMyCourses([]);
        setCoursesFailed(true);
        setLoadError(loadErrorText(e, "Couldn't load your courses."));
      });
    return () => {
      active = false;
    };
  }, [userId, courseLoads]);

  // Try again after a load failed: everything the page loads, from the start
  function reload() {
    setLoadError("");
    setMyCourses(null);
    setCoursesFailed(false);
    setCourseLoads((n) => n + 1);
    void refreshState();
  }

  // Load my chats, then keep them live: someone matching with me, a chat ending or being read, group invitations
  // and new messages (for the previews). Supabase only sends my own rows. A new match shows up as an unread
  // "New match. Say hi!" row, so there's no separate notice for it.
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

  // Open the chat a link pointed to. Loads the chats fresh, since a brand new match may not be in the list yet.
  useEffect(() => {
    if (!userId || !hasThreadLink) return;
    let active = true;
    void refresh().then((newChats) => {
      if (!active || !newChats) return;
      const thread = resolveStudyConversation(newChats, linkedConversation, linkedMatch);
      if (thread && linkedConversation === null) updateThreadLink(thread.conversation_id, true);
      setCheckedLocation(locationKey);
    });
    return () => {
      active = false;
    };
  }, [userId, hasThreadLink, linkedConversation, linkedMatch, locationKey, refresh, updateThreadLink]);

  // An invitation leaves the list when it expires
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

  // Every course with something in it, so a chat or invitation in a course that's over still has a place.
  // Like a messaging app, courses with something new come first, then the most recently active.
  const hasNew = (course: string) =>
    invites.some((invite) => invite.course === course) || chats.some((chat) => chat.course === course && chat.unread);
  const lastActive = (course: string) =>
    Math.max(0, ...chats.filter((chat) => chat.course === course).map((chat) => Date.parse(chat.last_at ?? chat.created_at)));
  const courses = [
    ...new Set([
      ...(myCourses ?? []),
      ...requests.map((request) => request.course),
      ...chats.map((chat) => chat.course),
      ...invites.map((invite) => invite.course),
    ]),
  ].sort((a, b) => Number(hasNew(b)) - Number(hasNew(a)) || lastActive(b) - lastActive(a) || a.localeCompare(b));
  const loading = !coursesLoaded || (!inboxLoaded && !loadError);
  const noCourses = !loading && !coursesFailed && !loadError && courses.length === 0;

  async function find(course: string) {
    setBusyCourse(course);
    setError("");
    setNotice("");
    try {
      const match = await findBuddy(course);
      // Refresh first, so the new match is in the list before its chat opens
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

  const side =
    pane?.kind === "create" ? (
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
      seed: partnerOf(chat, matches, userId),
    }));

  const thread = selected && userId && (
    // A fresh thread for each chat, so messages and drafts don't carry over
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

  const pairChats = chats.filter((chat) => chat.kind === "pair");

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
      {(notice || unavailable) && (
        <Notice tone="info" role="status" className="mb-4">
          {notice || "This chat is no longer available."}
        </Notice>
      )}
      {askNotify && (
        <NotificationPrompt
          place="study-buddy"
          title="Want to know when you're matched?"
          text="Cohort can tell you as soon as a classmate pairs with you, and when someone sends you a message."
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
          {loading && (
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

          {/* After my courses and chats are in, so the list appears once, in order, instead of under the loading rows */}
          {!loading &&
            courses.map((course) => {
              const courseChats = chats.filter((chat) => chat.course === course);
              const open = expanded.includes(course);
              const shownChats = open
                ? courseChats
                : courseChats.filter(
                    (chat, i) => i < CHATS_SHOWN || chat.unread || chat.conversation_id === selected?.conversation_id
                  );
              const hiddenCount = courseChats.length - shownChats.length;
              const courseInvites = invites.filter((invite) => invite.course === course);
              const buddyCount = courseChats.filter((chat) => chat.kind === "pair").length;
              const waiting = requests.find((request) => request.course === course);
              const full = buddyCount >= MAX_BUDDIES_PER_COURSE;
              // Finding a buddy needs an upcoming deadline in the course (find_study_buddy refuses otherwise).
              // A finished course stays listed while you have chats in it, and those keep working.
              const finished = coursesLoaded && !coursesFailed && !myCourses.includes(course);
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
                  <div className="buddy-course-title">
                    <h2 id={headingId} className="buddy-course-name">
                      {course}
                    </h2>
                    {/* A group needs at least 2 buddies from the course to invite */}
                    {buddyCount >= 2 && (
                      <Button
                        variant="quiet"
                        size="sm"
                        icon={<IconUsers size={14} />}
                        className="buddy-start-group"
                        aria-current={(pane?.kind === "create" && pane.course === course) || undefined}
                        onClick={() => openPane({ kind: "create", course })}
                      >
                        Start a study group
                      </Button>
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
                          <span className="chat-row-icon is-group">
                            <IconUsers size={16} />
                          </span>
                          <span className="row-text">
                            <span className="row-title">{invite.label}</span>
                            <span className="chat-row-preview">Group invitation from {invite.inviter_name}</span>
                          </span>
                          <span className="unread-dot">
                            <span className="sr-only">New</span>
                          </span>
                        </button>
                      </li>
                    ))}
                    {shownChats.map((chat) => {
                      const time = chat.last_at ?? chat.created_at;
                      const current = !pane && selected?.conversation_id === chat.conversation_id;
                      // The open chat is being read, even if the server hasn't caught up yet
                      const unread = chat.unread && !current;
                      return (
                        <li key={chat.conversation_id}>
                          <button
                            type="button"
                            onClick={() => openThread(chat.conversation_id)}
                            aria-current={current || undefined}
                            className={`chat-row${unread ? " is-unread" : ""}`}
                          >
                            {chat.kind === "group" ? (
                              <span className="chat-row-icon is-group">
                                <IconUsers size={16} />
                              </span>
                            ) : (
                              <Avatar name={chat.label} seed={partnerOf(chat, matches, userId)} look={avatars[chat.match_id]} size="lg" />
                            )}
                            <span className="row-text">
                              <span className="chat-row-top">
                                <span className="row-title">{chat.label}</span>
                                <time dateTime={time} className="chat-row-time">
                                  {listTime(time)}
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
                    {(hiddenCount > 0 || (open && courseChats.length > CHATS_SHOWN)) && (
                      <li>
                        <button
                          type="button"
                          aria-expanded={open}
                          onClick={() =>
                            setExpanded((current) => (open ? current.filter((c) => c !== course) : [...current, course]))
                          }
                          className="chat-row chat-row-more"
                        >
                          {open ? "Show fewer" : `Show ${hiddenCount} more`}
                        </button>
                      </li>
                    )}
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
                          <button
                            type="button"
                            disabled={busy || !inboxLoaded}
                            onClick={() => find(course)}
                            className="chat-row chat-row-find"
                          >
                            <span className="chat-row-icon">
                              {busyCourse === course ? <Spinner /> : <IconPlus size={16} />}
                            </span>
                            <span className="row-title">
                              {busyCourse === course ? "Searching…" : buddyCount ? "Find another buddy" : "Find a buddy"}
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
            {side ||
              thread || (
                <div className="chat-blank">
                  {pairChats.length > 0 ? (
                    <>
                      <span className="chat-blank-faces">
                        {pairChats.slice(0, 3).map((chat) => (
                          <Avatar
                            key={chat.conversation_id}
                            name={chat.label}
                            seed={partnerOf(chat, matches, userId)}
                            look={chat.kind === "pair" ? avatars[chat.match_id] : undefined}
                            size="xl"
                          />
                        ))}
                      </span>
                      <p>Pick a chat to open it</p>
                    </>
                  ) : chats.length > 0 ? (
                    <p>Pick a chat to open it</p>
                  ) : (
                    // Nothing to open yet; the Find a buddy rows beside it are how one starts. (Not while loading, or
                    // when the chats didn't load: then it isn't known.)
                    !loading &&
                    !loadError && <EmptyState tone="quiet" icon={<IconUsers size={24} />} titleAs="p" title="No chats yet" />
                  )}
                </div>
              )}
          </section>
        )}
      </div>

      {isPhone && (side || thread) && (
        <section aria-label="Chat" className="chat-screen">
          {side || thread}
        </section>
      )}
    </main>
  );
}

export default StudyBuddy;
