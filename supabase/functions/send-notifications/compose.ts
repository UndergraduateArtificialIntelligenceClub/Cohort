// Turns a row from claim_due_notifications
// into the notification people see. No Deno or network here, so it's easy to test.
// frontend/public/sw.js reads the same fields when the push arrives.

export type DueDeadline = {
  course: string | null; // null for a personal item. Those only ever come in tomorrow, never heads_up
  title: string;
  date: string; // "YYYY-MM-DD"
  // "23:59:00": when it's due, or when an exam starts. null when the syllabus didn't say.
  // Can be missing if this function is deployed before 20261124120000_due_times.sql has run.
  time?: string | null;
  category: string;
  weight: number | null;
};

// The Sunday "your week" summary (pending_week_summaries in 20261203150000_more_notifications.sql)
export type WeekData = {
  due: number; // still to do, today (Sunday) to Saturday
  today: DueDeadline[];
  biggest: DueDeadline | null; // the heaviest exam or 15%+ item later this week
  next: DueDeadline | null; // the first thing due after today
  // The heaviest week ahead, when it's this week or next week
  hell: { when: "this" | "next"; due: number; courses: number; start_course: string | null; start_title: string | null } | null;
  // School deadlines due last Sunday to Saturday and how many were ticked on time (20261207100000_rewards.sql).
  // Missing when this function is deployed before that migration has run.
  last_week?: { due: number; on_time: number } | null;
};

type Row<Kind extends string, Data> = { user_id: string; kind: Kind; data: Data; badge: number; subscriptions: PushTarget[] };

type StudyBuddyAlert =
  // course is missing from pushes claimed before 20261206140000 was updated to send it
  | { conversation_kind: "group"; conversation_id: string; course?: string }
  | { conversation_kind: "invite"; conversation_id: string; invite_id: string; course: string; inviter_name: string }
  // "Add as friend" in a course chat (20261214130000_friend_request_notifications.sql)
  | { conversation_kind: "friend_request"; conversation_id: string; match_id: number; course: string; partner_name: string }
  // course is null for a friend from an invite link (20261211100000_friends.sql)
  | { conversation_kind?: "pair"; conversation_id?: string; match_id: number; course: string | null; partner_name: string; new_match: boolean };

export type DueRow =
  | Row<"study_buddy", StudyBuddyAlert>
  // streak: the on-time streak, added by index.ts after claiming (20261208100000_streak_reminders.sql)
  | Row<"deadlines", { tomorrow: DueDeadline[]; heads_up: DueDeadline[]; streak?: number }>
  // The 9am list of what's due today (20261203170000_due_today.sql). It has its own switch.
  | Row<"today", { today: DueDeadline[]; streak?: number }>
  | Row<"week", WeekData>
  // Midterms and finals that are over, for the "How cooked are you?" poll
  | Row<"cooked", { exams: { course: string; title: string; category: string }[] }>
  // The end-of-term summary is ready. term is e.g. "2026-fall", label "Fall 2026".
  | Row<"wrapped", { term: string; label: string; survived: number }>
  // A new term has started and none of its courses are on the calendar (20261203180000_new_term.sql)
  | Row<"new_term", { term: string; label: string }>
  // Classmates changed a date and this person hasn't (20261203190000_date_changes.sql)
  | Row<"date_change", { changes: DateChange[] }>
  // A study session someone's going to starts within the hour (20261216140000_session_reminders.sql). course is
  // null for a friend chat. time is Edmonton's, already worded ("7:00 PM").
  | Row<"session", { session_id: string; conversation_id: string; course: string | null; time: string }>;

// One suggestion. "move": classmates moved the deadline `title` from `from` to `to`. "final": classmates added
// the course's final exam on `to`, and title and from are null.
export type DateChange = {
  kind: "move" | "final";
  course: string;
  title: string | null;
  from: string | null;
  to: string;
  classmates: number;
};

export type PushTarget = { endpoint: string; keys: { p256dh: string; auth: string } };

// What the service worker gets
export type PushPayload = {
  title: string;
  body: string;
  url: string; // where tapping it goes
  tag: string; // a newer notification with the same tag replaces the old one
  badge: number; // unread chats, for the number on the app icon
};

// How many deadlines a notification names before it says "and 2 more"
const MAX_LISTED = 3;

// "CMPUT 174 Assignment 2", or just "Dentist" for a personal item
const name = (d: DueDeadline) => (d.course === null ? d.title : `${d.course} ${d.title}`);

