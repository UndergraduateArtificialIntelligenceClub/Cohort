import { memo, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { AvatarLook } from "../lib/avatar";
import { draftFor, hasDraft } from "../lib/chatDrafts";
import { ALL, FRIENDS, type Inbox, type InboxSection, type SpaceKey } from "../lib/classmatesInbox";
import type { FriendRequests } from "../lib/friends";
import { isFriendChat } from "../lib/friends";
import { oneLine } from "../lib/messageText";
import {
  MAX_BUDDIES_PER_COURSE,
  MAX_NEW_PER_DAY,
  REQUEST_DAYS,
  type StudyConversation,
  type StudyGroupInvite,
} from "../lib/studyBuddy";
import Avatar from "./Avatar";
import ClassmatesRail from "./ClassmatesRail";
import { IconPin, IconPlus, IconQr, IconSearch, IconUsers, IconX } from "./Icons";
import { SkeletonChats } from "./Skeleton";

// The middle of Classmates: the picked space's title and what you can do there (find a buddy in a course, add a
// friend), a search over every chat, then its chats in sections (lib/classmatesInbox.ts). On phones the spaces
// are a row of chips in here, and the page scrolls; on computers this column scrolls on its own, beside the rail
// and the open chat.

type Props = {
  layout: "column" | "row";
  inbox: Inbox;
  sections: InboxSection[];
  space: SpaceKey;
  onPickSpace: (space: SpaceKey) => void;
  colorOf: (course: string) => string | undefined;
  query: string;
  onQuery: (query: string) => void;
  // My courses and chats have loaded
  loaded: boolean;
  // The open chat or invitation, to highlight its row
  openChat: number | null;
  openInvite: number | null;
  avatars: Record<number, AvatarLook>;
  friendRequests: FriendRequests;
  pins: Set<number>;
  onOpenChat: (conversationId: number) => void;
  onOpenInvite: (invite: StudyGroupInvite) => void;
  // Course actions. busyCourse: one is running (finding or stopping), which holds the others too.
  busyCourse: string | null;
  canFind: boolean;
  onFind: (course: string) => void;
  onStopSearching: (course: string) => void;
  onCreateGroup: (course: string) => void;
  creatingIn: string | null;
  onAddFriend: () => void;
  // Errors, notices and one-off prompts, above the list
  notices: ReactNode;
};

const tint = (color: string | undefined) => (color ? ({ "--c": color } as CSSProperties) : undefined);

function shortDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// "3:05 PM" today, "Tue" this past week, then "Dec 3"
function listTime(timestamp: string) {
  const date = new Date(timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  const days = (now.getTime() - date.getTime()) / 86_400_000;
  if (days < 6) return date.toLocaleDateString(undefined, { weekday: "short" });
  return shortDate(timestamp);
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

export default function ClassmatesInbox(props: Props) {
  const { layout, inbox, sections, space, query, onQuery, loaded, notices } = props;
  const searching = query.trim() !== "";
  const title = space === ALL ? "All chats" : space === FRIENDS ? "Friends" : space;
  // Rows say which course a chat is in, except inside that course's own space
  const showCourse = searching || space === ALL || space === FRIENDS;
  const empty = sections.length === 0;

  return (
    <section className={`inbox is-${layout}`} aria-labelledby="inbox-title">
      <header className="inbox-head">
        <div className="min-w-0">
          <h1 className="inbox-eyebrow">Classmates</h1>
          <h2 id="inbox-title" className="inbox-title">{title}</h2>
        </div>
        {layout === "row" && (
          <button type="button" className="btn btn-sm" onClick={props.onAddFriend}>
            <IconQr size={16} />
            Add a friend
          </button>
        )}
      </header>

      {layout === "row" && (
        <div className="inbox-rail">
          <ClassmatesRail
            inbox={inbox}
            space={space}
            onPick={props.onPickSpace}
            colorOf={props.colorOf}
            onAddFriend={props.onAddFriend}
            layout="row"
          />
        </div>
      )}

      <div className="inbox-search">
        <IconSearch size={16} className="inbox-search-icon" />
        <input
          type="search"
          className="input"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              onQuery("");
            }
          }}
          placeholder="Search chats by name or course"
          aria-label="Search chats"
          enterKeyHint="search"
        />
        {query && (
          <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => onQuery("")}>
            <IconX size={14} />
          </button>
        )}
      </div>

      <div className="inbox-scroll">
        {notices}
        {!searching && loaded && <SpaceCard {...props} />}
        {!loaded && <SkeletonChats label="Loading your chats." rows={5} />}

        {loaded &&
          sections.map((section) => (
            <section key={section.key} className="inbox-section" aria-labelledby={`inbox-${section.key}`}>
              <h3 id={`inbox-${section.key}`} className="inbox-section-title">
                {section.title}
                <span className="inbox-section-count">{section.items.length}</span>
              </h3>
              <ul className="inbox-rows">
                {section.items.map((item) =>
                  item.kind === "invite" ? (
                    <InviteRow
                      key={`invite-${item.invite.invite_id}`}
                      invite={item.invite}
                      current={props.openInvite === item.invite.invite_id}
                      color={props.colorOf(item.invite.course)}
                      onOpen={props.onOpenInvite}
                    />
                  ) : (
                    <ChatRow
                      key={item.chat.conversation_id}
                      chat={item.chat}
                      current={props.openChat === item.chat.conversation_id}
                      look={item.chat.kind === "pair" ? props.avatars[item.chat.match_id] : undefined}
                      color={item.chat.course ? props.colorOf(item.chat.course) : undefined}
                      showCourse={showCourse}
                      pinned={props.pins.has(item.chat.conversation_id)}
                      askedMe={item.chat.kind === "pair" && props.friendRequests[item.chat.match_id] === "received"}
                      draft={props.openChat !== item.chat.conversation_id && hasDraft(item.chat.conversation_id)}
                      onOpen={props.onOpenChat}
                    />
                  ),
                )}
              </ul>
            </section>
          ))}

        {loaded && searching && empty && <p className="inbox-empty">No chats match “{query.trim()}”.</p>}
        {loaded && !searching && empty && space !== ALL && space !== FRIENDS && (
          <p className="inbox-empty">No chats in {space} yet.</p>
        )}
      </div>
    </section>
  );
}

