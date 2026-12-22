import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useCachedState } from "../lib/cache";
import { addDeadline, classmatesDone, deleteCourse, deleteDeadline, loadDeadlines, setDone, setManyDone, updateDeadline } from "../lib/deadlines";
import {
  castExamVote,
  closePoll,
  examPolls,
  loadClosed,
  loadCookedCourses,
  loadExamVotes,
  voteFor,
  type ExamPoll,
  type ExamVote,
} from "../lib/examPoll";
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
  colorMap,
  loadCourseColors,
  rememberCourseColors,
  setCourseColor,
  type ColorChoices,
} from "../lib/courseColors";
import type { Deadline } from "../types";
import FullCalendar, { useCalendarController } from "@fullcalendar/react";
import themePlugin from "@fullcalendar/react/themes/monarch";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import ContestBanner from "../components/ContestBanner";
import ConfirmDialog from "../components/ConfirmDialog";
import AgendaList, { AgendaRow } from "../components/AgendaList";
import ExamPollCard, { PollSummary } from "../components/ExamPollCard";
import CalendarSidebar from "../components/CalendarSidebar";
import CalendarFilters from "../components/CalendarFilters";
import DateChangeCard, { FinalDateCard } from "../components/DateChangeCard";
import DeadlineModal from "../components/DeadlineModal";
import type { CalendarRequest } from "../components/SearchPalette";
import SavedPopup, { type SavedCourseCount, type SavedSummary } from "../components/SavedPopup";
import CourseCountCard from "../components/CourseCount";
import TermProgress from "../components/TermProgress";
import LastWeekCard from "../components/LastWeekCard";
import DoneToast from "../components/DoneToast";
import { addedAfterDue, rewardFor, type Reward } from "../lib/rewards";
import { IconPlus, IconX } from "../components/Icons";
import PlannerPanel from "../components/PlannerPanel";
import { useTodos } from "../lib/todos";
import { coinsAfter, payoutLine, questLine, questNews, refreshQuestsReady, syncRewards, tickPayout, BADGES } from "../lib/coins";
import { loadMySessions, sessionWhen, type MySession } from "../lib/sessions";
import { addDays, bySchedule, courseCount, edmontonNowISO, inEdmonton, longDate, makeForecast, shortTimeLabel, timeLabel, todayISO, toISO, weekLabel, WEEK_START } from "../lib/planner";
import { askedGridView, atAnHour, blockEnd, blockMinutes, clockOf, FC_VIEW, loadGridView, saveGridView, SESSION_MINUTES, wallClock, type GridView } from "../lib/calendarViews";
import { useIsPhone } from "../lib/useIsPhone";
import { closeWrappedCard, wrappedCardClosed, wrappedTerm } from "../lib/wrapped";
import { coursesInTerm, loadCourseCounts, openCourseCount, termFromKey, type CourseCounts } from "../lib/courseCount";
import { supabaseConfigured } from "../lib/supabase";

import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/purple.css";
import Glider from "../components/Glider";
import { SkeletonDeadlines } from "../components/Skeleton";

// Lets a course color be passed to CSS as --c (used by .dot and .ev-pill in index.css)
const courseVar = (color: string) => ({ "--c": color }) as CSSProperties;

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

// A day on the month grid shows this many items, then "+2 more", which opens the whole day in a popup. Done ones
// count like any other, unless Hide done is on: then they aren't on the grid at all, so they don't count.
const DAY_MAX_ITEMS = 4;

// How long a ticked row stays in the sidebar, crossed out, before it's gone. index.css (.is-popping) times the
// tick, the line through it and the slide out within this; change them together.
const POP_MS = 2200;

// A blank one for the Add popup. It starts as a school item; the popup can switch it to personal. The time is
// filled in when an hour was clicked in Week or Day.
function draft(date: string, time: string | null = null): Deadline {
  return { course: "", title: "", date, time, category: "assignment", source_text: null, weight: null };
}

// Week and Day: how tall the hours are before they scroll, and the hour they open at. Deadlines and exams are
// daytime things, so the morning is on screen first; earlier and later are a scroll away.
const HOURS_HEIGHT = 700;
// Phones: what's left of the screen under the nav, the toolbar and above the tab bar, so the hours scroll in place
const PHONE_HOURS_HEIGHT = "max(360px, calc(100svh - 330px))";
const HOURS_OPEN_AT = "07:00:00";

// Week and Day: what's above a column of hours
function hoursDayHeader(info: { weekdayText: string; dayNumberText: string; isToday: boolean }) {
  return (
    <span className={`cal-dh${info.isToday ? " is-today" : ""}`}>
      <span>{info.weekdayText}</span>
      <b>{info.dayNumberText}</b>
    </span>
  );
}
// What each view's panel is called for screen readers
const VIEW_NAME: Record<GridView, string> = { month: "Month", week: "Week", day: "Day" };

// Which one the column next to the month shows on computers (Calendar's sideTab)
const SIDE_TAB_KEY = "cohort:side-tab";

