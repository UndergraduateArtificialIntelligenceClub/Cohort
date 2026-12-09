import type { StudyConversation, StudyGroupInvite, StudyRequest } from "./studyBuddy";

// How the Classmates inbox is sorted into spaces, like Discord's servers: All, one per current course, and
// Friends. Pure rules with no UI; pages/StudyBuddy.tsx loads the data and components/ClassmatesInbox.tsx and
// ClassmatesRail.tsx draw it.
//
// A course is current while I have an upcoming deadline in it or I'm searching for a buddy there. Once it's over,
// its chats and invitations move to Friends, where they stay open. Friend chats (course NULL, lib/friends.ts) are
// always in Friends. While my courses are loading, or couldn't load, nothing counts as over, so nothing jumps to
// Friends by mistake.

export const ALL = "all";
export const FRIENDS = "friends";
// ALL, FRIENDS, or a course code. Course codes are stored upper case ("CMPUT 174", lib/courses.ts), so they never
// clash with the two lower case keys.
export type SpaceKey = string;

export type InboxData = {
  chats: StudyConversation[];
  invites: StudyGroupInvite[];
  requests: StudyRequest[];
  // My courses with an upcoming deadline. null while loading.
  myCourses: string[] | null;
  coursesFailed: boolean;
  pins: Set<number>;
};

export type CourseSpace = {
  course: string;
  // Chats and invitations with something new
  unread: number;
  buddies: number;
  // Since when I've been looking for a buddy here, if I am
  searchingSince: string | null;
};

export type InboxItem =
  | { kind: "invite"; invite: StudyGroupInvite }
  | { kind: "chat"; chat: StudyConversation };

export type InboxSection = {
  key: string;
  title: string;
  items: InboxItem[];
};

export type Inbox = {
  courses: CourseSpace[];
  friendsUnread: number;
  allUnread: number;
  // Friend chats, and chats in courses that are over
  inFriends: (chat: StudyConversation) => boolean;
  // Group invitations in courses that are over
  friendInvites: StudyGroupInvite[];
  hasFriends: boolean;
};

const activity = (chat: StudyConversation) => Date.parse(chat.last_at ?? chat.created_at);
// Newest first, like every messaging app
const byActivity = (a: StudyConversation, b: StudyConversation) => activity(b) - activity(a);

export function buildInbox({ chats, invites, requests, myCourses, coursesFailed }: Omit<InboxData, "pins">): Inbox {
  const coursesKnown = myCourses !== null && !coursesFailed;
  const current = new Set(myCourses ?? []);
  for (const request of requests) current.add(request.course);
  const over = (course: string) => coursesKnown && !current.has(course);
  const inFriends = (chat: StudyConversation) => chat.course === null || over(chat.course);

  const courseNames = new Set<string>([...(myCourses ?? []), ...requests.map((request) => request.course)]);
  for (const chat of chats) if (chat.course !== null) courseNames.add(chat.course);
  for (const invite of invites) courseNames.add(invite.course);

  // In name order, so the rail doesn't shuffle under your mouse as messages come in
  const courses = [...courseNames]
    .filter((course) => !over(course))
    .sort((a, b) => a.localeCompare(b))
    .map((course): CourseSpace => {
      const inCourse = chats.filter((chat) => chat.course === course);
      return {
        course,
        unread: inCourse.filter((chat) => chat.unread).length + invites.filter((invite) => invite.course === course).length,
        buddies: inCourse.filter((chat) => chat.kind === "pair").length,
        searchingSince: requests.find((request) => request.course === course)?.created_at ?? null,
      };
    });

  const friendInvites = invites.filter((invite) => over(invite.course));
  const friendChats = chats.filter(inFriends);
  const friendsUnread = friendChats.filter((chat) => chat.unread).length + friendInvites.length;
  return {
    courses,
    friendsUnread,
    allUnread: chats.filter((chat) => chat.unread).length + invites.length,
    inFriends,
    friendInvites,
    hasFriends: friendChats.length > 0 || friendInvites.length > 0,
  };
}

// What a chat is found by in the search box: its name (a buddy's first name or a group's name) and its course
export function matchesSearch(chat: StudyConversation, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  const squash = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, "");
  return (
    chat.label.toLocaleLowerCase().includes(needle) ||
    (chat.course !== null && squash(chat.course).includes(squash(needle)))
  );
}

