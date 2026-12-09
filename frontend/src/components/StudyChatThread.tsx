import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { AvatarLook } from "../lib/avatar";
import {
  firstUnreadPosition,
  loadChangedMessages,
  loadMessages,
  markUnread,
  messageSummary,
  sendMessage,
  type ChatMessage as StudyMessage,
  type Draft,
  type PendingMessage,
} from "../lib/chatMessages";
import { closeNotifications } from "../lib/notifications";
import {
  FORMER_MEMBER,
  blockGroupMember,
  loadConversations,
  loadConversationsRecent,
  loadGroupDetails,
  markRead,
  subscribeStudyMessages,
  type StudyConversation,
  type StudyGroupDetails as GroupDetails,
  type StudyGroupJoinMarker,
  type StudyGroupMember,
  type StudyMatch,
} from "../lib/studyBuddy";
import { loadChatFlair, type Flair } from "../lib/shop";
import { typingLine, useTyping } from "../lib/typing";
import Avatar from "./Avatar";
import BuddyProfile from "./BuddyProfile";
import { ChatUpNext, PlanSession } from "./ChatPlanning";
import ChatThread from "./ChatThread";
import ConfirmDialog from "./ConfirmDialog";
import { FlairName, Framed } from "./Flair";
import { IconChevronLeft, IconLock, IconUsers } from "./Icons";
import PairStudyChatHeader, { PinButton } from "./PairStudyChatHeader";
import { StudyGroupDetails } from "./StudyGroupDetails";
import { StudyGroupReport } from "./StudyGroupReport";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const EMPTY_JOIN_MARKERS: StudyGroupJoinMarker[] = [];
const EMPTY_HISTORY: { messages: StudyMessage[]; truncated: boolean } = { messages: [], truncated: false };

type Props = {
  chat: StudyConversation;
  me: string;
  matches: StudyMatch[];
  // Buddies' pictures by match id, from study_buddy_avatars() (lib/avatar.ts)
  avatars: Record<number, AvatarLook>;
  // The course's calendar color, for the header and a group's tile
  courseColor?: string;
  // Pinned to the top of my list (pages/StudyBuddy.tsx keeps the pins)
  pinned: boolean;
  onPin: (pinned: boolean) => void;
  // A pair chat's "Add as friend" request, if there is one (lib/friends.ts)
  friendRequest?: "sent" | "received";
  // Opens another chat: the friend chat we already have, when Add as friend finds one
  onOpenChat: (conversationId: number) => void;
  stateRevision: number;
  onChanged: () => Promise<void>;
  onLeave: (notice: string) => void;
  onNotice: (notice: string) => void;
  onBack?: () => void;
};

