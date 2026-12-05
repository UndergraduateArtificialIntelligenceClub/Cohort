import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { closeNotifications } from "../lib/notifications";
import {
  MAX_MESSAGE,
  blockGroupMember,
  loadConversations,
  loadGroupDetails,
  loadMessages,
  markRead,
  sendMessage,
  subscribeStudyMessages,
  type StudyConversation,
  type StudyGroupDetails as GroupDetails,
  type StudyGroupJoinMarker,
  type StudyGroupMember,
  type StudyMatch,
  type StudyMessage,
} from "../lib/studyBuddy";
import Avatar from "./Avatar";
import BuddyProfile from "./BuddyProfile";
import ConfirmDialog from "./ConfirmDialog";
import { IconChevronLeft, IconMore, IconSend, IconUsers } from "./Icons";
import PairStudyChatHeader from "./PairStudyChatHeader";
import { StudyGroupDetails } from "./StudyGroupDetails";
import { StudyGroupReport } from "./StudyGroupReport";

const RUN_GAP_MS = 10 * 60 * 1000;
const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const EMPTY_JOIN_MARKERS: StudyGroupJoinMarker[] = [];
const EMPTY_HISTORY: { messages: StudyMessage[]; truncated: boolean } = { messages: [], truncated: false };

type TimelineRow = { type: "message"; message: StudyMessage } | { type: "join"; marker: StudyGroupJoinMarker };

type Props = {
  chat: StudyConversation;
  me: string;
  matches: StudyMatch[];
  stateRevision: number;
  onChanged: () => Promise<void>;
  onLeave: (notice: string) => void;
  onNotice: (notice: string) => void;
  onBack?: () => void;
};

