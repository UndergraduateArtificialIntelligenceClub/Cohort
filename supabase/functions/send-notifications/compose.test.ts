import assert from "node:assert/strict";
import { test } from "node:test";
import { composeNotification, type DueRow } from "./compose.ts";

const delivery = { user_id: "recipient", badge: 2, subscriptions: [] };

test("a group push exposes only fixed copy and its conversation link", () => {
  const data = {
    conversation_kind: "group" as const,
    conversation_id: "9223372036854775807",
    title: "private title",
    body: "private body",
    caption: "private caption",
    filename: "private filename",
    gif_url: "private GIF",
    report: "private report",
  };
  const payload = composeNotification({ ...delivery, kind: "study_buddy", data });

  assert.deepEqual(payload, {
    title: "Study Buddy",
    body: "New message in your study group.",
    url: "/classmates?conversation=9223372036854775807",
    tag: "conv-9223372036854775807",
    badge: 2,
  });
  const other = composeNotification({
    ...delivery,
    kind: "study_buddy",
    data: { ...data, conversation_id: "9223372036854775806" },
  });
  assert.notEqual(other.tag, payload.tag);
});

test("a group push names the course but not the group or the message", () => {
  const data = {
    conversation_kind: "group" as const,
    conversation_id: "41",
    course: "CMPUT 174",
    title: "private title",
    body: "private body",
  };
  assert.deepEqual(composeNotification({ ...delivery, kind: "study_buddy", data }), {
    title: "Study Buddy",
    body: "New message in your CMPUT 174 study group.",
    url: "/classmates?conversation=41",
    tag: "conv-41",
    badge: 2,
  });
});

test("a friend push says who joined from the invite link, never a course or the message", () => {
  const data = {
    conversation_kind: "pair" as const,
    conversation_id: "52",
    match_id: 8,
    course: null,
    partner_name: "Ben",
    new_match: true,
  };
  assert.deepEqual(composeNotification({ ...delivery, kind: "study_buddy", data }), {
    title: "New friend on Cohort",
    body: "Ben joined from your invite link. Say hi!",
    url: "/classmates?conversation=52&chat=8",
    tag: "conv-52",
    badge: 2,
  });
  const message = composeNotification({ ...delivery, kind: "study_buddy", data: { ...data, new_match: false } });
  assert.equal(message.title, "New message from Ben");
  assert.equal(message.body, "Your friend chat");
});

test("an invitation push says who and which course, and opens the inbox", () => {
  const data = {
    conversation_kind: "invite" as const,
    conversation_id: "41",
    invite_id: "7",
    course: "CMPUT 174",
    inviter_name: "Ada",
    title: "private title",
  };
  assert.deepEqual(composeNotification({ ...delivery, kind: "study_buddy", data }), {
    title: "Study group invitation",
    body: "Ada invited you to a CMPUT 174 study group.",
    url: "/classmates",
    tag: "invite-7",
    badge: 2,
  });
});

test("a friend request push says who asked and the course, never a message, and opens the chat", () => {
  const data = {
    conversation_kind: "friend_request" as const,
    conversation_id: "41",
    match_id: 13,
    course: "CMPUT 174",
    partner_name: "Ada",
    body: "private body",
  };
  assert.deepEqual(composeNotification({ ...delivery, kind: "study_buddy", data }), {
    title: "Friend request",
    body: "Ada, your CMPUT 174 study buddy, wants to add you as a friend.",
    url: "/classmates?conversation=41&chat=13",
    tag: "friend-request-13",
    badge: 2,
  });
});

test("a legacy pair push keeps its original link and new-match copy", () => {
  const data = { match_id: 13, course: "CMPUT 174", partner_name: "Priya", new_match: true };
  assert.deepEqual(composeNotification({ ...delivery, kind: "study_buddy", data }), {
    title: "You have a study buddy",
    body: "You're matched with Priya in CMPUT 174. Say hi!",
    url: "/classmates?chat=13",
    tag: "chat-13",
    badge: 2,
  });
});

