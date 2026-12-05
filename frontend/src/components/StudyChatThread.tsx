import { Fragment, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { closeNotifications } from "../lib/notifications";
import {
  MAX_LOADED_MESSAGES,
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
import BuddyProfile from "./BuddyProfile";
import ConfirmDialog from "./ConfirmDialog";
import { IconAlert, IconChevronLeft, IconFlag, IconMore, IconSend, IconUsers } from "./Icons";
import PairStudyChatHeader from "./PairStudyChatHeader";
import { StudyGroupDetails } from "./StudyGroupDetails";
import { StudyGroupReport } from "./StudyGroupReport";
import { Avatar, Button, EmptyState, FieldError, IconButton, Input, Notice, Spinner } from "./ui";

// One open chat on the Study buddy page: a buddy (pair) or a study group. It keeps the history in step with the
// database (only what this membership may read), marks it read once the newest message has been seen, and sends.
// Drawn like the rest of the page: a header, the messages in runs with a line between days, and the composer.

// Messages are grouped by sender: a run of messages from one person, with no pause this long, shares one avatar
// and one time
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

// "3:05 PM"
function clockTime(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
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

// What the log shows, in order: runs of messages from one sender (day is set on the first run of each day, for the
// line above it) and "Priya joined the group"
type Block =
  | { type: "run"; sender: string; mine: boolean; day: string | null; messages: StudyMessage[] }
  | { type: "join"; marker: StudyGroupJoinMarker };

function toBlocks(rows: TimelineRow[], me: string): Block[] {
  const blocks: Block[] = [];
  let previous: StudyMessage | undefined;
  for (const row of rows) {
    if (row.type === "join") {
      blocks.push(row);
      previous = undefined;
      continue;
    }
    const m = row.message;
    const last = blocks[blocks.length - 1];
    const newDay = !previous || new Date(previous.created_at).toDateString() !== new Date(m.created_at).toDateString();
    const sameRun =
      last?.type === "run" &&
      previous &&
      !newDay &&
      previous.sender === m.sender &&
      Date.parse(m.created_at) - Date.parse(previous.created_at) <= RUN_GAP_MS;
    if (sameRun) last.messages.push(m);
    else blocks.push({ type: "run", sender: m.sender, mine: m.sender === me, day: newDay ? dayLabel(m.created_at) : null, messages: [m] });
    previous = m;
  }
  return blocks;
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
  // The newest message that was there when the history first loaded (see the bubbles' is-new)
  const [settledId, setSettledId] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const scrollTopBeforeVerification = useRef<number | null>(null);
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

          const page = await loadMessages(conversationId, lastPosition);
          if (!active) return;
          if (verify) continue; // Membership may have changed while the history query was running.
          if (!authorized) setHistory(page);
          else if (page.messages.length) setHistory((current) => {
            const combined = [...current.messages, ...page.messages];
            return {
              messages: combined.slice(-MAX_LOADED_MESSAGES),
              truncated: current.truncated || page.truncated || combined.length > MAX_LOADED_MESSAGES,
            };
          });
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
    if (scrollTopBeforeVerification.current !== null) {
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
  const memberCount = details?.members.length ?? chat.member_count;
  // The other person in a buddy chat, for their avatar's color (the same in every course and on every device)
  const pairMatch = chat.kind === "pair" ? matches.find((match) => match.id === chat.match_id) : undefined;
  const partner = pairMatch && (pairMatch.user_a === me ? pairMatch.user_b : pairMatch.user_a);
  const blocks = toBlocks(rows, me);
  // Messages that arrive while the chat is open pop in; the ones there when it opened don't replay
  if (historyReady && settledId === null) setSettledId(latestMessageId ?? 0);

  return (
    <div className="chat-pane">
      {chat.kind === "pair" ? (
        <PairStudyChatHeader
          matchId={chat.match_id}
          name={chat.label}
          seed={partner}
          course={chat.course}
          onBack={onBack}
          onLeave={leave}
          profileOpen={historyReady && pairProfileOpen}
          setProfileOpen={setPairProfileOpen}
        />
      ) : (
        <div className="chat-head">
          {onBack && (
            <IconButton label="Back to your courses" onClick={onBack}>
              <IconChevronLeft size={22} />
            </IconButton>
          )}
          <button
            type="button"
            className="chat-profile"
            aria-label={`Group details for ${groupName}`}
            onClick={() => setDetailsOpen(true)}
            disabled={!historyReady}
          >
            <span className="chat-row-icon is-group">
              <IconUsers size={16} />
            </span>
            <span className="row-text">
              <span className="row-title">{groupName}</span>
              <span className="row-meta">
                {chat.course} · {memberCount} {memberCount === 1 ? "member" : "members"}
              </span>
            </span>
          </button>
          <IconButton
            label="Group details"
            title="Group details"
            className="chat-more"
            disabled={!historyReady}
            onClick={() => setDetailsOpen(true)}
          >
            <IconMore size={20} />
          </IconButton>
        </div>
      )}

      <div ref={listRef} onScroll={scrollMessages} role="log" aria-label="Messages" className="chat-log">
        <p className="chat-safety">Meet somewhere public on campus, and don't share personal details until you're comfortable.</p>

        {!historyReady && !loadError && (
          <div className="chat-hello" role="status">
            <Spinner />
            <span className="sr-only">Loading messages</span>
          </div>
        )}
        {/* Couldn't load: in the middle of the chat, where the messages would be */}
        {loadError && !historyReady && (
          <EmptyState
            tone="error"
            role="alert"
            className="chat-state"
            icon={<IconAlert size={24} />}
            title="Couldn't load messages"
            titleAs="p"
            text={loadError}
            actions={<Button onClick={() => scheduleHistory.current(true)}>Try again</Button>}
          />
        )}
        {historyReady && rows.length === 0 && (
          <div className="chat-hello">
            {chat.kind === "pair" ? (
              <Avatar name={chat.label} seed={partner} size="xl" />
            ) : (
              <span className="chat-row-icon is-group is-big">
                <IconUsers size={24} />
              </span>
            )}
            <p>
              {!canSend
                ? "No messages yet."
                : chat.kind === "pair"
                  ? `Say hi to ${chat.label} and suggest a time and place to study.`
                  : "Say hi and suggest a time and place to study."}
            </p>
          </div>
        )}

        {historyReady &&
          blocks.map((block) => {
            if (block.type === "join") {
              return (
                <p key={`join-${block.marker.membership_id}`} className="chat-day">
                  {block.marker.is_me ? "You" : block.marker.first_name} joined the group
                </p>
              );
            }
            const first = block.messages[0];
            const last = block.messages[block.messages.length - 1];
            const sender = senderName(block.sender);
            const activePeer = chat.kind === "pair" || details?.members.some((member) => member.user_id === block.sender);
            const seed = chat.kind === "pair" ? partner : block.sender;
            return (
              <Fragment key={first.id}>
                {block.day && <p className="chat-day">{block.day}</p>}
                <div className={`msg-run${block.mine ? " mine" : ""}${chat.kind === "group" ? " is-group" : ""}`}>
                  {/* In a buddy chat it's out of the tab order and hidden from screen readers: the header opens the same
                      profile. In a group it's how to reach each member's profile. */}
                  {!block.mine &&
                    (activePeer ? (
                      <button
                        type="button"
                        className="msg-avatar"
                        tabIndex={chat.kind === "pair" ? -1 : undefined}
                        aria-hidden={chat.kind === "pair" || undefined}
                        aria-label={`View ${sender}'s profile`}
                        title={`${sender}'s profile`}
                        onClick={() => {
                          if (chat.kind === "pair") setPairProfileOpen(true);
                          else setProfile({ userId: block.sender, message: last });
                        }}
                      >
                        <Avatar name={sender} seed={seed} size="lg" />
                      </button>
                    ) : (
                      <span className="msg-avatar">
                        <Avatar name={sender} seed={seed} size="lg" />
                      </span>
                    ))}
                  <div className="msg-stack">
                    {chat.kind === "group" && !block.mine && <span className="msg-sender">{sender}</span>}
                    {block.messages.map((m) => (
                      <div key={m.id} className="msg-line">
                        <div
                          title={`${dayLabel(m.created_at)}, ${clockTime(m.created_at)}`}
                          className={`bubble${settledId !== null && m.id > settledId ? " is-new" : ""}`}
                        >
                          {m.body}
                        </div>
                        {chat.kind === "group" && !block.mine && (
                          <IconButton
                            label={`Report message from ${sender}`}
                            title="Report message"
                            className="group-message-action"
                            onClick={() => setReportMessage(m)}
                          >
                            <IconFlag size={14} />
                          </IconButton>
                        )}
                      </div>
                    ))}
                    <time dateTime={last.created_at} className="msg-time">
                      <span className="sr-only">{block.mine ? "You" : sender}, </span>
                      {clockTime(last.created_at)}
                    </time>
                  </div>
                </div>
              </Fragment>
            );
          })}
      </div>

      {loadError && historyReady && (
        <Notice
          tone="error"
          role="alert"
          className="chat-error"
          action={
            <Button size="sm" onClick={() => scheduleHistory.current(true)}>
              Retry
            </Button>
          }
        >
          {loadError}
        </Notice>
      )}
      {actionError && <FieldError className="chat-error">{actionError}</FieldError>}
      {status && (
        <Notice tone="info" role="status" className="chat-error" onClose={() => setStatus("")} closeLabel="Close">
          {status}
        </Notice>
      )}

      {canSend ? (
        <form onSubmit={send} className="composer">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MAX_MESSAGE}
            placeholder={chat.kind === "pair" ? `Message ${chat.label}` : "Message the group"}
            aria-label="Message"
            className="composer-input"
            disabled={!historyReady}
            autoFocus={chat.kind === "pair" && !onBack}
          />
          <Button
            type="submit"
            variant="primary"
            className="send-btn"
            aria-label="Send"
            title="Send"
            disabled={!historyReady || sending || !draft.trim()}
          >
            <IconSend size={18} />
          </Button>
        </form>
      ) : (
        <p className="composer composer-waiting">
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
          seed={profileMember.user_id}
          course={profileMatch?.course ?? chat.course}
          onClose={() => setProfile(null)}
          onBlock={() => {
            setProfile(null);
            setBlockTarget(profileMember);
          }}
          onReport={
            profile?.message
              ? () => {
                  setReportMessage(profile.message ?? null);
                  setProfile(null);
                }
              : undefined
          }
        />
      )}
      {historyReady && blockTarget && (
        <ConfirmDialog
          title={`Block ${blockTarget.first_name}?`}
          confirmLabel="Block"
          danger
          busy={blocking}
          onCancel={() => {
            if (!blocking) setBlockTarget(null);
          }}
          onConfirm={() => {
            if (!blocking) void blockPeer(blockTarget);
          }}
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
          senderId={reportMessage.sender}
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
    </div>
  );
}

export default StudyChatThread;