function Calendar() {
  // Cached between visits (lib/cache.ts), so coming back to this tab shows the calendar at once while it loads again
  const [deadlines, setDeadlines, deadlinesCached] = useCachedState<Deadline[] | null>("calendar:deadlines", null);
  const [error, setError] = useState("");
  // Ticking something done: the line that pops up, the term bar's newest bar, and rows that are popping (see celebrate)
  const [reward, setReward] = useState<(Reward & { id: number; detail?: string; coins?: number }) | null>(null);
  const [justDone, setJustDone] = useState<string | null>(null);
  const clearReward = useCallback(() => setReward(null), []);
  const [popping, setPopping] = useState<ReadonlySet<string>>(new Set());
  const poppingNow = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Sent by the Upload page right after a save: what was added, for the popup that offers the next course.
  // Or sent by search (components/SearchPalette.tsx): a deadline to open, or one to add, already filled in.
  const location = useLocation();
  const saved = (location.state as { saved?: SavedSummary } | null)?.saved;
  const searched = location.state && ("open" in location.state || "add" in location.state) ? (location.state as CalendarRequest) : null;
  const navigate = useNavigate();
  // The upload reveal (dropOrder above): the popup waits until the new deadlines have landed
  const dropIds = saved?.newIds ?? [];
  const [dropped, setDropped] = useState(dropIds.length === 0);
  const loaded = deadlines !== null;
  useEffect(() => {
    if (dropped || !loaded) return;
    const timer = setTimeout(() => setDropped(true), Math.min(dropIds.length, DROP_MAX) * DROP_STEP_MS + DROP_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [dropped, loaded, dropIds.length]);
  // Goes up by one whenever everything should be loaded again: on coming back to a tab that's been in the
  // background for a while, and when a notification is tapped while Cohort is already open. Without it a
  // calendar left open all day never showed what was added on another device, and tapping "a date may have
  // moved" opened a calendar with no card on it.
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    let loadedAt = Date.now();
    const reload = () => {
      loadedAt = Date.now();
      setFresh((n) => n + 1);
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
  // The one open in the popup. Without an id it's a new one being added.
  const [selectedDeadline, setSelectedDeadline] = useState<Deadline | null>(null);
  // The day a sidebar row is hovered over, outlined on the grid
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  // Phones: a list of what's coming (components/AgendaList.tsx), the month grid with the tapped day's deadlines
  // under it, or a week or a day with its hours. Desktop always shows a grid with the sidebar.
  const isPhone = useIsPhone();
  // "plan": the day planner (components/PlannerPanel.tsx), which computers show next to the grid. A quest's link
  // can open it with ?view=plan.
  const [view, setView] = useState<"list" | GridView | "plan">(() =>
    new URLSearchParams(window.location.search).get("view") === "plan" ? "plan" : (askedGridView() ?? "list"),
  );
  // Computers: Month, Week or Day, remembered on this device (lib/calendarViews.ts)
  const [deskView, setDeskView] = useState<GridView>(() => askedGridView() ?? loadGridView());
  // The grid on screen, or the one a phone on List or Plan would open
  const gridView: GridView = !isPhone ? deskView : view === "week" || view === "day" ? view : "month";
  // Week and Day have the hours down the side
  const hours = gridView !== "month";
  // How this page tells the grid to change view or day. It keeps the day it's on when the view changes.
  const controller = useCalendarController();
  useEffect(() => {
    controller.changeView(FC_VIEW[gridView]);
  }, [controller, gridView]);
  const pickDeskView = (next: GridView) => {
    setDeskView(next);
    saveGridView(next);
  };
  // Search's "Day planner" while the calendar is already open: the page stays mounted, so follow the address too
  const wantsPlan = new URLSearchParams(location.search).get("view") === "plan";
  // Computers: the column next to the month shows this week or the planner, one at a time, so the planner no
  // longer pushes the date, the term bar and the week's deadlines down below the fold. Remembered on this device.
  const [sideTab, setSideTab] = useState<"week" | "plan">(() => {
    if (new URLSearchParams(window.location.search).get("view") === "plan") return "plan";
    try {
      return localStorage.getItem(SIDE_TAB_KEY) === "plan" ? "plan" : "week";
    } catch {
      return "week";
    }
  });
  // Which side the new panel slides in from, set only by a click on the switch, so nothing moves on page load
  const [sideSlide, setSideSlide] = useState<"left" | "right" | null>(null);
  const pickSideTab = (tab: "week" | "plan") => {
    if (tab === sideTab) return;
    setSideSlide(tab === "plan" ? "right" : "left");
    setSideTab(tab);
    try {
      localStorage.setItem(SIDE_TAB_KEY, tab);
    } catch {
      // Storage blocked: it just isn't remembered
    }
  };
  const { todos } = useTodos();
  const openTodos = todos?.filter((t) => t.list === "today" && !t.done_at).length ?? 0;
  const [planAsked, setPlanAsked] = useState(location.key);
  if (wantsPlan && planAsked !== location.key) {
    setPlanAsked(location.key);
    setView("plan");
    setSideTab("plan");
  }
  // Study sessions I'm going to (lib/sessions.ts), on the grid like U of A dates: not deadlines, never counted
  const [sessions, setSessions] = useState<MySession[]>([]);
  useEffect(() => {
    let live = true;
    loadMySessions(addDays(todayISO(), -31)).then((loaded) => live && setSessions(loaded));
    return () => {
      live = false;
    };
  }, []);
  const [pickedDay, setPickedDay] = useState(todayISO);
  // Where the phone's grid opens (it's taken off the page while List or Plan is showing)
  const [gridDate, setGridDate] = useState(todayISO);
  // Phones: Month, Week or Day, on the day that was last tapped or looked at
  const pickPhoneGrid = (next: GridView) => {
    setGridDate(pickedDay);
    // Already on a grid: it's told directly, since where a grid opens is only read when it's put on the page
    controller.gotoDate(pickedDay);
    setView(next);
  };
  // What search asked for, once the deadlines are here to find it in. Answered while drawing, not in an effect,
  // so the popup is there in the same frame as the calendar.
  const [searchHandled, setSearchHandled] = useState<CalendarRequest | null>(null);
  if (searched && searched !== searchHandled && deadlines) {
    setSearchHandled(searched);
    if ("add" in searched) setSelectedDeadline(searched.add);
    else {
      // Gone (deleted on another device since search loaded): there's nothing to open
      const found = deadlines.find((d) => d.id === searched.open);
      if (found) setSelectedDeadline(found);
      // Phones on the month grid: go to its day too
      if (found && isPhone) {
        setGridDate(found.date);
        setPickedDay(found.date);
      }
    }
  }
  // Then forget it, so a refresh or Back doesn't open it again
  useEffect(() => {
    if (searched && searched === searchHandled) navigate("/", { replace: true, state: null });
  }, [searched, searchHandled, navigate]);
  // Saved course colors (lib/courseColors.ts). null when they couldn't be loaded, e.g. before the
  // course_colors migration is run: colors are then worked out the old way and nothing is saved.
  const [savedColors, setSavedColors] = useCachedState<ColorChoices | null>("calendar:colors", null);
  // Courses switched off and Hide done (#79), kept in this browser
  const [filters, setFilters] = useState(() => {
    const kept = loadFilters();
    // Arriving from an upload: dates just added to a course that's switched off under Courses would be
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
  const [examVotes, setExamVotes] = useCachedState<ExamVote[] | null>("calendar:exam-votes", null);
  // Cards that were skipped or closed, kept in this browser
  const [closedPolls, setClosedPolls] = useState(loadClosed);
  // "Your wrapped is ready" was closed just now (closing is remembered per term, lib/wrapped.ts)
  const [wrappedClosed, setWrappedClosed] = useState(false);
  useEffect(() => {
    loadExamVotes()
      .then(setExamVotes)
      .catch(() => setExamVotes(null));
  }, [fresh, setExamVotes]);
  // The courses "How cooked are you?" is switched on for, while the team tries it on one course first. None until
  // they load, and none if they can't: then nobody is asked, which is the same as off.
  const [cookedCourses, setCookedCourses] = useCachedState<ReadonlySet<string>>("calendar:cooked-courses", new Set());
  useEffect(() => {
    loadCookedCourses()
      .then(setCookedCourses)
      .catch(() => setCookedCourses(new Set()));
  }, [fresh, setCookedCourses]);

  // Dates that classmates moved and I haven't (lib/dateChanges.ts). Empty if they can't be loaded, e.g. before
  // the date changes migration is run: then nobody is asked anything.
  const [dateSuggestions, setDateSuggestions] = useCachedState<DateSuggestion[]>("calendar:date-suggestions", []);
  useEffect(() => {
    loadDateSuggestions()
      .then(setDateSuggestions)
      .catch(() => setDateSuggestions([]));
  }, [fresh, setDateSuggestions]);
  // "Move mine" or "Keep mine" was pressed: either way that question is answered
  const answered = (s: DateSuggestion) => setDateSuggestions((current) => current.filter((other) => other !== s));
  // The same for a final exam date classmates added, in a course where I have no final yet
  const [finalSuggestions, setFinalSuggestions] = useCachedState<FinalSuggestion[]>("calendar:final-suggestions", []);
  useEffect(() => {
    loadFinalSuggestions()
      .then(setFinalSuggestions)
      .catch(() => setFinalSuggestions([]));
  }, [fresh, setFinalSuggestions]);
  const finalAnswered = (s: FinalSuggestion) => setFinalSuggestions((current) => current.filter((other) => other !== s));
  // A card can outlive its suggestion (classmates moved back since it loaded). The database then refuses the
  // "yes" button; the card just goes, since there's nothing left to answer.
  const isGone = (e: unknown) => e instanceof Error && e.message.includes("isn't there anymore");

  // Load the logged in user's saved deadlines and course colors from Supabase, together so the calendar
  // never shows in one set of colors and then switches. Colors are only looks, so failing to load them
  // never stops the calendar.
  useEffect(() => {
    Promise.all([loadDeadlines(), loadCourseColors().catch(() => null)])
      .then(([loaded, colors]) => {
        setSavedColors(colors);
        setDeadlines(loaded);
        setError("");
      })
      // A refresh in the background that fails says nothing: what's on screen is still right, just not new. The
      // same when this visit started from the cached calendar.
      .catch((e: Error) => {
        if (fresh === 0 && !deadlinesCached) setError(e.message);
      });
  }, [fresh, deadlinesCached, setDeadlines, setSavedColors]);

  // How many courses they said they take each term (lib/courseCount.ts), for "2 of 5 courses added". Stays null
  // when it can't load (before its migration has run, or with no keys), and then nothing about it shows.
  const [courseCounts, setCourseCounts] = useState<CourseCounts | null>(null);
  useEffect(() => {
    if (!supabaseConfigured) return;
    let live = true;
    loadCourseCounts()
      .then((counts) => live && setCourseCounts(counts))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [fresh]);
  const courseCountSaved = (term: string, courses: number) =>
    setCourseCounts((current) => (current ? { ...current, [term]: courses } : current));

  // A course that's new to the calendar (first load, an upload, a typed-in course) gets its color saved,
  // so adding or removing other courses never changes it. Saved colors win over these.
  useEffect(() => {
    if (!deadlines || savedColors === null) return;
    const { added } = assignColors(deadlines, savedColors);
    if (Object.keys(added).length === 0) return;
    rememberCourseColors(added)
      .then(() => setSavedColors((current) => current && { ...added, ...current }))
      .catch(() => {}); // tried again next time; until then the colors are the same, just not saved
  }, [deadlines, savedColors, setSavedColors]);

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
      setError((e as Error).message);
    }
  }

  // The U of A date that was clicked on the grid, explained in a line above the calendar (lib/campusDates.ts)
  const [campusInfo, setCampusInfo] = useState<CampusDate | null>(null);

  // The last drag, for its "Moved ... Undo" line
  const [dragged, setDragged] = useState<{ deadline: Deadline; from: string; fromTime: string | null } | null>(null);

  // Dragged to another day on the grid, or in Week and Day to another hour. Shown at once, put back if saving
  // fails (say, the same thing is already on that day). In Month only the day changes: its time, if it has one,
  // stays.
  // A drag can be a slip, and a deadline quietly sitting on the wrong day is the worst thing a calendar can do.
  // So every drag says what moved and where from, with an Undo, until it's dismissed or something else is dragged.
  async function moveDeadline(deadline: Deadline, date: string, time: string | null = deadline.time ?? null, undoing = false) {
    const fromTime = deadline.time ?? null;
    if (!deadline.id || (date === deadline.date && time === fromTime)) return;
    const put = (toDate: string, toTime: string | null) =>
      setDeadlines(
        (current) => current?.map((d) => (d.id === deadline.id ? { ...d, date: toDate, time: toTime } : d)).sort(bySchedule) ?? null,
      );
    setError("");
    setDragged(null);
    put(date, time);
    try {
      // The time is only sent when it changed, so a move in Month is the same save it always was
      await updateDeadline(deadline.id, time === fromTime ? { date } : { date, time });
      if (!undoing) setDragged({ deadline: { ...deadline, date, time }, from: deadline.date, fromTime });
    } catch (e) {
      put(deadline.date, fromTime);
      setError((e as Error).message);
    }
  }

  // Put an edited deadline back into the list and the open popup
  function replaceDeadline(updated: Deadline) {
    setDeadlines((current) => current?.map((d) => (d.id === updated.id ? updated : d)) ?? null);
    setSelectedDeadline(updated);
    // Its "Moved ... Undo" line is about an older copy now, and Undo would write that copy's date over this edit
    setDragged((was) => (was?.deadline.id === updated.id ? null : was));
  }

  // Ticking something done should feel good: the line that pops up (lib/rewards.ts), the term bar's new bar and
  // a short buzz on phones that can. Unticking is quiet.
  function celebrate(ticked: Deadline): number {
    // Read now, not from render: the page may have been open since yesterday
    const next = rewardFor(deadlines ?? [], ticked, todayISO());
    const id = Date.now();
    setReward({ ...next, id });
    setJustDone(ticked.id ?? null);
    navigator.vibrate?.(next.big ? [12, 60, 24] : 12);
    // Then, if 5 or more classmates have ticked the same one, a second line joins it (classmates_done in
    // 20261207100000_rewards.sql decides, and never says who)
    if (ticked.id && ticked.course !== null) {
      const course = courseLabel(ticked);
      classmatesDone(ticked.id).then((count) => {
        if (count === 0) return;
        const detail = `${count} classmates in ${course} finished it too.`;
        // Quest, coin and badge news matter more, so this one only fills an empty line
        setReward((current) => (current?.id === id && !current.detail ? { ...current, detail } : current));
      });
    }
    return id;
  }

  // After a tick has saved: the coins it paid go on the line (the database decides, lib/coins.ts), and the second
  // line says the most useful thing that happened, in this order: a new badge, a quest finished, why a school
  // deadline paid nothing (added today, the day's or week's limit), a quest one step closer.
  function payOut(id: number, ticked: Deadline) {
    const say = (detail: string, big = false) =>
      setReward((current) => (current?.id === id ? { ...current, detail, big: current.big || big } : current));
    Promise.all([
      coinsAfter().catch(() => 0),
      questNews().catch(() => null),
      syncRewards().catch(() => [] as string[]),
    ])
      .then(async ([gained, quest, badges]) => {
        if (gained > 0) setReward((current) => (current?.id === id ? { ...current, coins: gained } : current));
        if (badges.length > 0) return say(`New badge: ${BADGES[badges[0] as keyof typeof BADGES].name}. See it in the Locker.`, true);
        if (quest?.done) return say(questLine(quest), true);
        if (gained === 0 && ticked.id && ticked.course !== null) {
          const payout = await tickPayout(ticked.id);
          const why = payout && payoutLine(payout.reason);
          if (why) return say(why);
        }
        if (quest) say(questLine(quest));
      })
      .catch(() => {});
  }

  // A ticked row stays where it is, crossed out, then slides out of the list (the lists get it as not done until
  // then). Everything else, the grid and the term bar, shows it done at once.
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

  // Open a deadline's popup with its real copy. The lists hand over a popping row as not done (see settle), so
  // opening one just after ticking it offered "Mark done", which unticked it, and saving an edit showed it not
  // done again though the database still said done.
  function openDeadline(deadline: Deadline) {
    setSelectedDeadline(deadlines?.find((d) => d.id !== undefined && d.id === deadline.id) ?? deadline);
  }

  // Tick or untick from the sidebar. Shown at once, put back if saving fails.
  // Clicking a row while it's still showing crossed out unticks it: the lists hand it over as not done, so it's
  // told apart by poppingNow. So a double-click's second click would untick what the first just ticked; two clicks
  // on the same row that close together are one. Only the same row: a ticked row stays put while it pops, so a
  // quick click on the next row down is meant for that row and ticks it.
  // 300ms: long enough to swallow a double-click's second click, short enough that a quick undo isn't ignored.
  // "Tick all" on the late list: the ones waiting for "Tick them all?", then ticking them in one go. For someone who
  // joined partway through a term, ones added after they were due count as on time (addedAfterDue in lib/rewards.ts).
  const [tickingAll, setTickingAll] = useState<Deadline[] | null>(null);
  async function tickAll(late: Deadline[]) {
    const ids = new Set(late.flatMap((d) => (d.id ? [d.id] : [])));
    const now = new Date().toISOString();
    setError("");
    setDeadlines(
      (current) =>
        current?.map((d) => (d.id && ids.has(d.id) ? { ...d, done: true, done_at: addedAfterDue(d) ? null : now } : d)) ?? null,
    );
    try {
      const saved = await setManyDone([...ids]);
      // The database's own times, in case this device's clock is off
      setDeadlines((current) => current?.map((d) => (d.id && saved.has(d.id) ? { ...d, done_at: saved.get(d.id) } : d)) ?? null);
    } catch (e) {
      const before = new Map(late.map((d) => [d.id, d]));
      setDeadlines((current) => current?.map((d) => (d.id && before.has(d.id) ? before.get(d.id)! : d)) ?? null);
      setError((e as Error).message);
    }
  }

  const lastToggle = useRef({ id: "", at: 0 });
  async function toggleDone(deadline: Deadline) {
    const id = deadline.id ?? "";
    if (id === lastToggle.current.id && Date.now() - lastToggle.current.at < 300) return;
    lastToggle.current = { id, at: Date.now() };
    setError("");
    const undoing = !!deadline.id && poppingNow.current.has(deadline.id);
    if (undoing) {
      stopPop(deadline.id!);
      setReward(null);
    }
    const done = undoing ? false : !deadline.done;
    // The database stamps the real time (done_at); this is the same moment, for the streak right away. Nothing for
    // one added after it was due, which counts as on time (addedAfterDue in lib/rewards.ts).
    const doneAt = done && !addedAfterDue(deadline) ? new Date().toISOString() : null;
    const apply = (value: boolean, at: string | null) =>
      setDeadlines((current) => current?.map((d) => (d.id === deadline.id ? { ...d, done: value, done_at: at } : d)) ?? null);
    apply(done, doneAt);
    let rewardId = 0;
    if (done) {
      if (deadline.id) startPop(deadline.id);
      rewardId = celebrate({ ...deadline, done: true, done_at: doneAt });
    }
    try {
      await setDone(deadline.id!, done);
      if (done) payOut(rewardId, deadline);
      // Unticking takes its coins back: the pill shows the new balance, and the Locker's dot its quests
      else {
        coinsAfter().catch(() => {});
        refreshQuestsReady();
      }
    } catch (e) {
      // Not done after all: stop the cross-off now, or the row stays crossed out (and Next up's button stays
      // on "Done") for the rest of the pop, under the error saying it didn't save
      if (done && deadline.id) stopPop(deadline.id);
      apply(!done, deadline.done_at ?? null);
      setReward(null);
      setError((e as Error).message);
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
  // The term the upload was for, for the popup's "How many courses are you taking?" (never a term that's over)
  const savedTerm = saved?.term ? termFromKey(saved.term) : null;
  const savedCourseCount: SavedCourseCount | undefined =
    savedTerm && courseCounts && deadlines && savedTerm.end >= today
      ? { term: savedTerm, goal: courseCounts[savedTerm.key] ?? null, added: coursesInTerm(deadlines, savedTerm) }
      : undefined;
  // The card under the page title, until every course of the term is in. Not while the popup says the same.
  const courseProgress = courseCounts && deadlines && !saved ? openCourseCount(courseCounts, deadlines, today) : null;
  // What the grid, the sidebar and the phone's day list show. The phone's List view has no Courses filter,
  // so it always shows everything. Course colors always come from every course.
  // What the lists show: a row that's popping still looks undone to them, so it stays put (see startPop). That
  // happens before the filters, so with Hide done on, a ticked row still gets its moment before it goes. Only for
  // showing: a clicked row opens its real copy (openDeadline).
  const settle = (list: Deadline[]) =>
    popping.size === 0 ? list : list.map((d) => (d.id && popping.has(d.id) ? { ...d, done: false } : d));
  const listed = applyFilters(settle(deadlines ?? []), filters);
  // The grid shows a popping one as it really is, done (crossed out), until it goes
  const byId = new Map((deadlines ?? []).map((d) => [d.id, d]));
  const shown = popping.size === 0 ? listed : listed.map((d) => (d.id && popping.has(d.id) ? (byId.get(d.id) ?? d) : d));
  const progress = <TermProgress deadlines={deadlines ?? []} courseColors={courseColors} today={today} justDone={justDone} />;
  // The heaviest week coming up (hell week, lib/planner.ts), if there is one: its row on the grid is tinted
  // and labeled. Only what's still to do (not done, today or later) counts. The forecast starts at this week.
  // It counts every course, even ones hidden under Courses, because the Sunday notification (hell_week_for()
  // in SQL) and the phone's list can't see those filters: hiding a course used to move the label to a different
  // week than the notification named (bug 55a). Hiding a course still hides its items from the grid.
  const hell = makeForecast(deadlines ?? [], today, { openOnly: true }).hell;
  const inHellWeek = (date: string) => !!hell && date >= hell.start && date <= addDays(hell.start, 6);
  const hellCourses = hell ? courseCount(hell.items) : 0;
  const hellLabel = hell && `Heaviest week ahead · ${hell.items.length} due across ${hellCourses} course${hellCourses === 1 ? "" : "s"}`;
  const showHellLabel = !!hell && !isPhone;
  const isHellStart = (date: Date) => !!hell && toISO(date) === hell.start;
  const hasDeadlines = !!deadlines && deadlines.length > 0;
  // The term that just ended, once its wrapped is open (lib/wrapped.ts), until the card is closed
  const wrapped = deadlines && !wrappedClosed ? wrappedTerm(deadlines, today) : null;
  const showWrapped = wrapped !== null && !wrappedCardClosed(wrapped);
  // Exams with a question to ask or results to show right now
  const polls = examVotes === null ? [] : examPolls(deadlines ?? [], examVotes, closedPolls, cookedCourses);
  // The "cooked" ones not answered yet. The phone list leaves these out of "Did you finish?": answering ticks
  // them done.
  const pollsOpen = new Set(polls.flatMap((p) => (p.kind === "cooked" && !p.vote && p.exam.id ? [p.exam.id] : [])));
  // My answers about the deadline that's open in the popup, so the results can be found again after its card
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
  // The "Moved ... Undo" line names the time as well when the drag changed it (Week and Day)
  const timeMoved = !!dragged && dragged.fromTime !== (dragged.deadline.time ?? null);
  const movedPlace = (date: string, time: string | null) =>
    timeMoved ? `${longDate(date)}, ${time ? timeLabel(time) : "no time"}` : longDate(date);
  const showPlan = isPhone && view === "plan";
  const showList = isPhone && view === "list" && hasDeadlines;
  // First load with nothing cached (lib/cache.ts): placeholders in the shape of what's coming (components/Skeleton.tsx)
  const loading = !deadlines && !error;
  // A phone set to List: the placeholder list, not the month, which would otherwise show first and then jump
  const loadingList = loading && isPhone && view === "list";
  // Phones show the grid in Month view, and also while there's nothing to list yet. Either way the tapped day's
  // section sits under it and "+" adds on that day, or an empty calendar's tapped day would do nothing.
  // Not while loading: the section would say nothing is due.
  const phoneGrid = isPhone && !showList && !showPlan && !!deadlines;
  // Something was due today and it's all ticked (and done popping): the sidebar's Today says so
  const dueToday = (deadlines ?? []).filter((d) => d.date === today);
  const clearedToday = dueToday.length > 0 && dueToday.every((d) => d.done && !(d.id && popping.has(d.id)));
  const dropping = !dropped && deadlines ? dropOrder(dropIds, deadlines, today) : null;
  const dropStyle = (d: Deadline): CSSProperties | undefined => {
    const place = d.id ? dropping?.get(d.id) : undefined;
    return place === undefined ? undefined : { animationDelay: `${place * DROP_STEP_MS}ms` };
  };
  const pickedDeadlines = shown.filter((d) => d.date === pickedDay).sort(bySchedule);
  // The U of A's own dates, unless their chip is switched off. Grey, and never counted in anything above.
  const campusDates = filters.hidden.includes(CAMPUS_LABEL) ? [] : CAMPUS_DATES;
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
    ...sessions.map((session) => {
      const when = inEdmonton(session.starts_at);
      const time = clockOf(new Date(2000, 0, 1, when.hour, when.minute));
      return {
        id: `session-${session.id}`,
        title: session.topic ?? "Study session",
        // Week and Day: at its hour (Edmonton's, like every time here)
        ...(hours
          ? { start: wallClock(when.date, time), end: blockEnd(when.date, time, SESSION_MINUTES), allDay: false }
          : { start: when.date, allDay: true }),
        editable: false,
        extendedProps: { session, timeOrder: "00" },
      };
    }),
    ...shown.map((deadline) => {
      // Week and Day: at its hour, unless it has none or is due at the end of the day (lib/calendarViews.ts).
      // Those sit in the row above the hours, like everything does in Month.
      const time = hours && atAnHour(deadline) ? deadline.time! : null;
      return {
        id: deadline.id,
        title: deadline.title,
        ...(time
          ? { start: wallClock(deadline.date, time), end: blockEnd(deadline.date, time, blockMinutes(deadline)), allDay: false }
          : { start: deadline.date, allDay: true }),
        extendedProps: {
          deadline,
          // Within a day: earliest first, untimed ones last (eventOrder below)
          timeOrder: deadline.time ?? "99",
        },
      };
    }),
  ];
  const pickedCampus = campusDatesOn(pickedDay, campusDates);

  // The Courses button: shows or hides each course, Personal and U of A dates, and picks course colors. Computers
  // have it in the calendar's own toolbar right after the month's name, since it changes what the grid shows;
  // phones on its own row under the title, since their toolbar has no room.
  // The phone's List view names the course on every row and has no filters, so it doesn't get this.
  const filterBar = !showList && !!deadlines && (
    <CalendarFilters
      courseColors={courseColors}
      colorChoices={colorChoices}
      filters={filters}
      onChange={setFilters}
      onPickColor={pickColor}
    />
  );

  // An empty calendar: what to do first. Computers show it where the sidebar goes, so the month is the same size
  // as on a full calendar; it used to sit above a grid stretched across the whole page. Phones show it above.
  const emptyCard = deadlines?.length === 0 && (
    <div className={`empty${isPhone ? " mb-4" : " cal-empty"}`} data-tour={isPhone ? "calendar" : undefined}>
      <h2 className="modal-title">No deadlines yet</h2>
      <p className="muted">
        Upload a syllabus and its deadlines show up here after you check them. You can also add events yourself, for
        school or anything else{isPhone ? "." : ": click any day."}
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Link to="/upload" className="btn btn-primary">
          Upload a syllabus
        </Link>
        <button type="button" className="btn" onClick={() => setSelectedDeadline(draft(today))}>
          <IconPlus />
          Add an event
        </button>
      </div>
    </div>
  );

  return (
    <main className="page">
      {/* Only while the invite contest runs */}
      <ContestBanner />
      <div className="page-head">
        <h1 className="page-title">Calendar</h1>
        <div className="page-actions">
          {isPhone && (
            <div className="seg" role="group" aria-label="Calendar view" data-tour="calendar-views">
              <Glider className="seg-glider" selector='[aria-pressed="true"]' />
              <button type="button" aria-pressed={view === "plan"} onClick={() => setView("plan")}>
                Plan
              </button>
              <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>
                List
              </button>
              <button type="button" aria-pressed={view === "day"} onClick={() => pickPhoneGrid("day")}>
                Day
              </button>
              <button type="button" aria-pressed={view === "week"} onClick={() => pickPhoneGrid("week")}>
                Week
              </button>
              <button type="button" aria-pressed={view === "month"} onClick={() => pickPhoneGrid("month")}>
                Month
              </button>
            </div>
          )}
          {!isPhone && (
            <div className="seg" role="group" aria-label="Calendar view">
              <Glider className="seg-glider" selector='[aria-pressed="true"]' />
              {(["month", "week", "day"] as const).map((option) => (
                <button key={option} type="button" aria-pressed={deskView === option} onClick={() => pickDeskView(option)}>
                  {VIEW_NAME[option]}
                </button>
              ))}
            </div>
          )}
          {/* The page's main action, unless the calendar is empty: then it's Upload a syllabus, below.
              Phones: just the icon, so it fits next to List / Month. */}
          <button
            type="button"
            className={`btn${hasDeadlines ? " btn-primary" : ""}${isPhone ? " btn-icon" : ""}`}
            aria-label={isPhone ? "Add an event" : undefined}
            onClick={() => setSelectedDeadline(draft(phoneGrid && gridView !== "week" ? pickedDay : today))}
          >
            <IconPlus />
            {!isPhone && "Add event"}
          </button>
        </div>
      </div>
      {isPhone && filterBar && <div className="cal-courses-row">{filterBar}</div>}
      {error && <p className="notice notice-error mb-4">{error}</p>}
      {deadlines && <LastWeekCard deadlines={deadlines} courseColors={courseColors} today={today} />}
      {courseProgress && (
        <CourseCountCard
          key={courseProgress.term.key}
          progress={courseProgress}
          courseColors={courseColors}
          onChanged={courseCountSaved}
        />
      )}
      {wrapped && showWrapped && (
        <div className="notice notice-info mb-4 items-center" role="status">
          <span className="flex-1">
            <strong>Your {wrapped.label} wrapped is ready.</strong> See how your term went.
          </span>
          <Link to="/wrapped" className="btn btn-sm">
            See it
          </Link>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss"
            onClick={() => {
              closeWrappedCard(wrapped);
              setWrappedClosed(true);
            }}
          >
            <IconX size={16} />
          </button>
        </div>
      )}
      {dragged && (
        <div className="notice mb-4 items-center" role="status">
          <span className="flex-1">
            Moved <strong>{dragged.deadline.title}</strong> from {movedPlace(dragged.from, dragged.fromTime)} to{" "}
            {movedPlace(dragged.deadline.date, dragged.deadline.time ?? null)}.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => moveDeadline(dragged.deadline, dragged.from, dragged.fromTime, true)}
          >
            Undo
          </button>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setDragged(null)}>
            <IconX size={16} />
          </button>
        </div>
      )}
      {campusInfo && (
        <div className="notice notice-info mb-4 items-center" role="status">
          <span className="flex-1">
            <strong>
              {campusInfo.title} · {campusInfo.end ? `${longDate(campusInfo.date)} to ${longDate(campusInfo.end)}` : longDate(campusInfo.date)}.
            </strong>{" "}
            {campusInfo.detail} <span className="muted">{CAMPUS_SOURCE}</span>
          </span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setCampusInfo(null)}>
            <IconX size={16} />
          </button>
        </div>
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
      {polls.map((poll) => (
        <ExamPollCard
          key={`${poll.kind}-${poll.exam.id}`}
          poll={poll}
          color={courseColors[courseLabel(poll.exam)]}
          onAnswer={(answer) => answerPoll(poll, answer)}
          onClose={() => setClosedPolls((closed) => closePoll(closed, poll))}
        />
      ))}
      {isPhone && emptyCard}
      {/* The phone's list has no grid to show these on, so it names what's coming in the next two weeks */}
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
      {showPlan ? (
        <PlannerPanel deadlines={deadlines ?? []} courseColors={courseColors} bare />
      ) : loadingList ? (
        <SkeletonDeadlines label="Loading deadlines." rows={6} />
      ) : showList ? (
        <AgendaList
          deadlines={settle(deadlines!)}
          courseColors={courseColors}
          today={today}
          popping={popping}
          progress={progress}
          dropStyle={dropStyle}
          onOpen={openDeadline}
          onToggleDone={toggleDone}
          onShowWeek={showWeek}
          polled={pollsOpen}
          onTickAll={setTickingAll}
        />
      ) : (
        <div className={isPhone ? undefined : "cal-layout"}>
          <section className={`panel cal-panel cal-view-${gridView}`} aria-label={VIEW_NAME[gridView]} data-tour="calendar">
            {/* The label on the grid is hidden from screen readers (FullCalendar's week labels are), so say it here */}
            {hell && <p className="sr-only">{`${hellLabel}: ${weekLabel(hell.start)}`}</p>}
            <FullCalendar
              plugins={[themePlugin, dayGridPlugin, timeGridPlugin, interactionPlugin]}
              firstDay={WEEK_START}
              // Only where it opens: after that the controller changes it (see gridView above)
              initialView={FC_VIEW[gridView]}
              controller={controller}
              // Today on the grid (its highlight, the Today button, the month it opens on) is Edmonton's, like
              // everything else, not the phone's (lib/planner.ts)
              now={edmontonNowISO}
              initialDate={isPhone ? gridDate : undefined}
              // Phones: tapping a day lists its deadlines under the grid (the bars are too small to aim at).
              // Desktop: clicking a day (not one of its deadlines) adds something on that day.
              // Week and Day, on both: clicking an hour adds something at that hour.
              dateClick={(info) => {
                const date = toISO(info.date);
                if (hours) setSelectedDeadline(draft(date, info.allDay ? null : clockOf(info.date)));
                else if (isPhone) setPickedDay(date);
                else setSelectedDeadline(draft(date));
              }}
              // Phones on Day: "+" adds on the day being looked at
              datesSet={(info) => {
                if (isPhone && info.view.type === FC_VIEW.day) setPickedDay(toISO(info.start));
              }}
              events={events}
              fixedWeekCount={false}
              // Computers only. Phones draw each item as a thin bar with no words and list the tapped day under
              // the grid, so a "+2 more" there would be the only text in the cell and show nothing new.
              // Day has one wide column, so its top row shows everything.
              dayMaxEvents={isPhone || gridView === "day" ? false : DAY_MAX_ITEMS}
              moreLinkClick="popover"
              // Month is as tall as its weeks. The hours scroll inside the panel instead, opening on the morning,
              // with a line across at the time it is now (Edmonton's).
              height={!hours ? "auto" : isPhone ? PHONE_HOURS_HEIGHT : HOURS_HEIGHT}
              scrollTime={HOURS_OPEN_AT}
              nowIndicator
              slotDuration="00:30:00"
              snapDuration="00:15:00"
              slotHeaderInterval="01:00"
              slotHeaderFormat={{ hour: "numeric", meridiem: "short" }}
              allDayText="All day"
              // Two things at the same hour sit side by side, each fully readable, instead of one over the other
              slotEventOverlap={false}
              eventMinHeight={22}
              // "9 AM", like every other time in the app
              slotHeaderContent={(info) => info.text.replace(/\s*([ap])m$/i, (_, half: string) => ` ${half.toUpperCase()}M`)}
              // Above each column of hours: the day's name over its number, today's in the month's green pill
              views={{
                timeGridWeek: { dayHeaderFormat: { weekday: "short", day: "numeric" }, dayHeaderContent: hoursDayHeader },
                timeGridDay: { dayHeaderFormat: { weekday: "long", day: "numeric" }, dayHeaderContent: hoursDayHeader },
              }}
              borderless
              eventClick={(info) => {
                const { campus, deadline, session } = info.event.extendedProps;
                if (campus) setCampusInfo(campus);
                else if (session) navigate(`/classmates?conversation=${(session as MySession).conversation_id}`);
                else setSelectedDeadline(deadline);
              }}
              // Desktop: drag a deadline to another day to move it. Phones change the date in its popup: their
              // bars are too small to grab, and a held finger there is someone scrolling.
              // Week and Day: dragging along the hours changes the time too. A drag never takes a time away or
              // replaces an end-of-day one: between the top row and the hours, only something with no time can
              // move, down onto an hour. Anything else about a time is changed in its popup.
              editable={!isPhone}
              eventDurationEditable={false}
              eventAllow={(span, moving) => {
                if (!moving || span.allDay === moving.allDay) return true;
                const deadline: Deadline | undefined = moving.extendedProps.deadline;
                return !!deadline && moving.allDay && !deadline.time;
              }}
              eventDrop={(info) => {
                const deadline: Deadline | undefined = info.event.extendedProps.deadline;
                if (!deadline || !info.event.start) return info.revert();
                // In the top row (and everywhere in Month) the time it has stays
                const time = info.event.allDay ? (deadline.time ?? null) : clockOf(info.event.start);
                moveDeadline(deadline, toISO(info.event.start), time);
              }}
              eventOrder="timeOrder,title"
              // Only the heaviest week's row shows its label, in the spot FullCalendar keeps for week numbers.
              // Phones only get the tint: their cells are too narrow for it.
              weekNumbers={showHellLabel && !hours}
              inlineWeekNumberClass={(info) => (isHellStart(info.date) ? "cal-busy" : "cal-busy-none")}
              inlineWeekNumberContent={(info) =>
                isHellStart(info.date) ? <span className="cal-busy-text">{hellLabel}</span> : null
              }
              dayCellTopClass={(arg) => (showHellLabel && inHellWeek(toISO(arg.date)) ? "cal-busy-top" : "")}
              eventClass="cal-event"
              // The columns of hours get today's and hell week's tint, like the days in Month
              // (Day is all one day, so only Week marks today)
              dayLaneClass={(arg) => {
                const date = toISO(arg.date);
                return [
                  arg.isToday && gridView === "week" && "cal-today",
                  inHellWeek(date) && "cal-hell",
                  !isPhone && "cal-lane",
                ]
                  .filter(Boolean)
                  .join(" ");
              }}
              dayCellClass={(arg) => {
                const date = toISO(arg.date);
                return [
                  arg.isToday && gridView !== "day" && "cal-today",
                  inHellWeek(date) && "cal-hell",
                  date === hoveredDate && "cal-hover",
                  isPhone && !hours && date === pickedDay && "cal-picked",
                  !isPhone && "cal-addable",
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
                const session: MySession | undefined = info.event.extendedProps.session;
                if (session) {
                  return (
                    <span className={`ev-pill ev-session${info.event.allDay ? "" : " ev-block"}`} title={`Study session with ${session.label}`}>
                      <span className="ev-text">
                        <span className="ev-time">{sessionWhen(session.starts_at).time}</span>
                        {info.event.title}
                      </span>
                    </span>
                  );
                }
                const deadline: Deadline = info.event.extendedProps.deadline;
                // A tinted bar in the course color; done ones are grey and crossed out (.ev-pill in index.css)
                const drop = dropStyle(deadline);
                return (
                  <span
                    className={`ev-pill${info.event.allDay ? "" : " ev-block"}${deadline.done ? " is-done" : ""}${drop ? " is-dropping" : ""}`}
                    style={{ ...courseVar(courseColors[courseLabel(deadline)]), ...drop }}
                  >
                    <span className="ev-text">
                      {deadline.time && <span className="ev-time">{shortTimeLabel(deadline.time)}</span>}
                      {info.event.title}
                    </span>
                  </span>
                );
              }}
              // Courses and Hide done change what the calendar shows, so they sit in its own toolbar (#79)
              toolbarElements={{
                courses: () => filterBar || null,
                hideDone: () => (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={filters.hideDone}
                    className="cal-switch"
                    // From the latest filters: FullCalendar may still hold an older copy of this button
                    onClick={() => setFilters((f) => ({ ...f, hideDone: !f.hideDone }))}
                  >
                    <span className="cal-switch-track" aria-hidden="true" />
                    Hide done
                  </button>
                ),
              }}
              headerToolbar={{ start: isPhone ? "title" : "title courses", center: "", end: "hideDone today prev,next" }}
            />
          </section>
          {/* Computers: the planner, then the 7-day agenda, in one column next to the month */}
          {!isPhone && (
          <div className="planner-side">
          {emptyCard}
          {/* Nothing to switch to before there are deadlines: just the planner */}
          {(loading || hasDeadlines) && (
            <div className="seg side-switch" role="tablist" aria-label="Next to the calendar">
              <Glider className="seg-glider" selector='[aria-selected="true"]' />
              <button type="button" role="tab" aria-selected={sideTab === "week"} onClick={() => pickSideTab("week")}>
                This week
              </button>
              <button type="button" role="tab" aria-selected={sideTab === "plan"} onClick={() => pickSideTab("plan")}>
                Plan
                {openTodos > 0 && <span className="side-switch-count">{openTodos}</span>}
              </button>
            </div>
          )}
          {/* Keyed on the tab, so switching plays the slide-in (.side-pane in index.css) */}
          <div key={sideTab} className={`side-pane${sideSlide ? ` from-${sideSlide}` : ""}`}>
          {(sideTab === "plan" || (!loading && !hasDeadlines)) && (
            <PlannerPanel deadlines={deadlines ?? []} courseColors={courseColors} />
          )}
          {/* Where the sidebar goes, so the month doesn't change size when the deadlines arrive */}
          {sideTab === "week" && loading && (
            <aside className="side panel">
              <SkeletonDeadlines label="Loading deadlines." />
            </aside>
          )}
          {sideTab === "week" && hasDeadlines && (
            <CalendarSidebar
              deadlines={listed}
              courseColors={courseColors}
              today={today}
              popping={popping}
              progress={progress}
              clearedToday={clearedToday}
              onOpen={openDeadline}
              onToggleDone={toggleDone}
              onHoverDate={setHoveredDate}
              onTickAll={setTickingAll}
            />
          )}
          </div>
          </div>
          )}
        </div>
      )}
      {/* Under the phone's month. Week and Day have room for the words, so they need no list. */}
      {phoneGrid && !hours && (
        <section className="ag-sec mt-4" aria-labelledby="picked-day">
          <h2 id="picked-day" className="ag-h">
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
            <p className="ag-calm muted">Nothing due this day. Tap another day to see what's due.</p>
          ) : (
            <ul className="ag-list">
              {pickedDeadlines.map((d) => (
                <AgendaRow
                  key={d.id ?? `${d.course}-${d.title}`}
                  deadline={d}
                  color={courseColors[courseLabel(d)]}
                  popping={!!d.id && popping.has(d.id)}
                  onOpen={openDeadline}
                  onToggleDone={toggleDone}
                />
              ))}
            </ul>
          )}
          <button type="button" className="btn btn-lg btn-block" onClick={() => setSelectedDeadline(draft(pickedDay))}>
            <IconPlus />
            Add on this day
          </button>
        </section>
      )}
      {saved && dropped && (
        <SavedPopup
          saved={saved}
          courseCount={savedCourseCount}
          courseColors={courseColors}
          onCourseCount={courseCountSaved}
          // replace: so Back from Upload doesn't land on this popup again
          onAddAnother={() => navigate("/upload", { replace: true })}
          onClose={() => navigate("/", { replace: true, state: null })}
        />
      )}
      {selectedDeadline && !selectedDeadline.id && (
        <DeadlineModal
          // A fresh popup for each day, and for each line typed in search
          key={`new-${selectedDeadline.date}-${selectedDeadline.time ?? ""}-${selectedDeadline.title}`}
          deadline={selectedDeadline}
          courses={myCourses}
          onClose={() => setSelectedDeadline(null)}
          onSave={async (changes) => {
            const created = await addDeadline({ ...selectedDeadline, ...changes });
            setDeadlines((current) => [...(current ?? []), created].sort(bySchedule));
            showCourseOf(created);
            setSelectedDeadline(null);
            // Phones: show the day it went on
            if (phoneGrid) setPickedDay(created.date);
          }}
        />
      )}
      {selectedDeadline?.id && (
        <DeadlineModal
          // A fresh popup for each deadline, so its edits start from that deadline
          key={selectedDeadline.id}
          deadline={selectedDeadline}
          courses={myCourses}
          extra={selectedVotes.length > 0 && selectedVotes.map((vote) => <PollSummary key={vote.kind} vote={vote} />)}
          onClose={() => setSelectedDeadline(null)}
          // Stays open after marking done, so unsaved edits in the popup aren't lost
          // Shown at once like the sidebar's tick, and put back if saving fails (the popup then says why).
          // Waiting for the database first made the button feel stuck.
          onDone={async () => {
            // From the list's own copy: the popup's can be older (opened just before a drag was undone)
            const current = deadlines?.find((d) => d.id === selectedDeadline.id) ?? selectedDeadline;
            const done = !current.done;
            // Like the sidebar's tick: nothing for one added after it was due, which counts as on time
            const updated = { ...current, done, done_at: done && !addedAfterDue(current) ? new Date().toISOString() : null };
            replaceDeadline(updated);
            let rewardId = 0;
            if (done) {
              startPop(updated.id!);
              rewardId = celebrate(updated);
            } else if (poppingNow.current.has(updated.id!)) {
              stopPop(updated.id!);
            }
            try {
              await setDone(updated.id!, done);
              // The same coins, badge and quest news as the sidebar's tick (toggleDone). Ticking here used to pay
              // without saying so, and left the coin pill on the old balance until a reload.
              if (done) payOut(rewardId, current);
              else {
                coinsAfter().catch(() => {});
                refreshQuestsReady();
              }
            } catch (e) {
              // Same as the sidebar's tick: a failed tick stops its cross-off at once
              if (done) stopPop(updated.id!);
              replaceDeadline(current);
              setReward(null);
              throw e;
            }
          }}
          onDelete={async () => {
            await deleteDeadline(selectedDeadline.id!);
            setDragged((was) => (was?.deadline.id === selectedDeadline.id ? null : was));
            setDeadlines((current) => current?.filter((d) => d.id !== selectedDeadline.id) ?? null);
            setSelectedDeadline(null);
          }}
          // Dropped a course: delete all its dates at once instead of one by one
          courseDates={selectedDeadline.course === null ? 0 : (deadlines ?? []).filter((d) => d.course === selectedDeadline.course).length}
          onDeleteCourse={async () => {
            const course = selectedDeadline.course;
            if (course === null) return;
            await deleteCourse(course);
            setDeadlines((current) => current?.filter((d) => d.course !== course) ?? null);
            setSelectedDeadline(null);
          }}
          onSave={async (changes) => {
            await updateDeadline(selectedDeadline.id!, changes);
            replaceDeadline({ ...selectedDeadline, ...changes });
            showCourseOf({ ...selectedDeadline, ...changes });
            setSelectedDeadline(null);
          }}
        />
      )}
      {reward && (
        <DoneToast
          key={reward.id}
          reward={reward}
          colors={Object.values(courseColors)}
          onGone={clearReward}
        />
      )}
      {tickingAll && (
        <ConfirmDialog
          title={tickingAll.length === 1 ? "Tick off the late one?" : `Tick off all ${tickingAll.length} late?`}
          confirmLabel="Tick all"
          onCancel={() => setTickingAll(null)}
          onConfirm={() => {
            const late = tickingAll;
            setTickingAll(null);
            void tickAll(late);
          }}
        >
          For catching up when you join partway through a term. Ones you added after they were due count as on time,
          since they couldn't have been ticked here. You can untick any of them afterwards.
        </ConfirmDialog>
      )}
    </main>
  );
}

export default Calendar;
