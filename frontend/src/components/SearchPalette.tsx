import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { trySecretCode } from "../lib/coins";
import { AURA_COLORS, burstConfetti } from "../lib/confetti";
import { assignColors, colorMap, loadCourseColors, PERSONAL_COLOR } from "../lib/courseColors";
import { courseLabel, isPersonal } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import { logOut } from "../lib/logout";
import { bySchedule, dayLabel, timeLabel, todayISO } from "../lib/planner";
import { deadlineWords, matchScore, parseQuickAdd, searchWords, type QuickAdd } from "../lib/search";
import { useDialog } from "../lib/useDialog";
import type { Deadline } from "../types";
import {
  IconCalendar,
  IconCoin,
  IconFile,
  IconListCheck,
  IconLogout,
  IconPlus,
  IconQr,
  IconSearch,
  IconSparkle,
  IconTrophy,
  IconUpload,
  IconUserCircle,
  IconUsers,
} from "./Icons";

// Search (⌘K / Ctrl+K from lib/useSearchShortcut.ts, or the search button in the top bar): find a deadline, go to a page, or add a deadline by
// typing it ("cmput 174 quiz 4 fri 2pm"). The rules are in lib/search.ts. App.tsx owns whether it's open; the
// calendar opens what's picked here (Calendar.tsx reads CalendarRequest). Styles are "Search" in index.css.

// What the calendar is asked to do when it's opened from here: open a deadline's popup, or the Add popup filled in
export type CalendarRequest = { open: string } | { add: Deadline };

