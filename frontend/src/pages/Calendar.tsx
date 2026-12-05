import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useLocation, useNavigate } from "react-router";
import { addDeadline, classmatesDone, deleteCourse, deleteDeadline, loadDeadlines, setDone, updateDeadline } from "../lib/deadlines";
import { castExamVote, closePoll, examPolls, loadClosed, loadExamVotes, voteFor, type ExamPoll, type ExamVote } from "../lib/examPoll";
import { CAMPUS_DATES, CAMPUS_LABEL, CAMPUS_SOURCE, campusDatesOn, campusDatesSoon, campusEnd, type CampusDate } from "../lib/campusDates";
import { courseLabel, normalizeCourse, PERSONAL_LABEL } from "../lib/courses";
import {
  addSuggestedFinal,
  followDateChange,
  keepMyDate,
  loadDateSuggestions,
  loadFinalSuggestions,
  skipSuggestedFinal,
  type DateSuggestion,
  type FinalSuggestion,
} from "../lib/dateChanges";
import { applyFilters, loadFilters, saveFilters, toggleCourse } from "../lib/filters";
import {
  assignColors,
  chipColors,
  colorMap,
  loadCourseColors,
  rememberCourseColors,
  setCourseColor,
  type ColorChoices,
} from "../lib/courseColors";
import type { Deadline } from "../types";
import FullCalendar from "@fullcalendar/react";
import themePlugin from "@fullcalendar/react/themes/monarch";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import AgendaList, { AgendaRow, AgendaSkeleton } from "../components/AgendaList";
import ExamPollCard, { PollSummary } from "../components/ExamPollCard";
import WeekStrip from "../components/WeekStrip";
import CalendarFilters from "../components/CalendarFilters";
import DateChangeCard, { FinalDateCard } from "../components/DateChangeCard";
import DeadlineEditor, { type DeadlineChanges } from "../components/DeadlineEditor";
import SavedPopup, { type SavedSummary } from "../components/SavedPopup";
import TermProgress from "../components/TermProgress";
import LastWeekCard from "../components/LastWeekCard";
import Confetti from "../components/Confetti";
import { rewardFor } from "../lib/rewards";
import { IconAlert, IconCheck, IconEyeOff, IconPlus, IconUpload } from "../components/Icons";
import { Button, EmptyState, Notice, PageHeader, Segmented, Skeleton, SkeletonBlock, StateRow } from "../components/ui";
import {
  addDays,
  bySchedule,
  courseCount,
  edmontonNowISO,
  fullDate,
  longDate,
  makeForecast,
  shortTimeLabel,
  todayISO,
  toISO,
  weekLabel,
  WEEK_START,
} from "../lib/planner";
import { DEFAULT_TIME } from "../lib/dateText";
import { afterMorph, morph, morphName } from "../lib/morph";
import { dismissToast, toast } from "../lib/toast";
import { failure, FIX, type Failure } from "../lib/errors";
import { useIsPhone } from "../lib/useIsPhone";
import { closeWrappedCard, wrappedCardClosed, wrappedTerm } from "../lib/wrapped";

import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/purple.css";

// An event's three colors (bar, wash, title) for .ev-pill, exactly as the palette lists them
function chipVar(color: string | undefined): CSSProperties {
  const chip = chipColors(color);
  return { "--c": color, "--c-fill": chip?.fill, "--c-text": chip?.text } as CSSProperties;
}

// List or Month, remembered in this browser so the calendar opens the way it was last used
const VIEW_KEY = "cohort.calendarView";
function loadView(): "list" | "month" {
  try {
    return localStorage.getItem(VIEW_KEY) === "month" ? "month" : "list";
  } catch {
    return "list";
  }
}

// Right after an upload, the new deadlines drop onto the calendar one at a time, this far apart, the first 20 of
// them (more would take too long to watch); then the "added" popup opens. index.css: .is-dropping
const DROP_STEP_MS = 45;
const DROP_MAX = 20;
const DROP_SETTLE_MS = 650;

// The new deadlines, each with its place in the drop: earliest first, counted from the start of this month so
// the ones on screen fall in turn (ones before it aren't shown, so their place doesn't matter)
function dropOrder(ids: string[], deadlines: Deadline[], today: string): Map<string, number> {
  const fresh = new Set(ids);
  const monthStart = `${today.slice(0, 8)}01`;
  const order = deadlines.filter((d) => d.id && fresh.has(d.id) && d.date >= monthStart).sort(bySchedule);
  return new Map(order.map((d, i) => [d.id!, Math.min(i, DROP_MAX)]));
}

// How long a ticked row shows its cross-off before the lists treat it as done (Next up moves on to the next one).
// index.css (.is-popping) times the tick and the line through it within this; change them together.
const POP_MS = 2200;

// A blank one for the editor's Add. It starts as a school item due at 11:59 PM; picking Personal as its course makes
// it personal.
function draft(date: string): Deadline {
  return { course: "", title: "", date, time: DEFAULT_TIME, category: "assignment", source_text: null, weight: null };
}

// A change that didn't save: what didn't happen and what to do about it
function notSaved(what: string, e: unknown) {
  console.error(e);
  return `Couldn't ${what}. ${FIX[failure(e)]}`;
}

// The "Moved ... Undo" toast for one deadline, taken away once Undo would no longer be right
const movedKey = (id: string) => `moved:${id}`;

// The morph name for something the editor opens out of (lib/morph.ts), as a style
const morphVar = (id?: string | null) => ({ "--morph": morphName(id) }) as CSSProperties;