test("a new pair push uses its conversation ID and leaves out message text", () => {
  const data = {
    conversation_kind: "pair" as const,
    conversation_id: "35",
    match_id: 13,
    course: "CMPUT 174",
    partner_name: "Priya",
    new_match: false,
    body: "private message",
  };
  assert.deepEqual(composeNotification({ ...delivery, kind: "study_buddy", data }), {
    title: "New message from Priya",
    body: "Your CMPUT 174 study buddy chat",
    url: "/classmates?conversation=35&chat=13",
    tag: "conv-35",
    badge: 2,
  });
});

test("a deadline push retains its link and shares the unified badge", () => {
  const row: DueRow = {
    ...delivery,
    kind: "deadlines",
    data: {
      tomorrow: [{ course: "CMPUT 174", title: "Lab", date: "2030-03-11", category: "assignment", weight: null }],
      heads_up: [],
    },
  };
  const { url, tag, badge } = composeNotification(row);
  assert.deepEqual({ url, tag, badge }, { url: "/", tag: "deadlines-2030-03-11-evening", badge: 2 });
});

test("the Sunday summary says how last week went, only when it went well", () => {
  const week = (last_week: { due: number; on_time: number } | null | undefined) =>
    composeNotification({
      ...delivery,
      kind: "week",
      data: {
        due: 2,
        today: [],
        biggest: null,
        next: { course: "CMPUT 174", title: "Lab 3", date: "2026-12-08", time: null, category: "lab", weight: null },
        hell: null,
        last_week,
      },
    } as DueRow);
  assert.match(week({ due: 6, on_time: 6 }).body, /^Last week: all 6 on time\. First: CMPUT 174 Lab 3/);
  assert.match(week({ due: 6, on_time: 4 }).body, /^Last week: 4 of 6 on time\./);
  assert.match(week({ due: 1, on_time: 1 }).body, /^Last week: done on time\./);
  // Under half on time, nothing, and before the migration has run, nothing
  assert.doesNotMatch(week({ due: 6, on_time: 2 }).body, /Last week/);
  assert.doesNotMatch(week(null).body, /Last week/);
  assert.doesNotMatch(week(undefined).body, /Last week/);
});

test("reminders say how long the on-time streak is, from 3 and only for schoolwork", () => {
  const lab = { course: "CMPUT 174", title: "Lab 3", date: "2026-12-08", time: null, category: "lab", weight: null };
  const dentist = { course: null, title: "Dentist", date: "2026-12-08", time: "09:00:00", category: "personal", weight: null };
  const reminder = (tomorrow: (typeof lab | typeof dentist)[], streak?: number) =>
    composeNotification({ ...delivery, kind: "deadlines", data: { tomorrow, heads_up: [], streak } } as DueRow);
  assert.match(reminder([lab], 9).body, /Keep your 9 in a row going\.$/);
  assert.doesNotMatch(reminder([lab], 2).body, /in a row/);
  assert.doesNotMatch(reminder([lab]).body, /in a row/);
  assert.doesNotMatch(reminder([dentist], 9).body, /in a row/);
  const today = composeNotification({ ...delivery, kind: "today", data: { today: [lab, dentist], streak: 4 } } as DueRow);
  assert.match(today.body, /Keep your 4 in a row going\.$/);
});

test("a study session reminder says the course and time, never the place or topic", () => {
  const payload = composeNotification({
    ...delivery,
    kind: "session",
    data: { session_id: "12", conversation_id: "34", course: "CMPUT 174", time: "7:00 PM", place: "private place", topic: "private topic" } as never,
  });
  assert.deepEqual(payload, {
    title: "Study session in an hour",
    body: "Your CMPUT 174 study session starts at 7:00 PM.",
    url: "/classmates?conversation=34",
    tag: "session-12",
    badge: 2,
  });
});

test("a friend chat's study session reminder has no course", () => {
  const payload = composeNotification({
    ...delivery,
    kind: "session",
    data: { session_id: "1", conversation_id: "2", course: null, time: "9:30 AM" },
  });
  assert.equal(payload.body, "Your study session starts at 9:30 AM.");
});