// The secret badge's code (20261230150000_member_numbers_secret_badge.sql) is checked only when Enter would otherwise
// add an undated deadline named after what was typed, which is what a code looks like here. Never say so in the app.
const looksLikeCode = (query: string) => /^[\p{L}\p{N}][\p{L}\p{N} '!.-]{3,39}$/u.test(query.trim());

// With nothing typed: this many of the next things due
const UPCOMING = 5;
// While searching: at most this many deadlines, so pages and actions stay in reach
const MAX_DEADLINES = 12;

// searchOnly: found by typing, but left out of the short list shown before anything is typed
type Page = { label: string; to: string; icon: ReactNode; keywords: string; searchOnly?: boolean };
type Action = { id: "add" | "logout"; label: string; icon: ReactNode; keywords: string };

const PAGES: Page[] = [
  { label: "Calendar", to: "/", icon: <IconCalendar size={16} />, keywords: "home today week month schedule agenda" },
  { label: "Upload a syllabus", to: "/upload", icon: <IconUpload size={16} />, keywords: "add course pdf import canvas library" },
  { label: "Day planner", to: "/?view=plan", icon: <IconListCheck size={16} />, keywords: "plan today later to do todo list", searchOnly: true },
  { label: "Classmates", to: "/classmates", icon: <IconUsers size={16} />, keywords: "study buddy chat friends match group" },
  { label: "Friends", to: "/classmates", icon: <IconQr size={16} />, keywords: "add friend invite link qr code scan", searchOnly: true },
  { label: "Locker", to: "/locker", icon: <IconTrophy size={16} />, keywords: "rewards coins quests shop badges streak" },
  { label: "Quests", to: "/locker?tab=quests", icon: <IconTrophy size={16} />, keywords: "weekly starter challenges earn coins rewards locker", searchOnly: true },
  { label: "Shop", to: "/locker?tab=shop", icon: <IconCoin size={16} />, keywords: "buy spend coins themes skins fonts frames name colors titles confetti store looks", searchOnly: true },
  { label: "Badges", to: "/locker?tab=badges", icon: <IconSparkle size={16} />, keywords: "achievements earned pin profile rewards locker", searchOnly: true },
  { label: "Coin history", to: "/locker?history=1", icon: <IconCoin size={16} />, keywords: "coins ledger earned spent balance", searchOnly: true },
  { label: "Manage account", to: "/account", icon: <IconUserCircle size={16} />, keywords: "settings profile notifications password delete" },
  { label: "Term wrapped", to: "/wrapped", icon: <IconFile size={16} />, keywords: "summary recap end of term stats" },
  { label: "Terms", to: "/terms", icon: <IconFile size={16} />, keywords: "terms of service legal rules" },
  { label: "Privacy", to: "/privacy", icon: <IconFile size={16} />, keywords: "privacy policy data legal" },
];

const ACTIONS: Action[] = [
  { id: "add", label: "Add a deadline", icon: <IconPlus size={16} />, keywords: "new create personal event date reminder" },
  { id: "logout", label: "Log out", icon: <IconLogout size={16} />, keywords: "sign out logout leave" },
];

type SavedDeadline = Deadline & { id: string };

type Row =
  | { kind: "add"; key: string; add: QuickAdd }
  | { kind: "deadline"; key: string; deadline: SavedDeadline }
  | { kind: "page"; key: string; page: Page }
  | { kind: "action"; key: string; action: Action };

type Group = { label: string; rows: Row[] };

type Loaded = { deadlines: SavedDeadline[]; colors: Record<string, string>; courses: string[] };

function results(query: string, loaded: Loaded | null, today: string): Group[] {
  const words = searchWords(query);
  const deadlineRow = (d: SavedDeadline): Row => ({ kind: "deadline", key: `d-${d.id}`, deadline: d });
  const pageRow = (page: Page): Row => ({ kind: "page", key: `p-${page.label}`, page });
  const actionRow = (action: Action): Row => ({ kind: "action", key: `a-${action.id}`, action });

  // Nothing typed: what's coming up next, and every page
  if (words.length === 0) {
    const upcoming = (loaded?.deadlines ?? []).filter((d) => !d.done && d.date >= today).slice(0, UPCOMING);
    return [
      { label: "Up next", rows: upcoming.map(deadlineRow) },
      { label: "Go to", rows: PAGES.filter((p) => !p.searchOnly).map(pageRow) },
    ].filter((g) => g.rows.length > 0);
  }

  const deadlines = (loaded?.deadlines ?? [])
    .map((d) => ({ d, s: matchScore(words, d.title, deadlineWords(d)) }))
    .filter((m) => m.s > 0)
    .sort(
      (a, b) =>
        b.s - a.s ||
        Number(a.d.done ?? false) - Number(b.d.done ?? false) ||
        // Still to come before already passed; the soonest first, then the most recent
        Number(a.d.date < today) - Number(b.d.date < today) ||
        (a.d.date < today ? -bySchedule(a.d, b.d) : bySchedule(a.d, b.d))
    )
    .slice(0, MAX_DEADLINES);
  const pages = PAGES.map((p) => ({ p, s: matchScore(words, p.label, p.keywords) })).filter((m) => m.s > 0);
  const actions = ACTIONS.map((a) => ({ a, s: matchScore(words, a.label, a.keywords) })).filter((m) => m.s > 0);
  const best = (scores: { s: number }[]) => Math.max(0, ...scores.map((m) => m.s));

  const quick = parseQuickAdd(query, today, loaded?.courses);
  const add: Group & { best: number } = {
    label: "Add",
    // A typed date or time ("fri", "2pm") means adding, so it goes first. Without one it's a search, and adding
    // what was typed is the last thing offered.
    best: quick?.dated ? Infinity : -1,
    rows: quick ? [{ kind: "add", key: "add", add: quick }] : [],
  };

  // The group with the closest match goes first, so "upload" puts the Upload page above a lab called "Upload…"
  return [
    add,
    { label: "Deadlines", best: best(deadlines), rows: deadlines.map((m) => deadlineRow(m.d)) },
    { label: "Go to", best: best(pages), rows: pages.sort((a, b) => b.s - a.s).map((m) => pageRow(m.p)) },
    { label: "Actions", best: best(actions), rows: actions.sort((a, b) => b.s - a.s).map((m) => actionRow(m.a)) },
  ]
    .filter((g) => g.rows.length > 0)
    .sort((a, b) => b.best - a.best)
    .map(({ label, rows }) => ({ label, rows }));
}

// Mounted fresh on every open, so the box starts empty and the deadlines are current
function SearchPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const id = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [today] = useState(todayISO);
  const listRef = useRef<HTMLDivElement>(null);
  // Arrow keys scroll the highlighted row into view; the mouse is already on it
  const scrollToActive = useRef(false);
  const { ref, backdrop } = useDialog({ onEscape: onClose, onBackdrop: onClose });

  useEffect(() => {
    let stale = false;
    Promise.all([loadDeadlines(), loadCourseColors().catch(() => ({}))])
      .then(([all, saved]) => {
        if (stale) return;
        const deadlines = all.filter((d): d is SavedDeadline => Boolean(d.id)).sort(bySchedule);
        const colors = colorMap(deadlines, assignColors(deadlines, saved).choices);
        const courses = [...new Set(deadlines.flatMap((d) => (d.course === null ? [] : [d.course])))];
        setLoaded({ deadlines, colors, courses });
      })
      .catch((err) => {
        console.error(err);
        if (!stale) setLoadFailed(true);
      });
    return () => {
      stale = true;
    };
  }, []);

  const groups = useMemo(() => results(query, loaded, today), [query, loaded, today]);
  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const positions = useMemo(() => new Map(rows.map((row, i) => [row.key, i])), [rows]);
  const active = rows.length === 0 ? -1 : Math.min(activeIndex, rows.length - 1);
  const activeRow = active === -1 ? null : rows[active];
  const optionId = (row: Row) => `${id}-${row.key}`;

  useLayoutEffect(() => {
    if (!scrollToActive.current || !activeRow) return;
    scrollToActive.current = false;
    // Back at the top: show the first group's heading too
    if (active === 0) listRef.current?.scrollTo({ top: 0 });
    else document.getElementById(optionId(activeRow))?.scrollIntoView({ block: "nearest" });
  });

  function choose(row: Row) {
    const ask = (request: CalendarRequest) => navigate("/", { state: request });
    if (row.kind === "add") ask({ add: row.add.deadline });
    else if (row.kind === "deadline") ask({ open: row.deadline.id });
    else if (row.kind === "page") navigate(row.page.to);
    else if (row.action.id === "add") {
      ask({ add: { course: "", title: "", date: today, category: "assignment", source_text: null, weight: null } });
    } else logOut().catch(console.error);
    onClose();
  }

  function move(by: number) {
    if (rows.length === 0) return;
    scrollToActive.current = true;
    setActiveIndex((active + by + rows.length) % rows.length);
  }

  // Enter on what could be the secret code: check it first. Right, and the badge is handed out and the Locker opens
  // on it; wrong (nearly always), and Enter does what it would have done.
  const checking = useRef(false);
  async function enter(row: Row) {
    if (row.kind !== "add" || row.add.dated || !looksLikeCode(query)) return choose(row);
    if (checking.current) return;
    checking.current = true;
    const found = await trySecretCode(query).catch(() => false);
    checking.current = false;
    if (!found) return choose(row);
    burstConfetti(window.innerWidth / 2, window.innerHeight / 3, AURA_COLORS, { count: 90 });
    // The Locker hands the badge out (sync_rewards()) and shows it as New, even if it's already open
    navigate("/locker?tab=badges", { state: { secretFound: Date.now() } });
    onClose();
  }

  function onInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter" && activeRow) {
      e.preventDefault();
      void enter(activeRow);
    }
  }

  // At the end of <body>, like Sheet.tsx: inside the frosted top bar, "position: fixed" would be measured from it
  return createPortal(
    <div className="overlay search-overlay" {...backdrop}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="search"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="search-field">
          <IconSearch size={18} />
          <input
            className="search-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={activeRow ? optionId(activeRow) : undefined}
            aria-label="Search or add a deadline"
            placeholder="Search, or add “cmput 174 quiz fri 2pm”"
            autoFocus
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
              scrollToActive.current = true;
            }}
            onKeyDown={onInputKeyDown}
          />
          <button type="button" className="btn btn-quiet btn-sm search-cancel" onClick={onClose}>
            Cancel
          </button>
        </div>

        <div ref={listRef} id={`${id}-list`} role="listbox" aria-label="Results" className="search-list" hidden={rows.length === 0}>
          {groups.map((group) => (
            <div key={group.label} role="group" aria-labelledby={`${id}-${group.label}`}>
              <div id={`${id}-${group.label}`} role="presentation" className="search-heading">
                {group.label}
              </div>
              {group.rows.map((row) => {
                const i = positions.get(row.key) ?? 0;
                return (
                  <div
                    key={row.key}
                    id={optionId(row)}
                    role="option"
                    aria-selected={i === active}
                    className="search-row"
                    onPointerMove={() => i !== active && setActiveIndex(i)}
                    // Keep focus (and the phone keyboard) in the search box
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(row)}
                  >
                    <RowContent row={row} colors={loaded?.colors ?? {}} today={today} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {rows.length === 0 && (
          <p className="search-note" role="status">
            No results for “{query.trim()}”
          </p>
        )}
        {loadFailed && query.trim() !== "" && (
          <p className="search-note" role="status">
            Your deadlines didn't load, so only pages were searched.
          </p>
        )}
      </div>
    </div>,
    document.body
  );
}

// "Fri · 2:00 PM"
function when(d: Deadline, today: string): string {
  return d.time ? `${dayLabel(d.date, today)} · ${timeLabel(d.time)}` : dayLabel(d.date, today);
}

function Dot({ color }: { color?: string }) {
  return <span className="search-dot" style={color ? ({ "--dot": color } as CSSProperties) : undefined} aria-hidden="true" />;
}

function RowContent({ row, colors, today }: { row: Row; colors: Record<string, string>; today: string }) {
  if (row.kind === "add") {
    const d = row.add.deadline;
    return (
      <>
        <span className="search-icon">
          <IconPlus size={16} />
        </span>
        <span className="search-label">
          Add “{d.title}”
          {/* A school item with no course yet gets one in the Add popup */}
          <span className="search-sub">{isPersonal(d) ? "Personal" : d.course || "Pick a course"}</span>
        </span>
        <span className="search-meta">{when(d, today)}</span>
      </>
    );
  }
  if (row.kind === "deadline") {
    const d = row.deadline;
    return (
      <>
        <Dot color={isPersonal(d) ? PERSONAL_COLOR : colors[courseLabel(d)]} />
        <span className="search-label" data-done={d.done || undefined}>
          {d.title}
          {d.done && <span className="sr-only"> (done)</span>}
          <span className="search-sub">{courseLabel(d)}</span>
        </span>
        <span className="search-meta">{when(d, today)}</span>
      </>
    );
  }
  const { label, icon } = row.kind === "page" ? row.page : row.action;
  return (
    <>
      <span className="search-icon">{icon}</span>
      <span className="search-label">{label}</span>
    </>
  );
}

export default SearchPalette;
