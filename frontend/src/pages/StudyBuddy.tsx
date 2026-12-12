import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import ClassmatesInbox from "../components/ClassmatesInbox";
import ClassmatesRail from "../components/ClassmatesRail";
import FriendInvite from "../components/FriendInvite";
import NameEditor from "../components/NameEditor";
import { IconQr, IconX } from "../components/Icons";
import NotificationPrompt from "../components/NotificationPrompt";
import StudyChatThread from "../components/StudyChatThread";
import { StudyGroupCreate } from "../components/StudyGroupCreate";
import { StudyGroupInvitePane } from "../components/StudyGroupInvites";
import { useCachedState } from "../lib/cache";
import { loadBuddyAvatars, unnamed, useMe, type AvatarLook } from "../lib/avatar";
import { ALL, FRIENDS, buildInbox, chatOrder, sectionsFor, spaceOf, type SpaceKey } from "../lib/classmatesInbox";
import { normalizeCourse } from "../lib/courses";
import { assignColors, loadCourseColors, PALETTE, type ColorChoices } from "../lib/courseColors";
import { loadDeadlines } from "../lib/deadlines";
import { loadFriendRequests, type FriendRequests } from "../lib/friends";
import { todayISO } from "../lib/planner";
import { wasAsked } from "../lib/notifications";
import {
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

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

// What the right side shows instead of a chat: starting a group in a course, or one invitation
type Pane = { kind: "create"; course: string } | { kind: "invite"; invite: StudyGroupInvite };

// Another popup is open over the page: keyboard shortcuts leave it alone
const popupOpen = () => document.querySelector('[role="dialog"][aria-modal="true"]') !== null;

function StudyBuddy({ userId }: { userId?: string }) {
  // What the inbox needs is cached between visits (lib/cache.ts): coming back to this tab shows the list at once
  // and loads it again behind it. The page is keyed on the account, and the cache is cleared when it changes.
  const [myCourses, setMyCourses] = useCachedState<string[] | null>("classmates:courses", null);
  // Each course's calendar color, for its tile on the rail and its tag on chats (lib/courseColors.ts)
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
  const [askNotify, setAskNotify] = useState(false);
  // Add a friend: my invite link, QR code and the scanner (components/FriendInvite.tsx)
  const [inviting, setInviting] = useState(false);
  // An email account that never gave a first name (it's optional on the tour) shows as "Classmate" until it picks one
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
  // The space picked on the rail (lib/classmatesInbox.ts): All, a course, or Friends. A "Find a study buddy in
  // CMPUT 174" link starts on that course. The open chat it was last checked against is kept, to tell when a
  // different chat opens (below).
  const [space, setSpace] = useState<SpaceKey>(linkedCourse ? normalizeCourse(linkedCourse) : ALL);
  const [spaceChecked, setSpaceChecked] = useState(selected?.conversation_id ?? null);
  // A course link followed while already here (the search palette, the calendar's buddy link) picks that course
  const [courseLinkSeen, setCourseLinkSeen] = useState(linkedCourse);
  if (linkedCourse !== courseLinkSeen) {
    setCourseLinkSeen(linkedCourse);
    if (linkedCourse) setSpace(normalizeCourse(linkedCourse));
  }
  // The search box over every chat
  const [query, setQuery] = useState("");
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
  const loaded = coursesLoaded && inboxLoaded;

  const inbox = useMemo(
    () => buildInbox({ chats, invites, requests, myCourses, coursesFailed }),
    [chats, invites, requests, myCourses, coursesFailed],
  );
  // A course that's over or gone (its last deadline passed, the link named one I'm not in) shows All instead, once
  // my courses are known. Friends always has its card, so it stays.
  const shownSpace =
    space === ALL || space === FRIENDS || !loaded || inbox.courses.some((c) => c.course === space) ? space : ALL;
  const sections = useMemo(
    () => sectionsFor(inbox, { chats, invites, pins }, shownSpace, query),
    [inbox, chats, invites, pins, shownSpace, query],
  );
  const order = chatOrder(sections);

  // A different chat opened from outside the list (a push, or a friend chat opened from a course chat) that the
  // picked space doesn't hold: go to its space, so its row is there. Set during render, so the list never draws
  // without it.
  const selectedId = selected?.conversation_id ?? null;
  if (selectedId !== spaceChecked) {
    setSpaceChecked(selectedId);
    if (selected && !order.includes(selected.conversation_id) && !query) setSpace(spaceOf(inbox, selected));
  }

  const colorOf = useCallback(
    (course: string) => {
      const choice = courseColors[course];
      return choice === undefined ? undefined : PALETTE[choice]?.hex;
    },
    [courseColors],
  );

  // Alt+↑ and Alt+↓ move to the chat above or below in the list, like Slack and Discord. Not while typing in a
  // popup, and not on phones, where the list and the chat aren't on screen together.
  useEffect(() => {
    if (isPhone) return;
    function onKeyDown(e: KeyboardEvent) {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      if (popupOpen() || order.length === 0) return;
      e.preventDefault();
      const at = selectedId === null ? -1 : order.indexOf(selectedId);
      const step = e.key === "ArrowUp" ? -1 : 1;
      const next = at === -1 ? (step === 1 ? 0 : order.length - 1) : at + step;
      if (next >= 0 && next < order.length) openThread(order[next]);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isPhone, order, selectedId, openThread]);

  if (!supabaseConfigured) {
    return (
      <main className="page">
        <h1 className="page-title">Classmates</h1>
        <p className="page-sub">Study buddy needs login. Add the Supabase keys to frontend/.env (see the README).</p>
      </main>
    );
  }

  function pickSpace(next: SpaceKey) {
    setSpace(next);
    setQuery("");
  }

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

  const thread = selected && userId && (
    <StudyChatThread
      key={selected.conversation_id}
      chat={selected}
      me={userId}
      matches={matches}
      avatars={avatars}
      courseColor={selected.course ? colorOf(selected.course) : undefined}
      pinned={pins.has(selected.conversation_id)}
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

  const notices = (
    <>
      {(loadError || error) && <p role="alert" className="notice notice-error">{loadError || error}</p>}
      {(notice || unavailable) && (
        <div role="status" className="notice notice-info">
          <span className="min-w-0 flex-1">{notice || "This chat is no longer available."}</span>
          {notice && (
            <button type="button" className="icon-btn -my-1" aria-label="Dismiss" onClick={() => setNotice("")}>
              <IconX size={14} />
            </button>
          )}
        </div>
      )}
      {me && unnamed(me) && (
        <div className="notice notice-info flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1">
            Classmates see you as “Classmate”. Add your first name so they know who they're talking to.
          </span>
          <button type="button" className="btn btn-sm" onClick={() => setNaming(true)}>
            Add your name
          </button>
        </div>
      )}
      {askNotify && (
        <NotificationPrompt
          place="study-buddy"
          title="Want to know when you're matched?"
          text="Cohort can tell you as soon as a classmate pairs with you, and when someone sends you a message."
          onClose={() => setAskNotify(false)}
        />
      )}
    </>
  );

  return (
    <main className="page classmates-page">
      <div className="classmates">
        {!isPhone && (
          <ClassmatesRail
            inbox={inbox}
            space={shownSpace}
            onPick={pickSpace}
            colorOf={colorOf}
            onAddFriend={() => setInviting(true)}
            layout="column"
          />
        )}
        <ClassmatesInbox
          layout={isPhone ? "row" : "column"}
          inbox={inbox}
          sections={sections}
          space={shownSpace}
          onPickSpace={pickSpace}
          colorOf={colorOf}
          query={query}
          onQuery={setQuery}
          loaded={loaded}
          openChat={pane ? null : selectedId}
          openInvite={pane?.kind === "invite" ? pane.invite.invite_id : null}
          avatars={avatars}
          friendRequests={friendRequests}
          pins={pins}
          onOpenChat={openThread}
          onOpenInvite={(invite) => openPane({ kind: "invite", invite })}
          busyCourse={busyCourse}
          canFind={inboxLoaded}
          onFind={(course) => void find(course)}
          onStopSearching={(course) => void stopSearching(course)}
          onCreateGroup={(course) => openPane({ kind: "create", course })}
          creatingIn={pane?.kind === "create" ? pane.course : null}
          onAddFriend={() => setInviting(true)}
          notices={notices}
        />
        {!isPhone && (
          <section aria-label="Chat" className="chat-pane">
            {side || thread || <Welcome hasChats={chats.length > 0} onAddFriend={() => setInviting(true)} />}
          </section>
        )}
      </div>

      {isPhone && (side || thread) && <section aria-label="Chat" className="chat-screen">{side || thread}</section>}
      {naming && <NameEditor onClose={() => setNaming(false)} />}
      {inviting && <FriendInvite onClose={() => setInviting(false)} />}
    </main>
  );
}

// The chat side on a computer before a chat is picked
function Welcome({ hasChats, onAddFriend }: { hasChats: boolean; onAddFriend: () => void }) {
  return (
    <div className="chat-welcome">
      <div className="chat-welcome-art" aria-hidden="true">
        <span className="is-theirs">hey! are you in the 2pm lab?</span>
        <span className="is-mine">yes!! want to study for the midterm?</span>
        <span className="is-theirs">library, thursday?</span>
      </div>
      <h2 className="chat-welcome-title">{hasChats ? "Pick up where you left off" : "Your classmates are one message away"}</h2>
      <p className="chat-welcome-text">
        {hasChats
          ? "Choose a chat from the list. Alt+↑ and Alt+↓ move between chats."
          : "Pick a course on the left and press Find a buddy, or add a friend with your invite link."}
      </p>
      <button type="button" className="btn" onClick={onAddFriend}>
        <IconQr size={16} />
        Add a friend
      </button>
    </div>
  );
}

export default StudyBuddy;