// "11:59 PM" for "23:59:00". Times are Edmonton wall-clock times, so there's nothing to convert.
// Same as timeLabel in frontend/src/lib/planner.ts.
function clock(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

// A midterm or final you sit, not a "Final project" or a take-home due at midnight: those are "due", they don't
// "start". Same rule as is_sat_exam in supabase/migrations/20261204100000_review_fixes.sql and isSatExam() in
// frontend/src/lib/examPoll.ts.
const COURSEWORK = /\b(project|presentation|paper|report|essay|assignment|draft|demo|portfolio|poster|reflection|submission|deliverable|review|practice|mock)s?\b/i;
const isExam = (d: DueDeadline) =>
  (d.category === "midterm" || d.category === "final") && !COURSEWORK.test(d.title) && !(d.time && d.time.slice(0, 5) >= "22:00");

// "CMPUT 174 Assignment 2 at 11:59 PM", or just the name when there's no time
const nameAt = (d: DueDeadline) => (d.time ? `${name(d)} at ${clock(d.time)}` : name(d));

// "CMPUT 174 Quiz 3 at 9:00 AM, STAT 151 Lab 3 and 2 more"
function list(deadlines: DueDeadline[]): string {
  const names = deadlines.slice(0, MAX_LISTED).map(nameAt);
  const more = deadlines.length - names.length;
  if (more > 0) return `${names.join(", ")} and ${more} more`;
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// "Tuesday" for "2026-11-24"
function weekday(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "long", timeZone: "UTC" });
}

// "Due at 11:59 PM.", "Starts at 9:00 AM." for an exam, "At 2:30 PM." for a personal item
function atSentence(d: DueDeadline, time: string): string {
  const verb = d.course === null ? "At" : isExam(d) ? "Starts at" : "Due at";
  return `${verb} ${clock(time)}.`;
}

function deadlineMessage(tomorrow: DueDeadline[], headsUp: DueDeadline[]): { title: string; body: string } {
  if (tomorrow.length > 0) {
    // A dentist appointment isn't "due", so only say "due" and "deadlines" when it's all schoolwork
    const allSchool = tomorrow.every((d) => d.course !== null);
    const title =
      tomorrow.length === 1
        ? `${allSchool ? "Due tomorrow" : "Tomorrow"}: ${name(tomorrow[0])}`
        : allSchool
          ? `${tomorrow.length} deadlines due tomorrow`
          : `${tomorrow.length} things tomorrow`;
    const only = tomorrow.length === 1 ? tomorrow[0] : null;
    const parts = !only ? [`${list(tomorrow)}.`] : only.time ? [atSentence(only, only.time)] : [];
    if (headsUp.length > 0) parts.push(`Also coming up ${weekday(headsUp[0].date)}: ${list(headsUp)}.`);
    if (parts.length === 0) parts.push(allSchool ? "Open Cohort to check it off when it's done." : "Open Cohort to see your calendar.");
    return { title, body: parts.join(" ") };
  }
  if (headsUp.length === 1) {
    const d = headsUp[0];
    // 33.33 would read oddly in a notification
    const worth = d.weight ? ` It's worth ${Math.round(d.weight)}% of your grade.` : "";
    // An exam isn't "due"
    const when = d.time
      ? `${isExam(d) ? "Starts" : "Due"} ${weekday(d.date)} at ${clock(d.time)}.`
      : isExam(d) ? `It's on ${weekday(d.date)}.` : `Due ${weekday(d.date)}.`;
    return { title: `${name(d)} is in 3 days`, body: `${when}${worth}` };
  }
  return { title: `${headsUp.length} big deadlines in 3 days`, body: `Due ${weekday(headsUp[0].date)}: ${list(headsUp)}.` };
}