// What the picked space is for, above its chats: a course's buddies and searching, Friends' invite link, or for
// someone with no chats yet, a way to start in each course
function SpaceCard({
  inbox,
  space,
  sections,
  colorOf,
  busyCourse,
  canFind,
  onFind,
  onStopSearching,
  onCreateGroup,
  creatingIn,
  onAddFriend,
  onPickSpace,
}: Props) {
  if (space === FRIENDS) {
    return (
      <div className="space-card is-friends">
        <p className="space-card-lead">
          Friends stay after the term ends. Add them with your invite link or QR code. Chats from courses that are over
          move here too.
        </p>
        <button type="button" className="btn btn-primary btn-sm" onClick={onAddFriend}>
          <IconQr size={16} />
          Add a friend
        </button>
      </div>
    );
  }

  if (space === ALL) {
    // People already chatting know where things are; the course tiles are on the rail
    if (sections.length > 0) return <Searching inbox={inbox} busyCourse={busyCourse} onStopSearching={onStopSearching} onPickSpace={onPickSpace} />;
    if (inbox.courses.length === 0) {
      return (
        <div className="space-card">
          <p className="space-card-lead">
            No upcoming deadlines yet. <Link to="/upload" className="link">Upload a syllabus</Link> and your courses
            show up here, each with classmates to study with.
          </p>
        </div>
      );
    }
    return (
      <div className="space-card">
        <p className="space-card-title">Find your study people</p>
        <p className="space-card-lead">
          Get paired with a classmate who's also looking. Only your first name is shared.
        </p>
        <ul className="space-starts">
          {inbox.courses.map(({ course, searchingSince }) => (
            <li key={course} style={tint(colorOf(course))}>
              <span className="dot" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium">{course}</span>
              {searchingSince ? (
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => onPickSpace(course)}>
                  Looking…
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyCourse !== null || !canFind}
                  onClick={() => onFind(course)}
                >
                  {busyCourse === course ? <span className="spinner" aria-hidden="true" /> : <IconPlus size={14} />}
                  Find a buddy
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const info = inbox.courses.find((c) => c.course === space);
  if (!info) return null;
  const full = info.buddies >= MAX_BUDDIES_PER_COURSE;
  const busy = busyCourse !== null;
  return (
    <div className="space-card is-course" style={tint(colorOf(space))}>
      <div className="space-card-row">
        <div className="min-w-0">
          <p className="space-card-stat">
            <strong>{info.buddies}</strong> of {MAX_BUDDIES_PER_COURSE} study buddies
            {info.groups > 0 && ` · ${info.groups} group chat${info.groups === 1 ? "" : "s"}`}
          </p>
          <span className="space-meter" aria-hidden="true">
            {Array.from({ length: MAX_BUDDIES_PER_COURSE }, (_, i) => (
              <span key={i} className={i < info.buddies ? "is-on" : undefined} />
            ))}
          </span>
        </div>
        {/* A group needs at least 2 buddies from the course to invite */}
        {info.buddies >= 2 && (
          <button
            type="button"
            className="btn btn-sm"
            aria-current={creatingIn === space || undefined}
            onClick={() => onCreateGroup(space)}
          >
            <IconUsers size={14} />
            New group chat
          </button>
        )}
      </div>

      {info.searchingSince ? (
        <div className="space-searching" role="status">
          <span className="searching-pulse" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            <span className="font-medium">Looking for a classmate</span>
            <span className="space-card-fine">
              Since {shortDate(info.searchingSince)}. You'll be paired as soon as one joins. We stop after {REQUEST_DAYS} days.
            </span>
          </p>
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => onStopSearching(space)}>
            {busyCourse === space ? <span className="spinner" aria-hidden="true" /> : <IconX size={14} />}
            Stop
          </button>
        </div>
      ) : full ? (
        <p className="space-card-fine">{MAX_BUDDIES_PER_COURSE} buddies is the most. Unmatch one to find someone new.</p>
      ) : (
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={busy || !canFind}
          onClick={() => onFind(space)}
        >
          {busyCourse === space ? <span className="spinner" aria-hidden="true" /> : <IconPlus size={16} />}
          {busyCourse === space ? "Searching…" : info.buddies ? "Find another buddy" : "Find a buddy"}
        </button>
      )}
      <p className="space-card-fine">
        Up to {MAX_BUDDIES_PER_COURSE} per course, {MAX_NEW_PER_DAY} new a day. Only your first name is shared.
      </p>
    </div>
  );
}

// Courses I'm still looking for a buddy in, at the top of All, so a search that's running is never out of sight
function Searching({
  inbox,
  busyCourse,
  onStopSearching,
  onPickSpace,
}: Pick<Props, "inbox" | "busyCourse" | "onStopSearching" | "onPickSpace">) {
  const looking = inbox.courses.filter((course) => course.searchingSince !== null);
  if (looking.length === 0) return null;
  return (
    <ul className="inbox-searching" aria-label="Looking for a buddy">
      {looking.map(({ course }) => (
        <li key={course}>
          <span className="searching-pulse" aria-hidden="true" />
          <button type="button" className="inbox-searching-name" onClick={() => onPickSpace(course)}>
            Looking for a buddy in <strong>{course}</strong>
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Stop looking in ${course}`}
            title="Stop looking"
            disabled={busyCourse !== null}
            onClick={() => onStopSearching(course)}
          >
            <IconX size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}

type RowProps = {
  chat: StudyConversation;
  current: boolean;
  look: AvatarLook | undefined;
  color: string | undefined;
  showCourse: boolean;
  pinned: boolean;
  // They pressed Add as friend: said in the list too, so it's seen without opening the chat
  askedMe: boolean;
  // Something typed here and not sent (lib/chatDrafts.ts)
  draft: boolean;
  onOpen: (conversationId: number) => void;
};

// One chat in the list. Memo: the list redraws on every new message, and most rows haven't changed.
const ChatRow = memo(function ChatRow({ chat, current, look, color, showCourse, pinned, askedMe, draft, onOpen }: RowProps) {
  const time = chat.last_at ?? chat.created_at;
  const preview = askedMe ? "Wants to add you as a friend" : previewText(chat);
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(chat.conversation_id)}
        aria-current={current || undefined}
        className={`inbox-row${chat.unread ? " is-unread" : ""}`}
        style={tint(color)}
      >
        {chat.kind === "group" ? (
          <span className="inbox-group-tile" aria-hidden="true">
            <IconUsers size={18} />
          </span>
        ) : (
          <Avatar name={chat.label} look={look} size="lg" />
        )}
        <span className="inbox-row-text">
          <span className="inbox-row-top">
            <span className="inbox-row-name">{chat.label}</span>
            {pinned && <IconPin size={12} className="inbox-row-pin" />}
            <time dateTime={time} className="inbox-row-time">{listTime(time)}</time>
          </span>
          <span className="inbox-row-bottom">
            {showCourse && (
              <span className="inbox-row-course">{chat.course === null ? "Friend" : chat.course}</span>
            )}
            <span className={`inbox-row-preview${askedMe ? " is-ask" : ""}`}>
              {draft ? (
                <>
                  <span className="inbox-row-draft">Draft:</span> {oneLine(draftFor(chat.conversation_id))}
                </>
              ) : (
                preview
              )}
            </span>
            {chat.unread && <span className="unread-dot"><span className="sr-only">Unread</span></span>}
          </span>
        </span>
      </button>
    </li>
  );
});

function InviteRow({
  invite,
  current,
  color,
  onOpen,
}: {
  invite: StudyGroupInvite;
  current: boolean;
  color: string | undefined;
  onOpen: (invite: StudyGroupInvite) => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(invite)}
        aria-current={current || undefined}
        className="inbox-row is-unread is-invite"
        style={tint(color)}
      >
        <span className="inbox-group-tile" aria-hidden="true">
          <IconUsers size={18} />
        </span>
        <span className="inbox-row-text">
          <span className="inbox-row-top">
            <span className="inbox-row-name">{invite.label}</span>
          </span>
          <span className="inbox-row-bottom">
            <span className="inbox-row-course">{invite.course}</span>
            <span className="inbox-row-preview">Invited by {invite.inviter_name}</span>
            <span className="unread-dot"><span className="sr-only">New</span></span>
          </span>
        </span>
      </button>
    </li>
  );
}
