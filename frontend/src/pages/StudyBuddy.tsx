import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import Avatar from "../components/Avatar";
import ClassmatesFilter from "../components/ClassmatesFilter";
import FriendInvite from "../components/FriendInvite";
import NameEditor from "../components/NameEditor";
import { IconPlus, IconQr, IconSearch, IconUsers, IconX } from "../components/Icons";
import NotificationPrompt from "../components/NotificationPrompt";
import StudyChatThread from "../components/StudyChatThread";
import { StudyGroupCreate } from "../components/StudyGroupCreate";
import { StudyGroupInvitePane } from "../components/StudyGroupInvites";
import { useCachedState } from "../lib/cache";
import { loadBuddyAvatars, unnamed, useMe, type AvatarLook } from "../lib/avatar";
import { oneLine } from "../lib/messageText";
import { normalizeCourse } from "../lib/courses";
import { assignColors, loadCourseColors, PALETTE, type ColorChoices } from "../lib/courseColors";
import { loadDeadlines } from "../lib/deadlines";
import { isFriendChat, loadFriendRequests, type FriendRequests } from "../lib/friends";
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
  loadPins,
  loadRequests,
  resolveStudyConversation,
  setPinned,
  subscribeStudyInbox,
  takeVanishedPairs,
  type StudyConversation,
  type StudyGroupInvite,
} from "../lib/studyBuddy";
import { supabaseConfigured } from "../lib/supabase";
import { useIsPhone } from "../lib/useIsPhone";
import { SkeletonChats } from "../components/Skeleton";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

// Chats shown in a course before "Show more". Unread ones and the open one always show, so nothing new is hidden.
const CHATS_SHOWN = 3;
// Same for Friends, which holds every finished course's chats too
const FRIENDS_SHOWN = 5;
// Friends' entry in `expanded`, which otherwise holds course codes. Has a space and lower case, so it can't be one.
const FRIENDS_KEY = "friends list";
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
  if (chat.kind === "pair") {
    if (chat.unread) return isFriendChat(chat) ? "New friend. Say hi!" : "New match. Say hi!";
    return "No messages yet. Say hi!";
  }
  if (!chat.can_send) return "Waiting for a buddy to join";
  return "No messages yet. Say hi!";
}

// What the right side shows instead of a chat: starting a group in a course, or one invitation
type Pane = { kind: "create"; course: string } | { kind: "invite"; invite: StudyGroupInvite };