// The sections a space shows, in order. A search looks through every space at once.
export function sectionsFor(
  inbox: Inbox,
  { chats, invites, pins }: Pick<InboxData, "chats" | "invites" | "pins">,
  space: SpaceKey,
  query: string,
): InboxSection[] {
  const asChats = (list: StudyConversation[]): InboxItem[] => list.map((chat) => ({ kind: "chat", chat }));
  const asInvites = (list: StudyGroupInvite[]): InboxItem[] => list.map((invite) => ({ kind: "invite", invite }));
  const sorted = [...chats].sort(byActivity);

  if (query.trim()) {
    return [{ key: "results", title: "Results", items: asChats(sorted.filter((chat) => matchesSearch(chat, query))) }];
  }

  const inSpace = (chat: StudyConversation) =>
    space === ALL || (space === FRIENDS ? inbox.inFriends(chat) : chat.course === space && !inbox.inFriends(chat));
  const shown = sorted.filter(inSpace);
  const pinned = shown.filter((chat) => pins.has(chat.conversation_id));
  const rest = shown.filter((chat) => !pins.has(chat.conversation_id));
  const spaceInvites =
    space === ALL ? invites : space === FRIENDS ? inbox.friendInvites : invites.filter((invite) => invite.course === space);

  const sections: InboxSection[] = [
    { key: "invites", title: "Invitations", items: asInvites(spaceInvites) },
    { key: "pinned", title: "Pinned", items: asChats(pinned) },
  ];
  if (space === ALL || space === FRIENDS) {
    sections.push({ key: "recent", title: pinned.length ? "Everything else" : "Recent", items: asChats(rest) });
  } else {
    sections.push(
      { key: "groups", title: "Group chats", items: asChats(rest.filter((chat) => chat.kind === "group")) },
      { key: "buddies", title: "Study buddies", items: asChats(rest.filter((chat) => chat.kind === "pair")) },
    );
  }
  return sections.filter((section) => section.items.length > 0);
}

// The chats in the order the list shows them, for moving up and down the list from the keyboard
export function chatOrder(sections: InboxSection[]): number[] {
  return sections.flatMap((section) =>
    section.items.flatMap((item) => (item.kind === "chat" ? [item.chat.conversation_id] : [])),
  );
}

// The space a chat lives in when opened from outside the list (a push, a link), so the list can show it
export function spaceOf(inbox: Inbox, chat: StudyConversation): SpaceKey {
  return inbox.inFriends(chat) || chat.course === null ? FRIENDS : chat.course;
}

// "CMPUT 174" → { subject: "CMPUT", number: "174" }, for the rail's course tiles. A course without a number
// (an unusual code someone typed in) shows its first letters instead.
export function courseParts(course: string): { subject: string; number: string } {
  const match = /^(.*?)\s*(\d[\dA-Z]*)$/.exec(course.trim());
  if (match && match[1]) return { subject: match[1], number: match[2] };
  return { subject: "", number: course.slice(0, 4) };
}

// Words every unnamed group has ("CMPUT 274 study group") or that say nothing about it
const FILLER = new Set(["study", "group", "groups", "chat", "the", "a", "an", "and", "of", "for"]);
const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

function graphemes(text: string): string[] {
  if (typeof Intl.Segmenter !== "function") return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment);
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// What a group chat's tile shows, so each group has its own mark instead of the same icon: the first emoji in its
// name ("Midterm grind 💀" → 💀), else the first letters of its first two real words ("Yippidy Yappidy Larpidy" →
// "YY"), leaving out the course code and filler words. null for an unnamed group ("CMPUT 274 study group"), which
// shows the group icon.
export function groupMark(name: string, course: string | null): string | null {
  const emoji = graphemes(name).find((part) => PICTOGRAPH.test(part));
  if (emoji) return emoji;
  let rest = name;
  if (course) {
    const { subject, number } = courseParts(course);
    rest = rest.replace(new RegExp(`${escapeRegExp(subject)}\\s*${escapeRegExp(number)}`, "iu"), " ");
  }
  const words = rest.split(/[^\p{L}\p{N}]+/u).filter((word) => word && !FILLER.has(word.toLocaleLowerCase()));
  if (words.length === 0) return null;
  return words
    .slice(0, 2)
    .map((word) => graphemes(word)[0].toLocaleUpperCase())
    .join("");
}

export const isEmojiMark = (mark: string) => PICTOGRAPH.test(mark);