// "Thu, Mar 19" for "2027-03-19". A date change can be weeks away, so the weekday alone isn't enough.
function shortDay(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

// Classmates changed a date. It only ever says "may have" and "check": this is what classmates did, not what
// the prof said, and the calendar is where the person decides.
function dateChangeMessage(changes: DateChange[]): { title: string; body: string } {
  if (changes.length === 1) {
    const c = changes[0];
    if (c.kind === "final") {
      return {
        title: `${c.course}: a final exam date`,
        body: `${c.classmates} classmates added the final on ${shortDay(c.to)}. Check Bear Tracks before you add it.`,
      };
    }
    return {
      title: `${c.course} ${c.title} may have moved`,
      body: `${c.classmates} classmates moved it${c.from ? ` from ${shortDay(c.from)}` : ""} to ${shortDay(c.to)}. Check before you move yours.`,
    };
  }
  const courses = [...new Set(changes.map((c) => c.course))];
  return {
    title: `${changes.length} dates may have changed`,
    body: `Classmates changed dates in ${courses.slice(0, MAX_LISTED).join(", ")}${courses.length > MAX_LISTED ? " and more" : ""}. Open Cohort to check them.`,
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// "CMPUT 174 Midterm on Thursday (20%)", for the week summary
function onDay(d: DueDeadline): string {
  const worth = d.weight ? ` (${d.weight}%)` : "";
  return `${name(d)} on ${weekday(d.date)}${worth}`;
}

// "5 due across 3 courses. Biggest: CMPUT 174 Project. Start early."
function hellLine(hell: NonNullable<WeekData["hell"]>): string {
  const biggest = hell.start_title ? ` Biggest: ${[hell.start_course, hell.start_title].filter(Boolean).join(" ")}.` : "";
  return `${hell.due} due across ${plural(hell.courses, "course")}.${biggest} Start early.`;
}

// "Last week: all 6 on time." A pat on the back only: said when at least half were on time, never as a telling-off
export function lastWeekLine(last: WeekData["last_week"]): string | null {
  if (!last || last.due === 0 || last.on_time * 2 < last.due) return null;
  if (last.on_time === last.due) return last.due === 1 ? "Last week: done on time." : `Last week: all ${last.due} on time.`;
  return `Last week: ${last.on_time} of ${last.due} on time.`;
}

// A last sentence for a message's body, when there is one
function withLine(message: { title: string; body: string }, line: string | null): { title: string; body: string } {
  return line ? { ...message, body: `${message.body} ${line}` } : message;
}

// "Keep your 9 in a row going." Losing a streak stings more than growing one pleases, so it's said where it can
// be kept: the night before and the morning of. From 3, and only when what's due includes schoolwork.
const STREAK_LINE_MIN = 3;
export function streakLine(streak: number | undefined, items: DueDeadline[]): string | null {
  if (!streak || streak < STREAK_LINE_MIN || !items.some((d) => d.course !== null)) return null;
  return `Keep your ${streak} in a row going.`;
}

// Sunday morning: how last week went, what's left this week, and a warning when the heaviest week of the term is
// this one or the next
function weekMessage(week: WeekData): { title: string; body: string } {
  const nextIsHell = week.hell?.when === "next";
  // Nothing due this week: the summary is only going out for the warning
  const last = lastWeekLine(week.last_week);
  if (week.due === 0 && week.hell) {
    return { title: "Next week is your heaviest", body: [last, hellLine(week.hell)].filter(Boolean).join(" ") };
  }
  const title = week.hell?.when === "this" ? `Hell week: ${week.due} due` : `Your week: ${week.due} due`;
  const parts: string[] = [];
  if (last) parts.push(last);
  if (week.today.length > 0) parts.push(`Today: ${list(week.today)}.`);
  if (week.biggest) parts.push(`Biggest: ${onDay(week.biggest)}.`);
  // With only one thing all week, "First:" would be odd, so it's just named
  else if (week.next) parts.push(`${week.due === 1 ? "" : week.today.length > 0 ? "Then: " : "First: "}${onDay(week.next)}.`);
  if (nextIsHell && week.hell) parts.push(`Next week is your heaviest: ${hellLine(week.hell)}`);
  return { title, body: parts.join(" ") };
}

// 9am: what's still to do today. Like the evening-before wording, "due" is only said when it's all schoolwork.
function todayMessage(today: DueDeadline[]): { title: string; body: string } {
  const allSchool = today.every((d) => d.course !== null);
  if (today.length === 1) {
    const only = today[0];
    return {
      title: `${allSchool ? "Due today" : "Today"}: ${name(only)}`,
      body: only.time ? atSentence(only, only.time) : allSchool ? "Open Cohort to check it off when it's done." : "Open Cohort to see your calendar.",
    };
  }
  return { title: allSchool ? `${today.length} deadlines due today` : `${today.length} things today`, body: `${list(today)}.` };
}

// A different tag for each batch of reminders, so a 2 PM reminder isn't replaced on the lock screen by the 7 PM
// ones. A batch sent again (it can't be, but) would have the same tag and replace itself.
function deadlinesTag(tomorrow: DueDeadline[], headsUp: DueDeadline[]): string {
  const first = tomorrow[0] ?? headsUp[0];
  return first ? `deadlines-${first.date}-${first.time?.slice(0, 5) ?? "evening"}` : "deadlines";
}

export function composeNotification(row: DueRow): PushPayload {
  switch (row.kind) {
    case "study_buddy": {
      const data = row.data;
      // Group pushes name the course, never the group's name or the message: both show on a lock screen
      if (data.conversation_kind === "group") {
        return {
          title: "Study Buddy",
          body: data.course ? `New message in your ${data.course} study group.` : "New message in your study group.",
          url: `/classmates?conversation=${data.conversation_id}`,
          tag: `conv-${data.conversation_id}`,
          badge: row.badge,
        };
      }
      // Invitations are answered from the inbox, so the push opens Study Buddy, not the group
      if (data.conversation_kind === "invite") {
        return {
          title: "Study group invitation",
          body: `${data.inviter_name} invited you to a ${data.course} study group.`,
          url: "/classmates",
          tag: `invite-${data.invite_id}`,
          badge: row.badge,
        };
      }
      // "Add as friend": opens the chat, where the request is answered. Who asked and the course, like a pair push.
      if (data.conversation_kind === "friend_request") {
        return {
          title: "Friend request",
          body: `${data.partner_name}, your ${data.course} study buddy, wants to add you as a friend.`,
          url: `/classmates?conversation=${data.conversation_id}&chat=${data.match_id}`,
          tag: `friend-request-${data.match_id}`,
          badge: row.badge,
        };
      }
      const { match_id, conversation_id, course, partner_name, new_match } = data;
      // A friend: the inviter hears when someone joins from their link. Their first name, never the message.
      if (course === null) {
        return {
          title: new_match ? "New friend on Cohort" : `New message from ${partner_name}`,
          body: new_match ? `${partner_name} joined from your invite link. Say hi!` : "Your friend chat",
          url: conversation_id ? `/classmates?conversation=${conversation_id}&chat=${match_id}` : `/classmates?chat=${match_id}`,
          tag: conversation_id ? `conv-${conversation_id}` : `chat-${match_id}`,
          badge: row.badge,
        };
      }
      return {
        title: new_match ? "You have a study buddy" : `New message from ${partner_name}`,
        body: new_match ? `You're matched with ${partner_name} in ${course}. Say hi!` : `Your ${course} study buddy chat`,
        url: conversation_id ? `/classmates?conversation=${conversation_id}&chat=${match_id}` : `/classmates?chat=${match_id}`,
        tag: conversation_id ? `conv-${conversation_id}` : `chat-${match_id}`,
        badge: row.badge,
      };
    }
    case "week":
      return { ...weekMessage(row.data), url: "/", tag: "week", badge: row.badge };
    case "today":
      return { ...withLine(todayMessage(row.data.today), streakLine(row.data.streak, row.data.today)), url: "/", tag: "today", badge: row.badge };
    case "cooked": {
      const { exams } = row.data;
      const which = exams.length === 1 ? `${exams[0].course} ${exams[0].title} is over.` : `${exams.length} exams are over.`;
      return {
        title: "How cooked are you?",
        body: `${which} Answer in one tap and see how everyone else feels.`,
        url: "/",
        tag: "cooked",
        badge: row.badge,
      };
    }
    case "wrapped":
      return {
        title: `Your ${row.data.label} wrapped is ready`,
        body: `You survived ${plural(row.data.survived, "deadline")}. See how your term went.`,
        url: "/wrapped",
        tag: "wrapped",
        badge: row.badge,
      };
    case "date_change":
      return { ...dateChangeMessage(row.data.changes), url: "/", tag: "date-change", badge: row.badge };
    case "new_term":
      return {
        title: `${row.data.label} is starting`,
        body: "Add your new courses and Cohort puts every deadline on your calendar.",
        // Straight to where a syllabus goes in
        url: "/upload",
        tag: "new-term",
        badge: row.badge,
      };
    case "session":
      // The course and the time only. The place and topic are typed by people and would show on a lock screen.
      return {
        title: "Study session in an hour",
        body: row.data.course
          ? `Your ${row.data.course} study session starts at ${row.data.time}.`
          : `Your study session starts at ${row.data.time}.`,
        url: `/classmates?conversation=${row.data.conversation_id}`,
        tag: `session-${row.data.session_id}`,
        badge: row.badge,
      };
    case "deadlines":
      return {
        ...withLine(deadlineMessage(row.data.tomorrow, row.data.heads_up), streakLine(row.data.streak, row.data.tomorrow)),
        url: "/",
        tag: deadlinesTag(row.data.tomorrow, row.data.heads_up),
        badge: row.badge,
      };
  }
}