function StudyBuddy({ userId }: { userId?: string }) {
  // What the inbox needs is cached between visits (lib/cache.ts): coming back to this tab shows the list at once
  // and loads it again behind it. The page is keyed on the account, and the cache is cleared when it changes.
  const [myCourses, setMyCourses] = useCachedState<string[] | null>("classmates:courses", null);
  // Each course's calendar color, for the dots in the Show button (components/ClassmatesFilter.tsx)
  const [courseColors, setCourseColors] = useCachedState<ColorChoices>("classmates:course-colors", {});
  const [coursesFailed, setCoursesFailed] = useState(false);
  const [chats, setChats, chatsCached] = useCachedState<StudyConversation[]>("classmates:chats", []);
  const [requests, setRequests] = useCachedState<Awaited<ReturnType<typeof loadRequests>>>("classmates:requests", []);
  const [invites, setInvites] = useCachedState<Awaited<ReturnType<typeof loadGroupInvites>>>("classmates:invites", []);
  const [matches, setMatches] = useCachedState<Awaited<ReturnType<typeof loadPairMatches>>>("classmates:matches", []);
  // Chats I pinned to the top (by conversation id), and "Add as friend" requests in my course chats (by match id)
  const [pins, setPins] = useCachedState<Set<number>>("classmates:pins", new Set());
  const [friendRequests, setFriendRequests] = useCachedState<FriendRequests>("classmates:friend-requests", {});
  // Each pair chat's buddy picture (lib/avatar.ts), by match id. Missing means their grey letter.
  const [avatars, setAvatars] = useCachedState<Record<number, AvatarLook>>("classmates:avatars", {});
  const [inboxLoaded, setInboxLoaded] = useCachedState("classmates:inbox-loaded", false);
  const [stateRevision, setStateRevision] = useState(0);
  const [checkedLocation, setCheckedLocation] = useState<string>();
  const [openedPane, setPane] = useState<Pane | null>(null);
  const [busyCourse, setBusyCourse] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [askNotify, setAskNotify] = useState(false);
  // Add a friend: my invite link, QR code and the scanner (components/FriendInvite.tsx)
  const [inviting, setInviting] = useState(false);
  // An email account from before signup asked for a first name shows as "Classmate" until it picks one
  const me = useMe();
  const [naming, setNaming] = useState(false);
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
  // What the Show button at the top of the list picked: a course code, FRIENDS_KEY, or null for everyone. A
  // "Find a study buddy in CMPUT 174" link starts on that course. The open chat it was last checked against is
  // kept, to tell when a different chat opens (below).
  const [filter, setFilter] = useState<string | null>(linkedCourse);
  const [filterChecked, setFilterChecked] = useState(selected?.conversation_id ?? null);
  const chatSide = useRef<HTMLElement>(null);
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
        // Started from the cached inbox: it's still on screen, so a failed refresh says nothing, like the calendar
        if (mounted.current && version >= conversationVersion.current && !chatsCached) {
          setLoadError(errorText(e, "Couldn't load your inbox."));
        }
        return null;
      });
    if (stateChanged) {
      // Waits for the chats too, so an invitation accepted on another device turns into its group before it
      // leaves the invite list. Otherwise its open card would flash "no longer available" first.
      void Promise.allSettled([
        loadRequests(),
        loadGroupInvites(),
        loadPairMatches(),
        loadPins(),
        loadFriendRequests(),
        conversations,
      ]).then(([nextRequests, nextInvites, nextMatches, nextPins, nextFriendRequests]) => {
        if (!mounted.current || version < stateVersion.current) return;
        stateVersion.current = version;
        if (nextRequests.status === "fulfilled") setRequests(nextRequests.value);
        if (nextInvites.status === "fulfilled") setInvites(nextInvites.value);
        if (nextMatches.status === "fulfilled") setMatches(nextMatches.value);
        // Pins and friend requests are extras: if they can't load, the list still works without them, so no error
        if (nextPins.status === "fulfilled") setPins(nextPins.value);
        else console.error(nextPins.reason);
        if (nextFriendRequests.status === "fulfilled") setFriendRequests(nextFriendRequests.value);
        else console.error(nextFriendRequests.reason);
        const failure = [nextRequests, nextInvites, nextMatches].find((result) => result.status === "rejected");
        if (failure?.status === "rejected") setError(errorText(failure.reason, "Couldn't load study buddies."));
      });
    }
    return conversations.finally(() => {
      if (mounted.current && stateChanged) setStateRevision((current) => current + 1);
    });
  }, [userId, announceEnded, chatsCached, setChats, setFriendRequests, setInboxLoaded, setInvites, setMatches, setPins, setRequests]);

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

  // Shown at once; the database's answer refreshes the list (and my other devices) after
  async function togglePin(conversationId: number, pinned: boolean) {
    const flip = (on: boolean) =>
      setPins((current) => {
        const next = new Set(current);
        if (on) next.add(conversationId);
        else next.delete(conversationId);
        return next;
      });
    flip(pinned);
    setError("");
    try {
      await setPinned(conversationId, pinned);
    } catch (e) {
      flip(!pinned);
      setError(errorText(e, pinned ? "Couldn't pin this chat." : "Couldn't unpin this chat."));
    }
  }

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
    // Colors are only for the dots, so the list works without them
    Promise.all([loadDeadlines(), loadCourseColors().catch(() => ({}))])
      .then(([deadlines, savedColors]) => {
        if (!active) return;
        const today = todayISO();
        const upcoming = deadlines.flatMap((d) => (d.date >= today && d.course !== null ? [normalizeCourse(d.course)] : []));
        setMyCourses([...new Set(upcoming)].filter(Boolean));
        // The same colors the calendar gives, including ones it hasn't saved yet
        setCourseColors(assignColors(deadlines, savedColors).choices);
      })
      .catch((e) => {
        if (!active) return;
        setMyCourses([]);
        setCoursesFailed(true);
        setError(errorText(e, "Couldn't load your courses."));
      });
    return () => { active = false; };
  }, [userId, setMyCourses, setCourseColors]);

  useEffect(() => {
    if (!userId) return;
    void refresh(true);
    const unsubscribe = subscribeStudyInbox(userId, (reason) => {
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
  }, [pairIds, setAvatars]);

  const coursesLoaded = myCourses !== null;
  useEffect(() => {
    if (!linkedCourse || !coursesLoaded) return;
    document.getElementById(courseHeadingId(linkedCourse))?.scrollIntoView({ block: "center" });
  }, [linkedCourse, coursesLoaded]);

  // Computers: the chat is as tall as the window under the nav and stays there (index.css .chat-pane). Opening one
  // scrolls the page so all of it shows, typing bar included, instead of leaving the bottom under the fold.
  const chatPane = useRef<HTMLElement>(null);
  const shownPane = selected?.conversation_id ?? pane?.kind ?? null;
  useEffect(() => {
    const el = chatPane.current;
    if (isPhone || shownPane === null || !el) return;
    const stickAt = parseFloat(getComputedStyle(el).top) || 0;
    const off = el.getBoundingClientRect().top - stickAt;
    if (off > 1) window.scrollBy({ top: off, behavior: "smooth" });
  }, [isPhone, shownPane]);

  if (!supabaseConfigured) {
    return (
      <main className="page">
        <h1 className="page-title">Classmates</h1>
        <p className="page-sub">Study buddy needs login. Add the Supabase keys to frontend/.env (see the README).</p>
      </main>
    );
  }

  // A course that's over for me: no upcoming deadlines and not searching in it. Its chats and invitations move
  // to Friends, where they stay open. Not while my courses are loading or couldn't load, so nothing jumps there
  // by mistake.
  const finishedCourse = (course: string) =>
    coursesLoaded && !coursesFailed && !myCourses.includes(course) && !requests.some((request) => request.course === course);
  const inFriends = (chat: StudyConversation) => chat.course === null || finishedCourse(chat.course);

  // Every current course with something in it, plus the ones I can search in. Like a messaging app, courses with
  // something new come first, then the most recently active.
  const hasNew = (course: string) =>
    invites.some((invite) => invite.course === course) || chats.some((chat) => chat.course === course && chat.unread);
  const lastActive = (course: string) =>
    Math.max(0, ...chats.filter((chat) => chat.course === course).map((chat) => Date.parse(chat.last_at ?? chat.created_at)));
  const courses = [...new Set([
    ...(myCourses ?? []),
    ...requests.map((request) => request.course),
    ...chats.flatMap((chat) => (chat.course === null ? [] : [chat.course])),
    ...invites.map((invite) => invite.course),
  ])]
    .filter((course) => !finishedCourse(course))
    .sort((a, b) => Number(hasNew(b)) - Number(hasNew(a)) || lastActive(b) - lastActive(a) || a.localeCompare(b));

  // The Show button at the top of the list (components/ClassmatesFilter.tsx): one course, only Friends, or
  // everyone. A pick that's no longer in the list (a course that ended, the last friend gone) shows everyone.
  const friendInvites = invites.filter((invite) => finishedCourse(invite.course));
  const hasFriends = chats.some(inFriends) || friendInvites.length > 0;
  const shownFilter = filter === FRIENDS_KEY
    ? (hasFriends ? filter : null)
    : filter !== null && courses.includes(filter) ? filter : null;
  const inFilter = (chat: StudyConversation) =>
    shownFilter === null || (shownFilter === FRIENDS_KEY ? inFriends(chat) : chat.course === shownFilter);
  const shownCourses = shownFilter === null ? courses : courses.filter((course) => course === shownFilter);
  const showFriends = shownFilter === null || shownFilter === FRIENDS_KEY;
  // A different chat opened from outside the list (a push, or a friend chat opened from a course chat) that the
  // filter hides: show everyone again, so its row is there. Set during render, so the list never draws without it.
  const selectedId = selected?.conversation_id ?? null;
  if (selectedId !== filterChecked) {
    setFilterChecked(selectedId);
    if (selected && !inFilter(selected)) setFilter(null);
  }
  // Sorted by name rather than by activity like the list, so the choices don't move around under your finger
  const filterCourses = [...courses].sort().map((course) => ({
    key: course,
    label: course,
    color: PALETTE[courseColors[course]]?.hex,
    people: chats.filter((chat) => chat.course === course && chat.kind === "pair").length,
    unread: hasNew(course),
  }));
  const filterFriends = hasFriends
    ? {
        key: FRIENDS_KEY,
        label: "Friends",
        people: chats.filter((chat) => inFriends(chat) && chat.kind === "pair").length,
        unread: friendInvites.length > 0 || chats.some((chat) => inFriends(chat) && chat.unread),
      }
    : null;
  // Only when there's more than one list to choose between
  const showFilter = filterCourses.length + (filterFriends ? 1 : 0) > 1;

  function pickFilter(next: string | null) {
    setFilter(next);
    const side = chatSide.current;
    if (!side) return;
    // Computers: the list scrolls in its own box, so back to its top. Phones: the page scrolls, so back up to the
    // list if it's scrolled off the top.
    side.scrollTop = 0;
    if (side.getBoundingClientRect().top < 0) side.scrollIntoView({ block: "start" });
  }

  // Pinned chats sit at the top, above the courses, and leave their course or Friends list while pinned. Newest
  // first (chats already come that way), with anything unread on top.
  const isPinned = (chat: StudyConversation) => pins.has(chat.conversation_id);
  const pinnedChats = chats
    .filter((chat) => isPinned(chat) && inFilter(chat))
    .sort((a, b) => Number(b.unread) - Number(a.unread));

  // Friends: invite-link friends and chats from courses that are over, newest first (chats already come newest
  // first), with anything unread on top
  const friendChats = chats
    .filter((chat) => inFriends(chat) && !isPinned(chat))
    .sort((a, b) => Number(b.unread) - Number(a.unread));
  const friendsOpen = expanded.includes(FRIENDS_KEY);
  const shownFriends = friendsOpen
    ? friendChats
    : friendChats.filter((chat, i) => i < FRIENDS_SHOWN || chat.unread || chat.conversation_id === selected?.conversation_id);
  const hiddenFriends = friendChats.length - shownFriends.length;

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

  // One chat in the list. In Friends, a chat from a course that's over says which course (a group's name
  // already does).
  function chatRow(chat: StudyConversation, showCourse = false) {
    const time = chat.last_at ?? chat.created_at;
    const course = showCourse && chat.kind === "pair" && chat.course ? `${chat.course} · ` : "";
    // They pressed Add as friend: said in the list too, so it's seen without opening the chat
    const askedMe = chat.kind === "pair" && friendRequests[chat.match_id] === "received";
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
            <span className={`chat-row-preview${askedMe ? " is-ask" : ""}`}>
              {course}
              {askedMe ? "Wants to add you as a friend" : previewText(chat)}
            </span>
          </span>
          {chat.unread && (
            <span className="unread-dot"><span className="sr-only">Unread</span></span>
          )}
        </button>
      </li>
    );
  }

  function inviteRow(invite: StudyGroupInvite) {
    return (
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
    );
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

  const thread = selected && userId && (
    <StudyChatThread
      key={selected.conversation_id}
      chat={selected}
      me={userId}
      matches={matches}
      avatars={avatars}
      pinned={isPinned(selected)}
      onPin={(pinned) => void togglePin(selected.conversation_id, pinned)}
      friendRequest={selected.kind === "pair" ? friendRequests[selected.match_id] : undefined}
      onOpenChat={openThread}
      stateRevision={stateRevision}
      onChanged={refreshState}
      onLeave={(message) => {
        if (selected.kind === "pair") closedPairs.current.add(selected.match_id);
        closeThread(message);
      }}
      onNotice={setNotice}
      onBack={isPhone ? () => updateThreadLink(null) : undefined}
    />
  );

  return (
    <main className="page">
      <div className="page-head buddy-head">
        <div>
          <h1 className="page-title">Classmates</h1>
          <p className="page-sub">
            Find a classmate in one of your courses, make a group chat with your buddies, or add friends with your invite
            link. Only your first name is shared.
          </p>
        </div>
        {/* Your invite link and QR code, up here so it's found without scrolling past every course. The same
            sheet as Add a friend in the Friends section. */}
        <button type="button" className="btn" onClick={() => setInviting(true)}>
          <IconQr size={16} />
          Add a friend
        </button>
      </div>

      {(loadError || error) && <p role="alert" className="notice notice-error mb-4">{loadError || error}</p>}
      {(notice || unavailable) && (
        <p role="status" className="notice notice-info mb-4">{notice || "This chat is no longer available."}</p>
      )}
      {me && unnamed(me) && (
        <div className="notice notice-info mb-4 flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1">
            Classmates see you as “Classmate”. Add your first name so they know who they're talking to.
          </span>
          <button type="button" className="btn btn-sm" onClick={() => setNaming(true)}>
            Add your name
          </button>
        </div>
      )}
      {naming && <NameEditor onClose={() => setNaming(false)} />}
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
          ref={chatSide}
          aria-labelledby={shownFilter === FRIENDS_KEY ? "buddy-friends" : "buddy-courses"}
          className="panel chat-side min-w-0 p-4"
        >
          {/* Pinned to the top while the list scrolls (index.css .classmates-filter) */}
          {showFilter && (
            <div className="classmates-filter">
              <ClassmatesFilter courses={filterCourses} friends={filterFriends} value={shownFilter} onChange={pickFilter} />
            </div>
          )}

          {pinnedChats.length > 0 && (
            <section aria-labelledby="buddy-pinned" className="buddy-pinned">
              <div className="section-head mb-1">
                <h2 id="buddy-pinned" className="section-title">Pinned</h2>
              </div>
              <ul className="buddy-chats">{pinnedChats.map((chat) => chatRow(chat, true))}</ul>
            </section>
          )}

          {/* Showing only Friends: no course heading over nothing */}
          {shownFilter !== FRIENDS_KEY && (
            <div className="section-head mb-1">
              <h2 id="buddy-courses" className="section-title">Your courses</h2>
              <span className="muted text-xs">Up to {MAX_BUDDIES_PER_COURSE} per course, {MAX_NEW_PER_DAY} new a day</span>
            </div>
          )}

          {(!coursesLoaded || !inboxLoaded) && <SkeletonChats label="Loading your chats." />}
          {coursesLoaded && inboxLoaded && !courses.length && (
            <p className="muted">
              No upcoming deadlines yet. <Link to="/upload" className="link">Upload a syllabus</Link> and your courses show up here.
            </p>
          )}

          {shownCourses.map((course) => {
            const allCourseChats = chats.filter((chat) => chat.course === course);
            // Pinned ones show at the top instead, but still count toward the course's buddies
            const courseChats = allCourseChats.filter((chat) => !isPinned(chat));
            const open = expanded.includes(course);
            const shownChats = open
              ? courseChats
              : courseChats.filter((chat, i) => i < CHATS_SHOWN || chat.unread || chat.conversation_id === selected?.conversation_id);
            const hiddenCount = courseChats.length - shownChats.length;
            const courseInvites = invites.filter((invite) => invite.course === course);
            const buddyCount = allCourseChats.filter((chat) => chat.kind === "pair").length;
            const waiting = requests.find((request) => request.course === course);
            const full = buddyCount >= MAX_BUDDIES_PER_COURSE;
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
                        Create a group chat
                      </button>
                    )}
                  </div>
                  {full && (
                    <p className="row-meta">{MAX_BUDDIES_PER_COURSE} buddies is the most. Unmatch one to find someone new.</p>
                  )}
                </div>

                <ul className="buddy-chats">
                  {courseInvites.map(inviteRow)}
                  {shownChats.map((chat) => chatRow(chat))}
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

                {/* Courses that are over are in Friends, so every course here can still find a buddy */}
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
                ) : !full && (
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

          {coursesLoaded && inboxLoaded && showFriends && (
            <section aria-labelledby="buddy-friends" className={`buddy-friends${shownFilter === FRIENDS_KEY ? " is-alone" : ""}`}>
              <div className="section-head mb-1">
                <h2 id="buddy-friends" className="section-title">Friends</h2>
                <button type="button" className="btn btn-sm btn-start-group" onClick={() => setInviting(true)}>
                  <IconPlus size={14} />
                  Add a friend
                </button>
              </div>
              {!friendChats.length && !friendInvites.length ? (
                <p className="row-meta">
                  Add friends with your invite link or QR code. Chats from courses that are over move here too, and stay open.
                </p>
              ) : (
                <ul className="buddy-chats">
                  {friendInvites.map(inviteRow)}
                  {shownFriends.map((chat) => chatRow(chat, true))}
                  {(hiddenFriends > 0 || (friendsOpen && friendChats.length > FRIENDS_SHOWN)) && (
                    <li>
                      <button
                        type="button"
                        aria-expanded={friendsOpen}
                        onClick={() => setExpanded((current) => friendsOpen ? current.filter((c) => c !== FRIENDS_KEY) : [...current, FRIENDS_KEY])}
                        className="chat-row chat-row-more"
                      >
                        {friendsOpen ? "Show fewer" : `Show ${hiddenFriends} more`}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </section>
          )}
        </section>

        {!isPhone && (
          <section ref={chatPane} aria-label="Chat" className="panel chat-pane flex min-w-0 flex-col">
            {side || thread || (
              <div className="m-auto flex max-w-sm flex-col items-center p-6 text-center">
                <span className="icon-tile"><IconUsers /></span>
                <h2 className="section-title">{chats.length ? "Pick a chat" : "No chats yet"}</h2>
                <p className="muted mt-1">
                  {chats.length
                    ? "Choose a chat under one of your courses or friends."
                    : "Choose Find a buddy under one of your courses, or Add a friend, to get started."}
                </p>
              </div>
            )}
          </section>
        )}
      </div>

      {isPhone && (side || thread) && <section aria-label="Chat" className="chat-screen">{side || thread}</section>}
      {inviting && <FriendInvite onClose={() => setInviting(false)} />}
    </main>
  );
}

export default StudyBuddy;