function Calendar() {
  const [deadlines, setDeadlines] = useState<Deadline[] | null>(null);
  // A change that didn't save (a tick, a color), shown until it's closed
  const [error, setError] = useState("");
  // The calendar couldn't load at all, and why (failure() in lib/errors.ts)
  const [loadFailed, setLoadFailed] = useState<Failure | null>(null);
  // Bumped by Try again (and by coming back online) to load again
  const [loadCount, setLoadCount] = useState(0);
  // Sent by the Upload page right after a save: what was added, for the popup that offers the next course
  const location = useLocation();
  const saved = (location.state as { saved?: SavedSummary } | null)?.saved;
  // The + at the top right and the search send { draft } here to start adding one (filled in with it), right where
  // the current view adds things. Once per navigation (each has its own key).
  // The search (components/CommandMenu.tsx) sends { open: id } to open one deadline in place, or { view: "month" }.
  const request = location.state as { draft?: Partial<Deadline>; open?: string; view?: "list" | "month" } | null;
  const draftRequest = request?.draft;
  const openRequest = request?.open;
  const viewRequest = request?.view;
  const addRequest = !!(draftRequest || openRequest || viewRequest);
  const [handledAdd, setHandledAdd] = useState<string | null>(null);
  const navigate = useNavigate();
  // Ticking something done: confetti for the big moments, the term bar's newest bar, and rows that are popping
  // (see celebrate). The line itself is a toast (lib/toast.ts).
  const [confetti, setConfetti] = useState<number | null>(null);
  const clearConfetti = useCallback(() => setConfetti(null), []);
  const [justDone, setJustDone] = useState<string | null>(null);
  const [popping, setPopping] = useState<ReadonlySet<string>>(new Set());
  const poppingNow = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // The newest tick's toast, so a slow "classmates finished it too" never lands on a later one
  const lastReward = useRef(0);
  // The upload reveal (dropOrder above): the popup waits until the new deadlines have landed
  const dropIds = saved?.newIds ?? [];
  const [dropped, setDropped] = useState(dropIds.length === 0);
  const hasLoaded = deadlines !== null;
  useEffect(() => {
    if (dropped || !hasLoaded) return;
    const timer = setTimeout(() => setDropped(true), Math.min(dropIds.length, DROP_MAX) * DROP_STEP_MS + DROP_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [dropped, hasLoaded, dropIds.length]);
  // Goes up by one whenever everything should be loaded again: on coming back to a tab that's been in the
  // background for a while, and when a notification is tapped while Cohort is already open. Without it a
  // calendar left open all day never showed what was added on another device, and tapping "a date may have
  // moved" opened a calendar with no card on it.
  const [refreshes, setRefreshes] = useState(0);
  useEffect(() => {
    let loadedAt = Date.now();
    const reload = () => {
      loadedAt = Date.now();
      setRefreshes((n) => n + 1);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt > 60_000) reload();
    };
    // components/NotificationListener.tsx switches the page for the same message; this refreshes what's on it
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "cohort:open") reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, []);
  // The one open in the editor (components/DeadlineEditor.tsx), as it was when it opened. Without an id it's a new
  // one being added. The editor opens in place: in the row it replaces, or where the view's "Add a deadline" is.
  // Only one is open at a time.
  const [selectedDeadline, setSelectedDeadline] = useState<Deadline | null>(null);
  // Counts new ones started, so each Add starts with a fresh, empty editor
  const [draftCount, setDraftCount] = useState(0);
  // The one just added, so its row glows for a moment
  const [fresh, setFresh] = useState<string | null>(null);
  // Added but not on the calendar yet: it's put there as the editor closes, so the editor can shrink into its row
  const added = useRef<Deadline | null>(null);
  // Where an edited deadline ended up, so the Month view can follow it to its new day once the editor has closed
  const savedDay = useRef<string | null>(null);
  // A list of what's coming (components/AgendaList.tsx) or the month grid. Phones list the tapped day's
  // deadlines under the grid; on desktop, clicking a day adds something on it.
  const isPhone = useIsPhone();
  const [view, setView] = useState(loadView);
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      // private mode: it just won't be remembered
    }
  }, [view]);
  const [pickedDay, setPickedDay] = useState(todayISO);
  // Where the month grid opens (it remounts each time Month is picked, or this changes)
  const [gridDate, setGridDate] = useState(todayISO);
  function showDay(date: string) {
    setPickedDay(date);
    setGridDate(date);
  }
  function startDraft(d: Deadline) {
    setSelectedDeadline(d);
    setDraftCount((n) => n + 1);
  }
  // Opening one in place grows it out of its row or the Add button (lib/morph.ts)
  function openDraft(d: Deadline) {
    morph(() => startDraft(d));
  }
  // With its real copy (#218): the lists hand over a row that's still popping as not done (see settle), so opening one
  // just after ticking it offered "Mark done", which unticked it, and saving an edit showed it not done again though
  // the database still said done
  function openDeadline(d: Deadline) {
    morph(() => setSelectedDeadline(deadlines?.find((real) => real.id !== undefined && real.id === d.id) ?? d));
  }
  // Opening a deadline waits until they've loaded
  if (addRequest && handledAdd !== location.key && (!openRequest || deadlines)) {
    setHandledAdd(location.key);
    const nextView = viewRequest ?? view;
    if (viewRequest) setView(viewRequest);
    // Month adds under the picked day, so the new one's day is picked
    if (draftRequest) {
      const blank = { ...draft(todayISO()), ...draftRequest };
      startDraft(blank);
      if (nextView === "month") showDay(blank.date);
    }
    // The List view starts at today, so anything earlier opens on its day in Month
    const toOpen = openRequest && deadlines?.find((d) => d.id === openRequest);
    if (toOpen) {
      setSelectedDeadline(toOpen);
      if (nextView === "month" || toOpen.date < todayISO()) {
        setView("month");
        showDay(toOpen.date);
      }
    }
  }
  // Then clear it, so going back or refreshing doesn't open it again
  const handled = addRequest && handledAdd === location.key;
  useEffect(() => {
    if (handled) navigate("/", { replace: true, state: null });
  }, [handled, navigate]);
  // Saved course colors (lib/courseColors.ts). null when they couldn't be loaded, e.g. before the
  // course_colors migration is run: colors are then worked out the old way and nothing is saved.
  const [savedColors, setSavedColors] = useState<ColorChoices | null>(null);
  // Courses switched off and Hide done (#79), kept in this browser
  const [filters, setFilters] = useState(() => {
    const kept = loadFilters();
    // Arriving from an upload: dates just added to a course that's switched off in the chips would be
    // "added" and nowhere to be seen, so that course is shown again
    return saved ? { ...kept, hidden: kept.hidden.filter((c) => !saved.courses.includes(c)) } : kept;
  });
  useEffect(() => saveFilters(filters), [filters]);
  // Something just added or moved into a hidden course would seem to vanish, so show that course again
  function showCourseOf(d: Deadline) {
    setFilters((f) => (f.hidden.includes(courseLabel(d)) ? toggleCourse(f, courseLabel(d)) : f));
  }

  // "How ready are you?" before an exam and "How cooked are you?" after it (lib/examPoll.ts). My answers so far;
  // null until they load, and it stays null if they can't (before the poll migrations are run), which just
  // means no cards.
  const [examVotes, setExamVotes] = useState<ExamVote[] | null>(null);
  // Cards that were skipped or closed, kept in this browser
  const [closedPolls, setClosedPolls] = useState(loadClosed);
  // "Your wrapped is ready" was closed just now (closing is remembered per term, lib/wrapped.ts)
  const [wrappedClosed, setWrappedClosed] = useState(false);
  useEffect(() => {
    loadExamVotes()
      .then(setExamVotes)
      .catch(() => setExamVotes(null));
  }, [refreshes]);

  // Dates that classmates moved and I haven't (lib/dateChanges.ts). Empty if they can't be loaded, e.g. before
  // the date changes migration is run: then nobody is asked anything.
  const [dateSuggestions, setDateSuggestions] = useState<DateSuggestion[]>([]);
  useEffect(() => {
    loadDateSuggestions()
      .then(setDateSuggestions)
      .catch(() => setDateSuggestions([]));
  }, [refreshes]);
  // "Move mine" or "Keep mine" was pressed: either way that question is answered
  const answered = (s: DateSuggestion) => setDateSuggestions((current) => current.filter((other) => other !== s));
  // The same for a final exam date classmates added, in a course where I have no final yet
  const [finalSuggestions, setFinalSuggestions] = useState<FinalSuggestion[]>([]);
  useEffect(() => {
    loadFinalSuggestions()
      .then(setFinalSuggestions)
      .catch(() => setFinalSuggestions([]));
  }, [refreshes]);
  const finalAnswered = (s: FinalSuggestion) => setFinalSuggestions((current) => current.filter((other) => other !== s));
  // A card can outlive its suggestion (classmates moved back since it loaded). The database then refuses the
  // "yes" button; the card just goes, since there's nothing left to answer.
  const isGone = (e: unknown) => e instanceof Error && e.message.includes("isn't there anymore");

  // Loaded at least once, so a later background refresh that fails keeps what's on screen
  const loaded = useRef(false);
  // Load the logged in user's saved deadlines and course colors from Supabase, together so the calendar
  // never shows in one set of colors and then switches. Colors are only looks, so failing to load them
  // never stops the calendar.
  useEffect(() => {
    Promise.all([loadDeadlines(), loadCourseColors().catch(() => null)])
      .then(([list, colors]) => {
        setSavedColors(colors);
        setDeadlines(list);
        loaded.current = true;
      })
      .catch((e) => {
        console.error(e);
        // A refresh in the background that fails says nothing: what's on screen is still right, just not new
        if (!loaded.current) setLoadFailed(failure(e));
      });
  }, [loadCount, refreshes]);
  function retryLoad() {
    setLoadFailed(null);
    setLoadCount((n) => n + 1);
  }
  // Failed because the connection dropped: load again by itself as soon as it's back
  useEffect(() => {
    if (!loadFailed) return;
    window.addEventListener("online", retryLoad);
    return () => window.removeEventListener("online", retryLoad);
  }, [loadFailed]);

  // A course that's new to the calendar (first load, an upload, a typed-in course) gets its color saved,
  // so adding or removing other courses never changes it. Saved colors win over these.
  useEffect(() => {
    if (!deadlines || savedColors === null) return;
    const { added } = assignColors(deadlines, savedColors);
    if (Object.keys(added).length === 0) return;
    rememberCourseColors(added)
      .then(() => setSavedColors((current) => current && { ...added, ...current }))
      .catch(() => {}); // tried again next time; until then the colors are the same, just not saved
  }, [deadlines, savedColors]);

  // Picked in the color picker. Shown at once, put back if saving fails. The other courses keep the colors
  // on screen right now: any that weren't saved yet are saved with it, so none of them can shift afterwards.
  async function pickColor(course: string, color: number) {
    const before = savedColors;
    const unsaved = Object.fromEntries(
      Object.entries(colorChoices).filter(([other]) => other !== course && !(before && other in before))
    );
    setSavedColors({ ...colorChoices, ...before, [course]: color });
    try {
      await Promise.all([setCourseColor(course, color), rememberCourseColors(unsaved)]);
    } catch (e) {
      setSavedColors(before);
      setError(notSaved(`change ${course}'s color`, e));
    }
  }

  // The U of A date tapped in the list's "coming up" box, explained in a line above the list (lib/campusDates.ts)
  const [campusInfo, setCampusInfo] = useState<CampusDate | null>(null);

  // Dragged to another day on the grid. Shown at once, put back if saving fails (say, the same thing is
  // already on that day). Only the day changes: its time, if it has one, stays.
  // A drag can be a slip, and a deadline quietly sitting on the wrong day is the worst thing a calendar can do.
  // So every drag says what moved and where from, with an Undo.
  async function moveDeadline(deadline: Deadline, date: string, undoing = false) {
    if (!deadline.id || date === deadline.date) return;
    const put = (to: string) =>
      setDeadlines((current) => current?.map((d) => (d.id === deadline.id ? { ...d, date: to } : d)).sort(bySchedule) ?? null);
    const key = movedKey(deadline.id);
    setError("");
    dismissToast(key);
    put(date);
    try {
      await updateDeadline(deadline.id, { date });
      if (!undoing) {
        toast(
          `Moved ${deadline.title} from ${longDate(deadline.date)} to ${longDate(date)}`,
          { label: "Undo", run: () => moveDeadline({ ...deadline, date }, deadline.date, true) },
          key
        );
      }
    } catch (e) {
      put(deadline.date);
      setError(notSaved(`move ${deadline.title}`, e));
    }
  }

  // Change one saved deadline in the list. The editor keeps its own copy (selectedDeadline) until it closes, so the
  // row it replaces stays put even when the date or done changes underneath it.
  function patchDeadline(id: string, changes: Partial<Deadline>) {
    setDeadlines((current) => current?.map((d) => (d.id === id ? { ...d, ...changes } : d)) ?? null);
    // Its "Moved ... Undo" is about an older copy now, and Undo would write that copy's date over this edit
    dismissToast(movedKey(id));
  }

  // Ticking something done should feel good: the line in the toast says what it adds up to (lib/rewards.ts), with
  // Undo; big moments get confetti; the term bar grows its new bar; and phones that can give a short buzz.
  // Unticking is quiet.
  function celebrate(ticked: Deadline) {
    // Read now, not from render: the page may have been open since yesterday
    const reward = rewardFor(deadlines ?? [], ticked, todayISO());
    const id = Date.now();
    lastReward.current = id;
    // The plain line names what was ticked: "Assignment 8 done. 4 deadlines left this term."
    const text = reward.text.startsWith("Done.") ? `${ticked.title} done.${reward.text.slice(5)}` : reward.text;
    const key = `done:${ticked.id}`;
    const undo = { label: "Undo", run: () => toggleDone({ ...ticked, done: true }) };
    toast(text, undo, key);
    if (reward.big) setConfetti(id);
    setJustDone(ticked.id ?? null);
    navigator.vibrate?.(reward.big ? [12, 60, 24] : 12);
    // Then, if 5 or more classmates have ticked the same one, the toast says so too (classmates_done in
    // 20261207100000_rewards.sql decides, and never says who)
    if (ticked.id && ticked.course !== null) {
      const course = courseLabel(ticked);
      classmatesDone(ticked.id).then((count) => {
        if (count === 0 || lastReward.current !== id) return;
        toast(`${text} ${count} classmates in ${course} finished it too.`, undo, key);
      });
    }
  }

  // A ticked row shows its cross-off for a moment before the lists treat it as done (the lists get it as not done
  // until then, so Next up stays put while it pops). Everything else, the grid and the term bar, shows it done at once.
  function syncPopping() {
    setPopping(new Set(poppingNow.current.keys()));
  }
  function startPop(id: string) {
    poppingNow.current.set(
      id,
      setTimeout(() => {
        poppingNow.current.delete(id);
        syncPopping();
      }, POP_MS)
    );
    syncPopping();
  }
  function stopPop(id: string) {
    clearTimeout(poppingNow.current.get(id));
    poppingNow.current.delete(id);
    syncPopping();
  }

  // Tick or untick from the list. Shown at once, put back if saving fails.
  // Clicking a row while it's still popping unticks it: the lists hand it over as not done, so it's told apart by
  // poppingNow. So a double-click's second click would untick what the first just ticked; two clicks on the same row
  // that close together are one. Only the same row: a ticked row (and Next up, whose Done button stays while it
  // pops) stays put, so a quick click on the next row down is meant for that row and ticks it (#183).
  // 300ms: long enough to swallow a double-click's second click, short enough that a quick undo isn't ignored.
  const lastToggle = useRef({ id: "", at: 0 });
  async function toggleDone(deadline: Deadline) {
    const id = deadline.id ?? "";
    if (id === lastToggle.current.id && Date.now() - lastToggle.current.at < 300) return;
    lastToggle.current = { id, at: Date.now() };
    setError("");
    const undoing = !!deadline.id && poppingNow.current.has(deadline.id);
    if (undoing) stopPop(deadline.id!);
    const done = undoing ? false : !deadline.done;
    // The database stamps the real time (done_at); this is the same moment, for the streak right away
    const doneAt = done ? new Date().toISOString() : null;
    const apply = (value: boolean, at: string | null) =>
      setDeadlines((current) => current?.map((d) => (d.id === deadline.id ? { ...d, done: value, done_at: at } : d)) ?? null);
    apply(done, doneAt);
    // Ticked by accident is easy to undo, right where the eyes are (the toast's Undo). Unticked again (from the list
    // or with Undo), the "done" toast for it is no longer true, so it goes.
    const key = `done:${deadline.id}`;
    if (done) {
      if (deadline.id) startPop(deadline.id);
      celebrate({ ...deadline, done: true, done_at: doneAt });
    } else {
      dismissToast(key);
      setConfetti(null);
    }
    try {
      await setDone(deadline.id!, done);
    } catch (e) {
      apply(!done, deadline.done_at ?? null);
      // Not done after all: stop the cross-off now, or the row stays crossed out (and Next up's button stays
      // on "Done") for the rest of the pop, under the error saying it didn't save (#209)
      if (deadline.id) stopPop(deadline.id);
      dismissToast(key);
      setConfetti(null);
      setError(notSaved(`mark ${deadline.title} ${done ? "done" : "not done"}`, e));
    }
  }

  // An answer to one of the exam questions. For "cooked" the database ticks the exam done as well, so show that too.
  async function answerPoll({ exam, kind }: ExamPoll, answer: number) {
    if (!exam.id || exam.course === null) return;
    const mine: ExamVote = {
      kind,
      deadline_id: exam.id,
      course: normalizeCourse(exam.course),
      category: exam.category,
      exam_date: exam.date,
      answer,
      results: await castExamVote(exam.id, kind, answer),
    };
    setExamVotes((current) => [...(current ?? []).filter((v) => voteFor(exam, kind, [v]) === undefined), mine]);
    if (kind === "cooked") {
      // With the time it was ticked, like the database stamps it, so the term bar puts it last among the done ones
      const at = new Date().toISOString();
      setDeadlines(
        (current) => current?.map((d) => (d.id === exam.id ? { ...d, done: true, done_at: d.done ? d.done_at : at } : d)) ?? null
      );
    }
  }

  // The phone list's hell week card: switch to Month on that week and pick its first deadline
  function showWeek(start: string) {
    const first = (deadlines ?? [])
      .map((d) => d.date)
      .filter((date) => date >= start && date <= addDays(start, 6))
      .sort()[0];
    setGridDate(start);
    setPickedDay(first ?? start);
    setView("month");
    window.scrollTo({ top: 0 });
  }

  const colorChoices = assignColors(deadlines ?? [], savedColors ?? {}).choices;
  const courseColors = colorMap(deadlines ?? [], colorChoices);
  // Suggestions for the popup's course box
  const myCourses = Object.keys(courseColors).filter((c) => c !== PERSONAL_LABEL);
  const today = todayISO();
  // What the grid and the day list under it show: everything but hidden courses. Done ones always stay, crossed
  // out (the old Hide done switch is gone, so a Hide done saved in this browser is ignored). The List view has no
  // filter chips, so it always shows everything. Course colors always come from every course.
  const shown = applyFilters(deadlines ?? [], { ...filters, hideDone: false });
  // What the List view and Next up see: a row that's popping still looks undone to them, so it stays put while its
  // cross-off plays (see startPop). The grid and the term bar show it done at once.
  const settle = (list: Deadline[]) =>
    popping.size === 0 ? list : list.map((d) => (d.id && popping.has(d.id) ? { ...d, done: false } : d));
  const progress = <TermProgress deadlines={deadlines ?? []} courseColors={courseColors} today={today} justDone={justDone} />;
  const dropping = !dropped && deadlines ? dropOrder(dropIds, deadlines, today) : null;
  const dropStyle = (d: Deadline): CSSProperties | undefined => {
    const place = d.id ? dropping?.get(d.id) : undefined;
    return place === undefined ? undefined : { animationDelay: `${place * DROP_STEP_MS}ms` };
  };
  // The heaviest week coming up (hell week, lib/planner.ts), if there is one: its row on the grid is tinted
  // and labeled. Only what's still to do (not done, today or later) counts. The forecast starts at this week.
  // It counts every course, even ones hidden under Courses, because the Sunday notification (hell_week_for() in SQL)
  // and the List view can't see that choice: hiding a course used to move the label to a different week than the
  // notification named (bug 55a, #215). Hiding a course still hides its items from the grid.
  const hell = makeForecast(deadlines ?? [], today, { openOnly: true }).hell;
  const inHellWeek = (date: string) => !!hell && date >= hell.start && date <= addDays(hell.start, 6);
  const hellCourses = hell ? courseCount(hell.items) : 0;
  const hellLabel = hell && `Big week ahead · ${hell.items.length} due across ${hellCourses} course${hellCourses === 1 ? "" : "s"}`;
  const hasDeadlines = !!deadlines && deadlines.length > 0;
  // The term that just ended, once its wrapped is open (lib/wrapped.ts), until the card is closed
  const wrapped = deadlines && !wrappedClosed ? wrappedTerm(deadlines, today) : null;
  const showWrapped = wrapped !== null && !wrappedCardClosed(wrapped);
  // Exams with a question to ask or results to show right now
  const polls = examVotes === null ? [] : examPolls(deadlines ?? [], examVotes, closedPolls);
  // The "cooked" ones not answered yet. The phone list leaves these out of "Did you finish?": answering ticks
  // them done.
  const pollsOpen = new Set(polls.flatMap((p) => (p.kind === "cooked" && !p.vote && p.exam.id ? [p.exam.id] : [])));
  // My answers about the deadline that's open in the editor, so the results can be found again after its card
  // was closed
  const selectedVotes =
    selectedDeadline?.id && examVotes
      ? (["ready", "cooked"] as const).flatMap((kind) => voteFor(selectedDeadline, kind, examVotes) ?? [])
      : [];
  // Only while my copy is still where the question says it is and still to do: I may have moved, ticked or
  // deleted it since the questions were loaded
  const dateChanges = dateSuggestions.flatMap((suggestion) => {
    const deadline = (deadlines ?? []).find((d) => d.id === suggestion.deadline_id);
    return deadline && deadline.date === suggestion.from_date && !deadline.done ? [{ suggestion, deadline }] : [];
  });
  // Only while I still take the course and have nothing called a final on that very day: I may have deleted the
  // course or typed the final in since the questions were loaded. (A final project doesn't hide it; which
  // finals are exams is the database's call.)
  const finalDates = finalSuggestions.filter((s) => {
    const inCourse = (deadlines ?? []).filter((d) => d.course !== null && normalizeCourse(d.course) === s.course);
    return inCourse.length > 0 && !inCourse.some((d) => d.category === "final" && d.date === s.to_date);
  });
  // The U of A's own dates, unless their chip is switched off. Grey, and never counted in anything above.
  const campusDates = filters.hidden.includes(CAMPUS_LABEL) ? [] : CAMPUS_DATES;
  const showList = view === "list" && hasDeadlines;

  // A day tapped on the week strip: jump to it in the list. The list starts at today, so a past day opens the
  // month on it instead; a coming day with nothing due starts adding something there.
  function pickWeekDay(date: string) {
    const section = document.querySelector<HTMLElement>(`[data-day="${date}"]`);
    if (!section) {
      if (date < today) {
        setPickedDay(date);
        setGridDate(date);
        setView("month");
      } else {
        openDraft(draft(date));
      }
      return;
    }
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    section.classList.remove("is-flash");
    void section.offsetWidth; // restart the highlight if the same day is tapped twice
    section.classList.add("is-flash");
  }
  // The lists show the open one as it was when it opened, so its editor stays where it opened until it closes
  const inPlace = (list: Deadline[]) =>
    selectedDeadline?.id ? list.map((d) => (d.id === selectedDeadline.id ? selectedDeadline : d)) : list;
  const pickedDeadlines = inPlace(shown).filter((d) => d.date === pickedDay);
  // Opened from the grid or the search while its course is hidden: still shown here, so it can be edited
  if (selectedDeadline?.id && selectedDeadline.date === pickedDay && !pickedDeadlines.includes(selectedDeadline)) {
    pickedDeadlines.push(selectedDeadline);
  }
  pickedDeadlines.sort(bySchedule);
  // On the picked day, in courses switched off under Courses (Month view)
  const hiddenOnDay = (deadlines ?? []).filter((d) => d.date === pickedDay && filters.hidden.includes(courseLabel(d))).length;
  const editingId = selectedDeadline?.id;
  const adding = !!selectedDeadline && !selectedDeadline.id;

  // Closing the editor shrinks it back into its row (lib/morph.ts): one just added goes onto the calendar now, and an
  // edited one onto its new day. Focus goes back where it was opened from (the row or the Add button) when it was
  // inside the editor, so keyboard users don't land at the top of the page.
  function closeEditor() {
    const created = added.current;
    const from = created?.id ?? selectedDeadline?.id ?? "add";
    const day = created?.date ?? savedDay.current;
    added.current = null;
    savedDay.current = null;
    morph(() => {
      if (created) {
        setDeadlines((current) => [...(current ?? []), created].sort(bySchedule));
        showCourseOf(created);
        setFresh(created.id ?? null);
      }
      setSelectedDeadline(null);
      // Month: show the day it's on now
      if (day && view === "month") setPickedDay(day);
    }, "close");
    afterMorph(() => {
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>(`[data-opens="${from}"]`)?.focus({ preventScroll: true });
      }
    });
  }

  // What the editor's buttons do. Saving, ticking and deleting go through the same lib/deadlines.ts calls as before.
  async function saveNew(changes: DeadlineChanges) {
    const created = await addDeadline({ ...selectedDeadline!, ...changes });
    added.current = created;
    return created.id;
  }
  async function saveEdit(changes: DeadlineChanges) {
    const id = selectedDeadline!.id!;
    await updateDeadline(id, changes);
    patchDeadline(id, changes);
    showCourseOf({ ...selectedDeadline!, ...changes });
    savedDay.current = changes.date;
    return id;
  }
  // Stays open after marking done, so unsaved edits aren't lost. Shown at once like the list's tick, with the same
  // reward, and put back if saving fails (the editor then says why). Waiting for the database first made the button
  // feel stuck.
  async function markDone() {
    // From the list's own copy: the editor's can be older
    const current = (deadlines ?? []).find((d) => d.id === selectedDeadline!.id) ?? selectedDeadline!;
    const id = current.id!;
    const done = !current.done;
    const doneAt = done ? new Date().toISOString() : null;
    patchDeadline(id, { done, done_at: doneAt });
    if (done) {
      startPop(id);
      celebrate({ ...current, done, done_at: doneAt });
    } else {
      if (poppingNow.current.has(id)) stopPop(id);
      dismissToast(`done:${id}`);
    }
    try {
      await setDone(id, done);
    } catch (e) {
      patchDeadline(id, { done: current.done, done_at: current.done_at ?? null });
      if (done) stopPop(id);
      dismissToast(`done:${id}`);
      setConfetti(null);
      throw e;
    }
  }
  async function removeOne() {
    const id = selectedDeadline!.id!;
    await deleteDeadline(id);
    dismissToast(movedKey(id));
    morph(() => {
      setDeadlines((current) => current?.filter((d) => d.id !== id) ?? null);
      setSelectedDeadline(null);
    }, "close");
  }
  // Dropped a course: delete all its dates at once instead of one by one
  async function removeCourse() {
    const course = selectedDeadline!.course;
    if (course === null) return;
    await deleteCourse(course);
    morph(() => {
      setDeadlines((current) => current?.filter((d) => d.course !== course) ?? null);
      setSelectedDeadline(null);
    }, "close");
  }

  // The editor, wherever it opens
  const editor = selectedDeadline && (
    <DeadlineEditor
      key={selectedDeadline.id ?? `new-${draftCount}`}
      deadline={selectedDeadline}
      courses={myCourses}
      courseColors={courseColors}
      deadlines={deadlines ?? []}
      today={today}
      onClose={closeEditor}
      onSave={selectedDeadline.id ? saveEdit : saveNew}
      onDone={selectedDeadline.id ? markDone : undefined}
      onDelete={selectedDeadline.id ? removeOne : undefined}
      onDeleteCourse={selectedDeadline.id ? removeCourse : undefined}
      courseDates={
        selectedDeadline.course === null ? 0 : (deadlines ?? []).filter((d) => d.course === selectedDeadline.course).length
      }
      extra={selectedVotes.length > 0 && selectedVotes.map((vote) => <PollSummary key={vote.kind} vote={vote} />)}
    />
  );
  // Convert Deadline objects into FullCalendar events.
  const events = [
    ...campusDates.map((campus) => ({
      title: campus.title,
      start: campus.date,
      end: campusEnd(campus),
      allDay: true,
      // Not the student's to move
      editable: false,
      // Above the day's deadlines
      extendedProps: { campus, timeOrder: "" },
    })),
    ...shown.map((deadline) => ({
      id: deadline.id,
      title: deadline.title,
      start: deadline.date,
      allDay: true,
      extendedProps: {
        deadline,
        // Within a day: earliest first, untimed ones last (eventOrder below)
        timeOrder: deadline.time ?? "99",
      },
    })),
  ];
  const pickedCampus = campusDatesOn(pickedDay, campusDates);

  // The Courses button and list (Month view): show or hide each course, and change its color.
  // The List view names the course on every row and has no filters, so it doesn't get this.
  const filterBar = !showList && Object.keys(courseColors).length > 0 && (
    <CalendarFilters
      courseColors={courseColors}
      colorChoices={colorChoices}
      filters={filters}
      onChange={setFilters}
      onPickColor={pickColor}
    />
  );

  return (
    // While it loads, the Month view already takes its wider column, so the grid doesn't jump when it arrives
    <main
      className={`page home ${view === "month" && (hasDeadlines || (!deadlines && !loadFailed)) ? "home-wide" : "home-narrow"}`}
    >
      {/* The date is the title: the logo at the top left already says this is the calendar */}
      <PageHeader className="home-head" title={isPhone ? longDate(today) : fullDate(today)}>
        {hasDeadlines && view === "month" && filterBar}
        {hasDeadlines && (
          <Segmented
            label="Calendar view"
            value={view}
            options={[
              { value: "list", label: "List" },
              { value: "month", label: "Month" },
            ]}
            onChange={(next) => {
              // Switching views closes the editor: what it opened in isn't on the other view
              if (view !== next) setSelectedDeadline(null);
              if (next === "month") setGridDate(pickedDay);
              setView(next);
            }}
          />
        )}
      </PageHeader>
      {showList && (
        <>
          <WeekStrip
            deadlines={deadlines!}
            courseColors={courseColors}
            today={today}
            inHellWeek={inHellWeek}
            onPick={pickWeekDay}
          />
        </>
      )}
      {error && (
        // Floats at the bottom of the screen, so it's seen even when the tick that failed is far down the list
        <Notice
          tone="error"
          floating
          role="alert"
          icon={<IconAlert size={18} />}
          onClose={() => setError("")}
          closeLabel="Close"
        >
          {error}
        </Notice>
      )}
      {/* Couldn't load: say why in plain words and offer the one fix. Offline also retries by itself (above). */}
      {loadFailed && (
        <EmptyState
          tone="error"
          role="alert"
          icon={<IconAlert size={24} />}
          title="Couldn't load your calendar"
          text={loadFailed === "offline" ? "You're offline. It loads again as soon as you're back." : FIX[loadFailed]}
          actions={
            <Button variant="primary" size="lg" onClick={retryLoad}>
              Try again
            </Button>
          }
        />
      )}
      {/* Loading: the view's shape in grey (it only shows if loading takes a moment) */}
      {!deadlines && !loadFailed && (
        <div role="status">
          <span className="sr-only">Loading your calendar</span>
          {view === "month" ? (
            <Skeleton>
              <SkeletonBlock height={560} className="block" />
            </Skeleton>
          ) : (
            <AgendaSkeleton />
          )}
        </div>
      )}
      {deadlines && <LastWeekCard deadlines={deadlines} courseColors={courseColors} today={today} />}
      {wrapped && showWrapped && (
        <Notice
          tone="info"
          className="mb-4"
          role="status"
          action={
            <Button to="/wrapped" size="sm">
              See it
            </Button>
          }
          onClose={() => {
            closeWrappedCard(wrapped);
            setWrappedClosed(true);
          }}
        >
          <strong>Your {wrapped.label} wrapped is ready.</strong> See how your term went.
        </Notice>
      )}
      {campusInfo && (
        <Notice tone="info" className="mb-4" role="status" onClose={() => setCampusInfo(null)}>
          <strong>
            {campusInfo.title} · {campusInfo.end ? `${longDate(campusInfo.date)} to ${longDate(campusInfo.end)}` : longDate(campusInfo.date)}.
          </strong>{" "}
          {campusInfo.detail} <span className="muted">{CAMPUS_SOURCE}</span>
        </Notice>
      )}
      {dateChanges.map(({ suggestion, deadline }) => (
        <DateChangeCard
          key={`${suggestion.deadline_id}-${suggestion.to_date}`}
          deadline={deadline}
          suggestion={suggestion}
          color={courseColors[courseLabel(deadline)]}
          onMove={async () => {
            try {
              await followDateChange(suggestion.deadline_id, suggestion.to_date);
            } catch (e) {
              if (!isGone(e)) throw e;
              answered(suggestion);
              return;
            }
            setDeadlines(
              (current) =>
                current?.map((d) => (d.id === deadline.id ? { ...d, date: suggestion.to_date } : d)).sort(bySchedule) ?? null
            );
            answered(suggestion);
          }}
          onKeep={async () => {
            await keepMyDate(suggestion.deadline_id, suggestion.to_date);
            answered(suggestion);
          }}
        />
      ))}
      {finalDates.map((suggestion) => (
        <FinalDateCard
          key={`${suggestion.library_id}-${suggestion.to_date}`}
          suggestion={suggestion}
          color={courseColors[suggestion.course]}
          onAdd={async () => {
            let created: Deadline;
            try {
              created = await addSuggestedFinal(suggestion);
            } catch (e) {
              if (!isGone(e)) throw e;
              finalAnswered(suggestion);
              return;
            }
            setDeadlines((current) => [...(current ?? []), created].sort(bySchedule));
            showCourseOf(created);
            finalAnswered(suggestion);
          }}
          onSkip={async () => {
            await skipSuggestedFinal(suggestion);
            finalAnswered(suggestion);
          }}
        />
      ))}
      {/* The exam polls sit in the List view only; the month stays an overview */}
      {view === "list" &&
        polls.map((poll) => (
          <ExamPollCard
            key={`${poll.kind}-${poll.exam.id}`}
            poll={poll}
            color={courseColors[courseLabel(poll.exam)]}
            onAnswer={(answer) => answerPoll(poll, answer)}
            onClose={() => setClosedPolls((closed) => closePoll(closed, poll))}
          />
        ))}
      {/* Brand new: nothing to show yet, so the page is one invitation. Uploading a syllabus fills it fastest; adding
          one by hand (school or anything else) stays right beside it. The empty grid isn't shown: it'd only compete. */}
      {deadlines?.length === 0 && (
        // Adding one by hand: the editor takes the invitation's place, so it's the one thing on screen
        <EmptyState
          icon={<IconUpload size={24} />}
          title="Add your first syllabus"
          text="Every due date in it lands here."
          actions={
            <>
              <Button to="/upload" variant="primary" size="lg">
                Upload a syllabus
              </Button>
              <Button
                variant="quiet"
                size="lg"
                className="ag-add-empty"
                icon={<IconPlus />}
                data-opens="add"
                style={morphVar()}
                onClick={() => openDraft(draft(today))}
              >
                Add a deadline
              </Button>
            </>
          }
        >
          {adding && editor}
        </EmptyState>
      )}
      {/* The list has no grid to show these on, so it names what's coming in the next two weeks */}
      {showList && campusDatesSoon(today, campusDates).length > 0 && (
        <ul className="campus-soon" aria-label={CAMPUS_LABEL}>
          {campusDatesSoon(today, campusDates).map((campus) => (
            <li key={campus.date + campus.title}>
              <button type="button" onClick={() => setCampusInfo(campus)}>
                <span className="campus-tag">U of A</span>
                <span className="flex-1">{campus.title}</span>
                <span className="muted">{campus.date <= today ? "Now" : longDate(campus.date)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {showList ? (
        <AgendaList
          deadlines={inPlace(settle(deadlines!))}
          courseColors={courseColors}
          today={today}
          popping={popping}
          progress={progress}
          dropStyle={dropStyle}
          onOpen={openDeadline}
          onToggleDone={toggleDone}
          onShowWeek={showWeek}
          onAdd={() => openDraft(draft(today))}
          polled={pollsOpen}
          editing={selectedDeadline}
          editor={editor}
          fresh={fresh}
        />
      ) : (
        hasDeadlines && (
        <div>
          <section className="panel cal-panel" aria-label="Month">
            {/* The label on the grid is hidden from screen readers (FullCalendar's week labels are), so say it here */}
            {hell && <p className="sr-only">{`${hellLabel}: ${weekLabel(hell.start)}`}</p>}
            <FullCalendar
              // A new gridDate (a deadline opened from the search, a hell week) moves the grid to it
              key={gridDate}
              plugins={[themePlugin, dayGridPlugin, interactionPlugin]}
              firstDay={WEEK_START}
              initialView="dayGridMonth"
              // Today on the grid (its highlight, the Today button, the month it opens on) is Edmonton's, like
              // everything else, not the phone's (lib/planner.ts)
              now={edmontonNowISO}
              initialDate={gridDate}
              // The month is a calm overview: each deadline is a small bar in its course color, and tapping a
              // day lists that day's deadlines under the grid (with "Add a deadline").
              dateClick={(info) => {
                const date = toISO(info.date);
                setPickedDay(date);
                // The editor open on another day goes with that day's list
                if (selectedDeadline && date !== pickedDay) setSelectedDeadline(null);
              }}
              events={events}
              fixedWeekCount={false}
              height="auto"
              borderless
              // A deadline opens in place in the day's list under the grid (the editor scrolls itself into view). A U of A
              // date picks its day, where the list says what it means.
              eventClick={(info) => {
                const { campus, deadline } = info.event.extendedProps as { campus?: CampusDate; deadline?: Deadline };
                if (campus) {
                  setPickedDay(campus.date);
                  return;
                }
                if (!deadline) return;
                morph(() => {
                  setPickedDay(deadline.date);
                  setSelectedDeadline(deadline);
                });
              }}
              // Desktop: drag a deadline to another day to move it. Phones change the date in its editor: their
              // bars are too small to grab, and a held finger there is someone scrolling.
              editable={!isPhone}
              eventDurationEditable={false}
              eventDrop={(info) => {
                const deadline: Deadline | undefined = info.event.extendedProps.deadline;
                if (deadline && info.event.start) moveDeadline(deadline, toISO(info.event.start));
                else info.revert();
              }}
              eventOrder="timeOrder,title"
              // The heaviest week's row is only tinted; its label is the hell week line in the List view
              eventClass="cal-event"
              dayCellClass={(arg) => {
                const date = toISO(arg.date);
                return [
                  arg.isToday && "cal-today",
                  inHellWeek(date) && "cal-hell",
                  date === pickedDay && "cal-picked",
                ]
                  .filter(Boolean)
                  .join(" ");
              }}
              eventContent={(info) => {
                const campus: CampusDate | undefined = info.event.extendedProps.campus;
                // A U of A date: a plain grey label, no course color. Clicking it says what it means.
                if (campus) {
                  return (
                    <span className="ev-pill ev-campus" title={campus.detail}>
                      <span className="ev-text">{campus.title}</span>
                    </span>
                  );
                }
                const deadline: Deadline = info.event.extendedProps.deadline;
                // A tinted bar in the course color; done ones are grey and crossed out (.ev-pill in index.css)
                const drop = dropStyle(deadline);
                return (
                  <span
                    className={`ev-pill${deadline.done ? " is-done" : ""}${drop ? " is-dropping" : ""}`}
                    style={{ ...chipVar(courseColors[courseLabel(deadline)]), ...drop }}
                  >
                    <span className="ev-text">
                      {deadline.time && <span className="ev-time">{shortTimeLabel(deadline.time)}</span>}
                      {info.event.title}
                    </span>
                  </span>
                );
              }}
              headerToolbar={{ start: "title", center: "", end: "today prev,next" }}
            />
          </section>
        </div>
        )
      )}
      {/* The term bar sits under the grid in Month (the List view has it at the top of the list) */}
      {view === "month" && hasDeadlines && <div className="mt-4">{progress}</div>}
      {view === "month" && hasDeadlines && (
        <section className="ag-sec mt-4" aria-labelledby="picked-day">
          <h2 id="picked-day" className="ag-h" style={{ "--morph": "ag-h-picked" } as CSSProperties}>
            {pickedDay === today ? `Today · ${longDate(pickedDay)}` : longDate(pickedDay)}
          </h2>
          {pickedCampus.map((campus) => (
            <p key={campus.date + campus.title} className="campus-day">
              <span className="campus-tag">U of A</span>
              <span>
                <strong>{campus.title}.</strong> {campus.detail}
              </span>
            </p>
          ))}
          {pickedDeadlines.length === 0 ? (
            // Nothing on this day, or only things in courses switched off under Courses (then say so, and offer them
            // back, so the day doesn't look empty when it isn't)
            hiddenOnDay > 0 ? (
              <StateRow
                quiet
                icon={<IconEyeOff size={16} />}
                title={`${hiddenOnDay} in hidden courses`}
                action={
                  <Button size="sm" onClick={() => setFilters((f) => ({ ...f, hidden: [] }))}>
                    Show all
                  </Button>
                }
              />
            ) : (
              <StateRow icon={<IconCheck size={16} />} title={pickedDay < today ? "Nothing was due" : "Nothing due"} />
            )
          ) : (
            <ul className="ag-list">
              {pickedDeadlines.map((d) =>
                d.id && d.id === editingId ? (
                  <li key={d.id} className="ag-edit">
                    {editor}
                  </li>
                ) : (
                  <AgendaRow
                    key={d.id ?? `${d.course}-${d.title}`}
                    deadline={d}
                    color={courseColors[courseLabel(d)]}
                    onOpen={openDeadline}
                    onToggleDone={toggleDone}
                    fresh={!!d.id && d.id === fresh}
                    popping={!!d.id && popping.has(d.id)}
                  />
                )
              )}
            </ul>
          )}
          {/* Grows into the editor right here */}
          {adding ? (
            <div className="ag-day-add">{editor}</div>
          ) : (
            <Button
              size="lg"
              block
              className="ag-day-add"
              icon={<IconPlus />}
              data-opens="add"
              style={morphVar()}
              onClick={() => openDraft(draft(pickedDay))}
            >
              Add a deadline
            </Button>
          )}
        </section>
      )}
      {saved && dropped && (
        <SavedPopup
          saved={saved}
          // replace: so Back from Upload doesn't land on this popup again
          onAddAnother={() => navigate("/upload", { replace: true })}
          onClose={() => navigate("/", { replace: true, state: null })}
        />
      )}
      {confetti !== null && (
        <Confetti key={confetti} colors={Object.values(courseColors)} onGone={clearConfetti} />
      )}
    </main>
  );
}

export default Calendar;