function StudyChatThread({
  chat,
  me,
  matches,
  avatars,
  courseColor,
  pinned,
  onPin,
  friendRequest,
  onOpenChat,
  stateRevision,
  onChanged,
  onLeave,
  onNotice,
  onBack,
}: Props) {
  const { conversation_id: conversationId, kind, match_id: matchId } = chat;
  const [{ messages, truncated }, setHistory] = useState(EMPTY_HISTORY);
  // My messages on their way: shown at once, faded, until the chat loads the real ones (lib/chatMessages.ts)
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const pendingKey = useRef(0);
  // A sent one stops showing as soon as the history has it, so it's never there twice
  const loadedIds = new Set(messages.map((m) => m.id));
  const shownPending = pending.filter((p) => p.sentId === undefined || !loadedIds.has(p.sentId));
  const [details, setDetails] = useState<GroupDetails | null>(null);
  const [historyReady, setHistoryReady] = useState(false);
  // Where the "New messages" line goes, if the chat had something unread when it opened. Undefined while that's
  // being looked up: the chat isn't marked read until it's known, or the line would be gone before it was drawn.
  const [openedUnread] = useState(chat.unread);
  const [unreadLine, setUnreadLine] = useState<number | null | undefined>(openedUnread ? undefined : null);
  // Whether the opening scroll (to the line, or the bottom) has been done
  const placed = useRef(false);
  // Scrolled up from the newest messages: the newest position then, to count what's arrived since, and whether
  // it's far enough up to offer a way back down
  const [away, setAway] = useState<{ from: number; far: boolean } | null>(null);
  // Messages after this position arrived while the chat was open, and slide in; the ones it opened with don't
  const [freshAfter, setFreshAfter] = useState<number | null>(null);
  if (historyReady && freshAfter === null) setFreshAfter(messages.at(-1)?.position ?? 0);
  if (!historyReady && freshAfter !== null) setFreshAfter(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [status, setStatus] = useState("");
  // Goes up when I rejoin a group, so the composer's text and reply start fresh
  const [membership, setMembership] = useState(0);
  const [pairProfileOpen, setPairProfileOpen] = useState(false);
  // Everyone's looks from the shop in this chat (lib/shop.ts), by user id
  const [flair, setFlair] = useState<Record<string, Flair>>({});
  // "Plan a study session", from the + menu (no topic) or an Up next chip (its deadline)
  const [planning, setPlanning] = useState<{ topic?: string; before?: string } | null>(null);
  const [sessionRevision, setSessionRevision] = useState(0);
  useEffect(() => {
    let live = true;
    loadChatFlair(conversationId).then((loaded) => live && setFlair(loaded));
    return () => {
      live = false;
    };
  }, [conversationId, stateRevision]);
  const [pairReporting, setPairReporting] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [profile, setProfile] = useState<{ userId: string; message?: StudyMessage } | null>(null);
  const [reportMessage, setReportMessage] = useState<StudyMessage | null>(null);
  const [blockTarget, setBlockTarget] = useState<StudyGroupMember | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const olderInFlight = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const scrollTopBeforeVerification = useRef<number | null>(null);
  // Distance from the list's bottom to keep when older messages are added above, so the view doesn't jump
  const scrollFromBottomBeforeOlder = useRef<number | null>(null);
  // Changes whenever the loaded history is replaced, so an older page fetched for the previous history is dropped
  const historyVersion = useRef(0);
  const acknowledged = useRef<number | null | undefined>(undefined);
  const scheduleHistory = useRef<(checkAccess?: boolean, hideHistory?: boolean) => void>(() => {});
  const checkedRevision = useRef(stateRevision);
  const mounted = useRef(false);
  const accessLostNotice = useRef("");
  // The oldest message shown, for catching up on edits and deletes after a dropped connection
  const oldestPosition = useRef<number | undefined>(undefined);
  useEffect(() => {
    oldestPosition.current = messages[0]?.position;
  }, [messages]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!openedUnread) return;
    let live = true;
    void firstUnreadPosition(conversationId).then((position) => live && setUnreadLine(position));
    return () => {
      live = false;
    };
  }, [conversationId, openedUnread]);

  const leave = (message: string) => {
    if (mounted.current) onLeave(message);
  };
  const accessLost = useEffectEvent(() => {
    if (!mounted.current) return;
    const fallback = kind !== "pair"
      ? "This group is no longer available."
      : chat.course === null ? `Your chat with ${chat.label} has ended.` : `Your chat with ${chat.label} in ${chat.course} has ended.`;
    onLeave(accessLostNotice.current || fallback);
  });

  useEffect(() => {
    let active = true;
    let running = false;
    let pending = false;
    let verify = false;
    let authorized = false;
    let joinTime: string | undefined;
    let lastPosition: number | undefined;

    function endAccess() {
      active = false;
      historyVersion.current++;
      setHistoryReady(false);
      setHistory(EMPTY_HISTORY);
      setDetails(null);
      accessLost();
    }

    // Insert events prompt an authorized cursor read. This also catches inserts
    // missed during reconnect and avoids publishing rows from an older membership.
    async function synchronize() {
      running = true;
      try {
        while (active && pending) {
          pending = false;
          let nextDetails: GroupDetails | undefined;
          // The messages are read at the same time as the access check below, not after it, so opening a chat
          // waits for one round trip instead of two. If access is gone the page is dropped, and if a rejoin moved
          // where to read from, it's read again.
          const readAfter = lastPosition;
          const reading = loadMessages(conversationId, { after: readAfter });
          reading.catch(() => {});
          if (verify || !authorized) {
            verify = false;
            if (kind === "group") {
              const group = await loadGroupDetails(conversationId);
              if (!active) return;
              if (verify) continue;
              const membership = group?.members.find((member) => member.user_id === me);
              if (!group || !membership) {
                endAccess();
                return;
              }
              if (joinTime !== undefined && joinTime !== membership.joined_at) {
                lastPosition = undefined;
                authorized = false;
                historyVersion.current++;
                acknowledged.current = undefined;
                stickToBottom.current = true;
                scrollTopBeforeVerification.current = null;
                setHistoryReady(false);
                setHistory(EMPTY_HISTORY);
                setDetails(null);
                setMembership((n) => n + 1);
                setProfile(null);
                setReportMessage(null);
                setBlockTarget(null);
                setDetailsOpen(false);
              }
              joinTime = membership.joined_at;
              accessLostNotice.current = "";
              nextDetails = group;
            } else {
              // On opening, the list the page just showed will do; after something changed, ask again
              const conversations = authorized ? await loadConversations() : await loadConversationsRecent(20_000);
              if (!active) return;
              if (!conversations.some((conversation) => conversation.conversation_id === conversationId)) {
                endAccess();
                return;
              }
            }
          }

          const page = readAfter === lastPosition ? await reading : await loadMessages(conversationId, { after: lastPosition });
          if (!active) return;
          if (verify) continue; // Membership may have changed while the history query was running.
          // A full page of new messages may have left a gap after what was loaded (say, after a long time
          // offline), so start again from the newest ones; "Show older messages" fills in the rest.
          if (!authorized || page.truncated) {
            historyVersion.current++;
            setHistory(page);
          } else if (page.messages.length) setHistory((current) => ({
            messages: [...current.messages, ...page.messages],
            truncated: current.truncated,
          }));
          if (nextDetails) setDetails(nextDetails);
          lastPosition = page.messages.at(-1)?.position ?? lastPosition;
          authorized = true;
          setHistoryReady(true);
          setLoadError("");
        }
      } catch (e) {
        if (active) setLoadError(errorText(e, "Couldn't load messages."));
      } finally {
        running = false;
        if (active && pending) void synchronize();
      }
    }

    function schedule(checkAccess = false, hideHistory = false) {
      if (!active) return;
      pending = true;
      verify ||= checkAccess;
      if (hideHistory) {
        if (kind === "group" && !stickToBottom.current && scrollTopBeforeVerification.current === null) {
          scrollTopBeforeVerification.current = listRef.current?.scrollTop ?? null;
        }
        setHistoryReady(false);
      }
      if (!running) void synchronize();
    }

    // An edited or deleted message is put over the copy shown. One that isn't loaded is left alone.
    function putChanged(changed: StudyMessage[]) {
      if (!active || changed.length === 0) return;
      const byId = new Map(changed.map((m) => [m.id, m]));
      setHistory((current) => ({
        messages: current.messages.map((m) => {
          const next = byId.get(m.id);
          return next ? { ...m, ...next } : m;
        }),
        truncated: current.truncated,
      }));
    }

    // After a reconnect, edits and deletes made while it was down are loaded too, since only new messages are
    // caught up by position
    function catchUpChanges() {
      const from = oldestPosition.current;
      if (from === undefined) return;
      loadChangedMessages(conversationId, from).then(putChanged).catch(console.error);
    }

    scheduleHistory.current = schedule;
    schedule(true);
    const unsubscribe = subscribeStudyMessages(
      me,
      conversationId,
      () => schedule(),
      putChanged,
      (after) => {
        // The first connect only reads what arrived before it was listening; the load that opened the chat checked
        // access already, and checking again here threw that load away and started over. Coming back checks again.
        // After a dropped connection the history is hidden while that runs; coming back to a tab that was hidden
        // keeps it on screen (the person was just looking at it), and anything new still goes through the check.
        if (after === "first") {
          schedule();
          return;
        }
        catchUpChanges();
        schedule(true, after === "reconnect");
      },
    );
    const onOnline = () => schedule(true, true);
    window.addEventListener("online", onOnline);
    return () => {
      active = false;
      scheduleHistory.current = () => {};
      unsubscribe();
      window.removeEventListener("online", onOnline);
    };
  }, [conversationId, kind, me]);

  useEffect(() => {
    if (checkedRevision.current !== stateRevision) {
      checkedRevision.current = stateRevision;
      scheduleHistory.current(true);
    }
  }, [stateRevision]);

  const joinMarkers = details?.join_markers ?? EMPTY_JOIN_MARKERS;
  const latestMessageId = messages.at(-1)?.id ?? null;
  const acknowledgeLatest = useCallback(() => {
    const list = listRef.current;
    if (!historyReady || unreadLine === undefined || !list || document.visibilityState !== "visible") return;
    if (list.scrollHeight - list.scrollTop - list.clientHeight > 20) return;
    if (latestMessageId === null && kind === "group") return;
    if (acknowledged.current === latestMessageId) return;
    acknowledged.current = latestMessageId;
    void markRead(conversationId, latestMessageId)
      .then(() => {
        if (acknowledged.current !== latestMessageId) return;
        void closeNotifications(`conv-${conversationId}`).catch(console.error);
        if (matchId !== null) void closeNotifications(`chat-${matchId}`).catch(console.error);
      })
      .catch(() => {
        if (acknowledged.current === latestMessageId) acknowledged.current = undefined;
      });
  }, [conversationId, historyReady, unreadLine, kind, latestMessageId, matchId]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!historyReady || !list) return;
    if (scrollFromBottomBeforeOlder.current !== null) {
      list.scrollTop = list.scrollHeight - scrollFromBottomBeforeOlder.current;
      scrollFromBottomBeforeOlder.current = null;
    } else if (scrollTopBeforeVerification.current !== null) {
      list.scrollTop = scrollTopBeforeVerification.current;
      scrollTopBeforeVerification.current = null;
    } else if (!placed.current && unreadLine !== undefined) {
      // Opening with more unread than fits: start at the "New messages" line, like Discord, rather than skipping
      // past what's new. Reading down to the bottom marks it read.
      placed.current = true;
      const line = list.querySelector<HTMLElement>(".chat-new-line");
      const lineAt = line ? line.offsetTop - 24 : Infinity;
      if (lineAt < list.scrollHeight - list.clientHeight) {
        stickToBottom.current = false;
        list.scrollTop = lineAt;
      } else list.scrollTop = list.scrollHeight;
    } else if (stickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [historyReady, unreadLine, joinMarkers, messages, shownPending.length]);

  // The list's box changes size after it was scrolled down: Up next or a notice loads above it, the window is
  // resized, or a phone's keyboard opens. Reading the newest messages, stay on them.
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [membership]);

  useEffect(() => {
    acknowledgeLatest();
  }, [acknowledgeLatest, messages]);

  useEffect(() => {
    document.addEventListener("visibilitychange", acknowledgeLatest);
    return () => document.removeEventListener("visibilitychange", acknowledgeLatest);
  }, [acknowledgeLatest]);

  function scrollMessages() {
    if (!historyReady) return;
    const list = listRef.current;
    if (list) {
      const below = list.scrollHeight - list.scrollTop - list.clientHeight;
      stickToBottom.current = below < 24;
      const far = below > list.clientHeight;
      setAway((now) =>
        below < 24 ? null : now?.far === far ? now : { from: now?.from ?? messages.at(-1)?.position ?? 0, far },
      );
    }
    acknowledgeLatest();
    // Near the top: bring in the page before, like any messaging app
    if (list && truncated && !loadingOlder && list.scrollTop < 300) void showOlder();
  }

  // Back down to the newest message, from the button that shows while scrolled up
  function jumpToLatest() {
    const list = listRef.current;
    if (!list) return;
    stickToBottom.current = true;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo({ top: list.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }

  // Only the newest messages load when a chat opens; this adds the page before the oldest one shown
  async function showOlder() {
    const oldest = messages[0];
    // A ref as well as the state, since a fast scroll asks again before the state has caught up
    if (!oldest || loadingOlder || olderInFlight.current) return;
    olderInFlight.current = true;
    const version = historyVersion.current;
    setLoadingOlder(true);
    setActionError("");
    try {
      const page = await loadMessages(conversationId, { before: oldest.position });
      if (!mounted.current || version !== historyVersion.current) return;
      const list = listRef.current;
      if (list) scrollFromBottomBeforeOlder.current = list.scrollHeight - list.scrollTop;
      setHistory((current) => ({ messages: [...page.messages, ...current.messages], truncated: page.truncated }));
    } catch (e) {
      if (mounted.current) setActionError(errorText(e, "Couldn't load older messages."));
    } finally {
      olderInFlight.current = false;
      if (mounted.current) setLoadingOlder(false);
    }
  }

  // "Mark unread": the chat stays open but isn't read again until a new message comes in or it's opened again, so
  // the newest message counts as already acknowledged
  async function markMessageUnread(message: StudyMessage) {
    setActionError("");
    try {
      await markUnread(message.id);
      acknowledged.current = latestMessageId;
      setStatus("Marked unread from that message.");
      void onChanged();
    } catch (e) {
      setActionError(errorText(e, "Couldn't mark it unread."));
    }
  }

  const canSend = chat.kind === "pair" ? chat.can_send : Boolean(details?.can_send);
  const typing = useTyping(conversationId, me, canSend);
  // The message shows straight away and the composer clears, like a messaging app; it's sent behind that. Only
  // a chat that can't take messages at all throws here, and then the composer keeps the text and shows why.
  async function send(draft: Draft) {
    if (!canSend || !historyReady) throw new Error("This chat can't take messages right now.");
    typing.onStop();
    setActionError("");
    const key = ++pendingKey.current;
    setPending((current) => [...current, { key, draft }]);
    stickToBottom.current = true;
    void deliver(key, draft);
  }

  async function deliver(key: number, draft: Draft) {
    try {
      const sent = await sendMessage(conversationId, draft);
      setPending((current) => current.map((p) => (p.key === key ? { ...p, sentId: sent.id } : p)));
      stickToBottom.current = true;
      scheduleHistory.current();
    } catch (e) {
      // Stays at the bottom with Retry and Remove, so nothing typed is lost
      setPending((current) => current.map((p) => (p.key === key ? { ...p, failed: errorText(e, "Couldn't send.") } : p)));
      scheduleHistory.current(true);
    }
  }

  function retry(key: number) {
    const message = pending.find((p) => p.key === key);
    if (!message || !canSend) return;
    setPending((current) => current.map((p) => (p.key === key ? { ...p, failed: undefined } : p)));
    void deliver(key, message.draft);
  }

  // Ones the history has loaded aren't needed anymore
  useEffect(() => {
    setPending((current) => {
      const left = current.filter((p) => p.sentId === undefined || !loadedIds.has(p.sentId));
      return left.length === current.length ? current : left;
    });
    // loadedIds is made from messages on each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  function peerMatch(userId: string) {
    const peers = matches.filter((match) => match.user_a === userId || match.user_b === userId);
    return peers.find((match) => match.course === chat.course) ?? peers[0];
  }

  // Null for someone who has left the group and isn't my buddy: the group only lists current members,
  // so their name isn't known here (#60).
  function senderName(userId: string): string | null {
    if (chat.kind === "pair") return chat.label;
    const member = details?.members.find((candidate) => candidate.user_id === userId);
    if (member) return member.first_name;
    const match = peerMatch(userId);
    if (!match) return null;
    return match.user_a === userId ? match.user_a_name : match.user_b_name;
  }

  // Partner's id in a pair chat, for their looks
  const pair = chat.kind === "pair" ? matches.find((match) => match.id === chat.match_id) : undefined;
  const partnerId = pair ? (pair.user_a === me ? pair.user_b : pair.user_a) : undefined;

  // Someone's picture. In a group, only a member you also have an active pair match with, since only they can be
  // in study_buddy_avatars(); everyone else is their grey letter.
  function lookOf(userId: string): AvatarLook | undefined {
    if (chat.kind === "pair") return avatars[chat.match_id];
    return matches
      .filter((match) => match.user_a === userId || match.user_b === userId)
      .map((match) => avatars[match.id])
      .find(Boolean);
  }

  async function blockPeer(target: StudyGroupMember) {
    setBlocking(true);
    setActionError("");
    try {
      await blockGroupMember(conversationId, target.user_id);
      leave(`You blocked ${target.first_name} and left every group chat you shared.`);
    } catch (e) {
      setActionError(errorText(e, "Couldn't block this classmate."));
      scheduleHistory.current(true);
    } finally {
      setBlocking(false);
      setBlockTarget(null);
    }
  }

  const groupName = details?.label ?? chat.label;
  const memberCount = details?.members.length ?? chat.member_count;
  const profileMember = details?.members.find((member) => member.user_id === profile?.userId);
  const profileMatch = profileMember && peerMatch(profileMember.user_id);
  const tint = courseColor ? ({ "--c": courseColor } as CSSProperties) : undefined;

  // Who's typing, by first name. Only people in this chat: in a pair, the buddy; in a group, current members.
  const typingNames = typing.typing.flatMap((userId) => {
    if (chat.kind === "pair") return partnerId === undefined || userId === partnerId ? [chat.label] : [];
    const member = details?.members.find((candidate) => candidate.user_id === userId);
    return member ? [member.first_name] : [];
  });
  const unseen = away ? messages.filter((m) => m.position > away.from && m.sender !== me).length : 0;

  return (
    <>
      {chat.kind === "pair" ? (
        <PairStudyChatHeader
          matchId={chat.match_id}
          name={chat.label}
          look={avatars[chat.match_id]}
          course={chat.course}
          courseColor={courseColor}
          flair={partnerId ? flair[partnerId] : undefined}
          pinned={pinned}
          onPin={onPin}
          friendRequest={friendRequest}
          onFriendChange={onChanged}
          onOpenChat={onOpenChat}
          onNotice={onNotice}
          onBack={onBack}
          onLeave={leave}
          profileOpen={historyReady && pairProfileOpen}
          setProfileOpen={setPairProfileOpen}
          reporting={pairReporting}
          setReporting={setPairReporting}
        />
      ) : (
        <div className="chat-head" style={tint}>
          {onBack && (
            <button type="button" className="icon-btn chat-head-back" aria-label="Back to inbox" onClick={onBack}>
              <IconChevronLeft size={22} />
            </button>
          )}
          <button
            type="button"
            className="chat-head-who"
            aria-label={`Group details for ${groupName}`}
            onClick={() => setDetailsOpen(true)}
            disabled={!historyReady}
          >
            <span className="chat-group-tile" aria-hidden="true"><IconUsers size={18} /></span>
            <span className="chat-head-text">
              <span className="chat-head-name">{groupName}</span>
              <span className="chat-head-meta">
                <span className="chat-head-course">{chat.course}</span>
                {memberCount} {memberCount === 1 ? "member" : "members"}
              </span>
            </span>
          </button>
          <div className="chat-head-actions">
            <PinButton pinned={pinned} onPin={onPin} />
            <button type="button" className="icon-btn" aria-label="Members and group settings" title="Members and settings" disabled={!historyReady} onClick={() => setDetailsOpen(true)}>
              <IconUsers size={18} />
            </button>
          </div>
        </div>
      )}

      {/* My next deadlines in this course, to share or plan a session for (nothing in a friend chat) */}
      {canSend && (
        <ChatUpNext
          course={chat.course}
          onShare={(card) => void send({ deadline_card: card })}
          onPlan={(topic, before) => setPlanning({ topic, before })}
        />
      )}

      <ChatThread
        key={membership}
        me={me}
        group={chat.kind === "group"}
        messages={messages}
        joinMarkers={joinMarkers}
        truncated={truncated}
        onShowOlder={() => void showOlder()}
        loadingOlder={loadingOlder}
        ready={historyReady}
        loading={!historyReady && !loadError}
        listRef={listRef}
        onScroll={scrollMessages}
        nameOf={(userId) => senderName(userId) ?? FORMER_MEMBER}
        lookOf={lookOf}
        flairOf={(userId) => flair[userId]}
        course={chat.course}
        onPlanSession={() => setPlanning({})}
        sessionRevision={sessionRevision}
        avatarAction={(message) => {
          if (chat.kind === "pair") return () => setPairProfileOpen(true);
          if (!details?.members.some((member) => member.user_id === message.sender)) return undefined;
          return () => setProfile({ userId: message.sender, message });
        }}
        // A group reports the message; a pair chat opens the header's report form (it copies the chat, and blocks them)
        onReport={chat.kind === "group" ? setReportMessage : () => setPairReporting(true)}
        onMarkUnread={(message) => void markMessageUnread(message)}
        canSend={canSend}
        placeholder={chat.kind === "pair" ? `Message ${chat.label}` : "Message the group"}
        autoFocus={chat.kind === "pair" && !onBack}
        emptyText={canSend ? "No messages yet. Say hi and suggest a time and place to study." : "No messages yet."}
        intro={
          <ChatIntro
            chat={chat}
            name={chat.kind === "pair" ? chat.label : groupName}
            look={chat.kind === "pair" ? avatars[chat.match_id] : undefined}
            flair={partnerId ? flair[partnerId] : undefined}
            color={courseColor}
            members={memberCount}
          />
        }
        unreadFrom={unreadLine ?? null}
        freshAfter={freshAfter}
        typingText={typingLine(typingNames)}
        unseen={unseen}
        onJumpToLatest={away?.far || unseen > 0 ? jumpToLatest : undefined}
        onType={typing.onType}
        onStopTyping={typing.onStop}
        draftKey={conversationId}
        closedText={historyReady ? "Waiting for another member to join before you can send messages." : "Loading chat."}
        notices={
          <>
            {loadError && (
              <div className="flex items-center gap-2 px-4 pb-2">
                <p role="alert" className="error-text">{loadError}</p>
                <button type="button" className="btn btn-sm" onClick={() => scheduleHistory.current(true)}>Retry</button>
              </div>
            )}
            {actionError && <p role="alert" className="error-text px-4 pb-2">{actionError}</p>}
            {status && <p role="status" className="notice notice-info mx-4 mb-2">{status}</p>}
          </>
        }
        onSend={send}
        pending={shownPending}
        onRetry={retry}
        onRemovePending={(key) => setPending((current) => current.filter((p) => p.key !== key))}
        onMessageChanged={(message) =>
          setHistory((current) => ({
            messages: current.messages.map((m) => (m.id === message.id ? message : m)),
            truncated: current.truncated,
          }))
        }
      />

      {historyReady && detailsOpen && (
        <StudyGroupDetails
          conversationId={conversationId}
          details={details}
          me={me}
          onClose={() => setDetailsOpen(false)}
          onChanged={onChanged}
          onLeft={() => leave("You left the group chat.")}
          onMemberClick={(member) => {
            setDetailsOpen(false);
            setProfile({ userId: member.user_id });
          }}
        />
      )}
      {historyReady && profileMember && (
        <BuddyProfile
          key={`${profileMember.user_id}:${profileMatch?.id ?? ""}`}
          matchId={profileMatch?.id}
          name={profileMember.first_name}
          look={lookOf(profileMember.user_id)}
          flair={flair[profileMember.user_id]}
          course={profileMatch ? profileMatch.course : chat.course}
          onClose={() => setProfile(null)}
          onBlock={() => {
            setProfile(null);
            setBlockTarget(profileMember);
          }}
          onReport={profile?.message ? () => {
            setReportMessage(profile.message ?? null);
            setProfile(null);
          } : undefined}
        />
      )}
      {planning && (
        <PlanSession
          conversationId={conversationId}
          initialTopic={planning.topic}
          before={planning.before}
          onClose={() => setPlanning(null)}
          onPlanned={() => {
            setPlanning(null);
            setSessionRevision((n) => n + 1);
            scheduleHistory.current(true);
          }}
        />
      )}
      {historyReady && blockTarget && (
        <ConfirmDialog
          title={`Block ${blockTarget.first_name}?`}
          confirmLabel="Block"
          danger
          onCancel={() => { if (!blocking) setBlockTarget(null); }}
          onConfirm={() => { if (!blocking) void blockPeer(blockTarget); }}
        >
          You'll leave every group chat you share with {blockTarget.first_name}. Your pair chats with them will end
          and you won't be paired with them again unless you unblock them in Manage account.
        </ConfirmDialog>
      )}
      {historyReady && reportMessage && (
        <StudyGroupReport
          conversationId={conversationId}
          messageId={reportMessage.id}
          messageBody={messageSummary(reportMessage)}
          senderName={senderName(reportMessage.sender)}
          onClose={() => setReportMessage(null)}
          onReported={(blocked) => {
            if (!mounted.current) return;
            setReportMessage(null);
            if (blocked) {
              const notice = "Your report was sent and this classmate was blocked.";
              accessLostNotice.current = notice;
              onNotice(notice);
              scheduleHistory.current(true, true);
              void onChanged();
            } else setStatus("Your report was sent to the Cohort team.");
          }}
        />
      )}
    </>
  );
}

// The top of a chat's history, like Discord's: who it's with, how you met, and the safety tip. Shown once the
// oldest message is loaded, so it scrolls away with the history above it.
function ChatIntro({
  chat,
  name,
  look,
  flair,
  color,
  members,
}: {
  chat: StudyConversation;
  name: string;
  look: AvatarLook | undefined;
  flair: Flair | undefined;
  color: string | undefined;
  members: number;
}) {
  const since = new Date(chat.created_at).toLocaleDateString(undefined, { month: "long", day: "numeric" });
  return (
    <div className="chat-intro looks-live" style={color ? ({ "--c": color } as CSSProperties) : undefined}>
      {chat.kind === "pair" ? (
        <Framed frame={flair?.frame}>
          <Avatar name={name} look={look} size="xl" />
        </Framed>
      ) : (
        <span className="chat-group-tile is-xl" aria-hidden="true"><IconUsers size={30} /></span>
      )}
      <p className="chat-intro-name">
        {chat.kind === "pair" ? <FlairName name={name} flair={flair} /> : name}
      </p>
      <p className="chat-intro-text">
        {chat.kind === "group"
          ? `The start of ${name}, a group chat in ${chat.course} with ${members} ${members === 1 ? "member" : "members"}.`
          : chat.course === null
            ? `You and ${name} are friends on Cohort.`
            : `You and ${name} matched in ${chat.course} on ${since}.`}
      </p>
      <p className="chat-intro-tip">
        <IconLock size={14} />
        Meet somewhere public on campus, and don't share personal details until you're comfortable.
      </p>
    </div>
  );
}

export default StudyChatThread;