function messageTime(timestamp: string) {
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

function timelineRows(messages: StudyMessage[], markers: StudyGroupJoinMarker[], truncated: boolean): TimelineRow[] {
  const oldest = messages[0];
  const visibleMarkers = truncated && oldest ? markers.filter((marker) => marker.after_position >= oldest.position - 1) : markers;
  const rows: TimelineRow[] = [];
  let nextMarker = 0;
  for (const message of messages) {
    while (nextMarker < visibleMarkers.length && visibleMarkers[nextMarker].after_position < message.position) {
      rows.push({ type: "join", marker: visibleMarkers[nextMarker++] });
    }
    rows.push({ type: "message", message });
  }
  for (const marker of visibleMarkers.slice(nextMarker)) rows.push({ type: "join", marker });
  return rows;
}

function StudyChatThread({ chat, me, matches, stateRevision, onChanged, onLeave, onNotice, onBack }: Props) {
  const { conversation_id: conversationId, kind, match_id: matchId } = chat;
  const [{ messages, truncated }, setHistory] = useState(EMPTY_HISTORY);
  const [details, setDetails] = useState<GroupDetails | null>(null);
  const [historyReady, setHistoryReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [status, setStatus] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [pairProfileOpen, setPairProfileOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [profile, setProfile] = useState<{ userId: string; message?: StudyMessage } | null>(null);
  const [reportMessage, setReportMessage] = useState<StudyMessage | null>(null);
  const [blockTarget, setBlockTarget] = useState<StudyGroupMember | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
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

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const leave = (message: string) => {
    if (mounted.current) onLeave(message);
  };
  const accessLost = useEffectEvent(() => {
    if (!mounted.current) return;
    const fallback = kind === "pair" ? `Your chat with ${chat.label} in ${chat.course} has ended.` : "This group is no longer available.";
    onLeave(accessLostNotice.current || fallback);
  });

  useEffect(() => {
    let active = true;
    let running = false;
    let pending = false;
    let verify = false;
    let authorized = false;
    let subscribed = false;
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
                setDraft("");
                setProfile(null);
                setReportMessage(null);
                setBlockTarget(null);
                setDetailsOpen(false);
              }
              joinTime = membership.joined_at;
              accessLostNotice.current = "";
              nextDetails = group;
            } else {
              const conversations = await loadConversations();
              if (!active) return;
              if (!conversations.some((conversation) => conversation.conversation_id === conversationId)) {
                endAccess();
                return;
              }
            }
          }

          const page = await loadMessages(conversationId, { after: lastPosition });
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

    scheduleHistory.current = schedule;
    schedule(true);
    const unsubscribe = subscribeStudyMessages(conversationId, () => schedule(), () => {
      schedule(true, subscribed);
      subscribed = true;
    });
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
  const rows = timelineRows(messages, joinMarkers, truncated);
  const latestMessageId = messages.at(-1)?.id ?? null;
  const acknowledgeLatest = useCallback(() => {
    const list = listRef.current;
    if (!historyReady || !list || document.visibilityState !== "visible") return;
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
  }, [conversationId, historyReady, kind, latestMessageId, matchId]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!historyReady || !list) return;
    if (scrollFromBottomBeforeOlder.current !== null) {
      list.scrollTop = list.scrollHeight - scrollFromBottomBeforeOlder.current;
      scrollFromBottomBeforeOlder.current = null;
    } else if (scrollTopBeforeVerification.current !== null) {
      list.scrollTop = scrollTopBeforeVerification.current;
      scrollTopBeforeVerification.current = null;
    } else if (stickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [historyReady, joinMarkers, messages]);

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
    if (list) stickToBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
    acknowledgeLatest();
  }

  // Only the newest messages load when a chat opens; this adds the page before the oldest one shown
  async function showOlder() {
    const oldest = messages[0];
    if (!oldest || loadingOlder) return;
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
      if (mounted.current) setLoadingOlder(false);
    }
  }

  const canSend = chat.kind === "pair" ? chat.can_send : Boolean(details?.can_send);
  async function send(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body || !canSend || !historyReady || sending) return;
    setSending(true);
    setDraft("");
    setActionError("");
    try {
      await sendMessage(conversationId, body);
      stickToBottom.current = true;
      scheduleHistory.current();
    } catch (e) {
      setDraft((current) => current || body);
      setActionError(errorText(e, "Couldn't send."));
      scheduleHistory.current(true);
    } finally {
      setSending(false);
    }
  }

  function peerMatch(userId: string) {
    const peers = matches.filter((match) => match.user_a === userId || match.user_b === userId);
    return peers.find((match) => match.course === chat.course) ?? peers[0];
  }

  function senderName(userId: string) {
    if (chat.kind === "pair") return chat.label;
    const member = details?.members.find((candidate) => candidate.user_id === userId);
    if (member) return member.first_name;
    const match = peerMatch(userId);
    if (!match) return "Classmate";
    return match.user_a === userId ? match.user_a_name : match.user_b_name;
  }

  async function blockPeer(target: StudyGroupMember) {
    setBlocking(true);
    setActionError("");
    try {
      await blockGroupMember(conversationId, target.user_id);
      leave(`You blocked ${target.first_name} and left every study group you shared.`);
    } catch (e) {
      setActionError(errorText(e, "Couldn't block this classmate."));
      scheduleHistory.current(true);
    } finally {
      setBlocking(false);
      setBlockTarget(null);
    }
  }

  const groupName = details?.label ?? chat.label;
  const profileMember = details?.members.find((member) => member.user_id === profile?.userId);
  const profileMatch = profileMember && peerMatch(profileMember.user_id);

  return (
    <>
      {chat.kind === "pair" ? (
        <PairStudyChatHeader
          matchId={chat.match_id}
          name={chat.label}
          course={chat.course}
          onBack={onBack}
          onLeave={leave}
          profileOpen={historyReady && pairProfileOpen}
          setProfileOpen={setPairProfileOpen}
        />
      ) : (
        <div className={onBack ? "chat-top" : "flex items-center gap-2 border-b border-border px-4 py-3"}>
          {onBack && (
            <button type="button" className="icon-btn" aria-label="Back to inbox" onClick={onBack}>
              <IconChevronLeft size={22} />
            </button>
          )}
          <button
            type="button"
            className="chat-profile"
            aria-label={`Group details for ${groupName}`}
            onClick={() => setDetailsOpen(true)}
            disabled={!historyReady}
          >
            <span className="chat-row-icon"><IconUsers size={16} /></span>
            <span className="row-text">
              <span className="row-title">{groupName}</span>
              <span className="row-meta">{chat.course} · {details?.members.length ?? chat.member_count} {(details?.members.length ?? chat.member_count) === 1 ? "member" : "members"}</span>
            </span>
          </button>
          <button type="button" className="btn btn-quiet btn-sm mr-2" disabled={!historyReady} onClick={() => setDetailsOpen(true)}>
            Details
          </button>
        </div>
      )}

      <p className="border-b border-border bg-bg px-4 py-2 text-xs text-ink-3">
        Meet somewhere public on campus, and don't share personal details until you're comfortable.
      </p>

      <div ref={listRef} onScroll={scrollMessages} role="log" aria-label="Messages" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
        {!historyReady && !loadError && <p className="muted m-auto text-xs">Loading messages.</p>}
        {historyReady && truncated && (
          <button type="button" className="btn btn-quiet btn-sm shrink-0 self-center" disabled={loadingOlder} onClick={() => void showOlder()}>
            {loadingOlder ? "Loading older messages." : "Show older messages"}
          </button>
        )}
        {historyReady && rows.length === 0 && (
          <p className="muted m-auto text-center text-xs">
            {canSend ? "No messages yet. Say hi and suggest a time and place to study." : "No messages yet."}
          </p>
        )}
        {historyReady && rows.map((row, index) => {
          if (row.type === "join") return (
            <p key={`join-${row.marker.membership_id}`} className="muted shrink-0 py-0.5 text-center text-xs">
              {row.marker.is_me ? "You" : row.marker.first_name} joined the group
            </p>
          );

          const { message } = row;
          const key = `message-${message.id}`;
          const sender = senderName(message.sender);
          const previousRow = rows[index - 1];
          const previous = previousRow?.type === "message" ? previousRow.message : undefined;
          const startsRun = !previous || previous.sender !== message.sender
            || Date.parse(message.created_at) - Date.parse(previous.created_at) > RUN_GAP_MS;
          const mine = message.sender === me;
          const activePeer = details?.members.some((member) => member.user_id === message.sender);
          const bubble = (
            <div key={key} className={mine ? "bubble mine" : "bubble"}>
              {chat.kind === "group" && !mine && startsRun && <span className="block text-xs font-semibold">{sender}</span>}
              {message.body}
              <time dateTime={message.created_at}>{messageTime(message.created_at)}</time>
            </div>
          );
          if (mine) return bubble;

          return (
            <div key={key} className={`msg-row${chat.kind === "group" ? " group-msg-row" : ""}`}>
              {startsRun && (chat.kind === "pair" || activePeer) ? (
                <button
                  type="button"
                  className="msg-avatar"
                  tabIndex={chat.kind === "pair" ? -1 : undefined}
                  aria-hidden={chat.kind === "pair" || undefined}
                  aria-label={`View ${sender}'s profile`}
                  title={`${sender}'s profile`}
                  onClick={() => {
                    if (chat.kind === "pair") setPairProfileOpen(true);
                    else setProfile({ userId: message.sender, message });
                  }}
                >
                  <Avatar name={sender} size="lg" />
                </button>
              ) : startsRun ? <Avatar name={sender} size="lg" /> : <span className="w-8 flex-none" />}
              {bubble}
              {chat.kind === "group" && (
                <button
                  type="button"
                  className="icon-btn group-message-action"
                  aria-label={`Report message from ${sender}`}
                  title="Report message"
                  onClick={() => setReportMessage(message)}
                >
                  <IconMore size={16} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {loadError && (
        <div className="flex items-center gap-2 px-4 pb-2">
          <p role="alert" className="error-text">{loadError}</p>
          <button type="button" className="btn btn-sm" onClick={() => scheduleHistory.current(true)}>Retry</button>
        </div>
      )}
      {actionError && <p role="alert" className="error-text px-4 pb-2">{actionError}</p>}
      {status && <p role="status" className="notice notice-info mx-4 mb-2">{status}</p>}

      {canSend ? (
        <form onSubmit={send} className="chat-bottom flex gap-2 border-t border-border px-4 py-3">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MAX_MESSAGE}
            placeholder={chat.kind === "pair" ? `Message ${chat.label}` : "Message the group"}
            aria-label="Message"
            className="input min-w-0 flex-1"
            disabled={!historyReady}
            autoFocus={chat.kind === "pair" && !onBack}
          />
          <button type="submit" disabled={!historyReady || sending || !draft.trim()} className="btn btn-primary">
            <IconSend />
            Send
          </button>
        </form>
      ) : (
        <p className="chat-bottom muted border-t border-border px-4 py-3 text-sm">
          {historyReady ? "Waiting for another member to join before you can send messages." : "Loading chat."}
        </p>
      )}

      {historyReady && detailsOpen && (
        <StudyGroupDetails
          conversationId={conversationId}
          details={details}
          me={me}
          onClose={() => setDetailsOpen(false)}
          onChanged={onChanged}
          onLeft={() => leave("You left the study group.")}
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
          course={profileMatch?.course ?? chat.course}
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
      {historyReady && blockTarget && (
        <ConfirmDialog
          title={`Block ${blockTarget.first_name}?`}
          confirmLabel="Block"
          danger
          onCancel={() => { if (!blocking) setBlockTarget(null); }}
          onConfirm={() => { if (!blocking) void blockPeer(blockTarget); }}
        >
          You'll leave every study group you share with {blockTarget.first_name}. Your pair chats with them will end
          and you won't be paired with them again unless you unblock them in Manage account.
        </ConfirmDialog>
      )}
      {historyReady && reportMessage && (
        <StudyGroupReport
          conversationId={conversationId}
          messageId={reportMessage.id}
          messageBody={reportMessage.body}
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

export default StudyChatThread;
