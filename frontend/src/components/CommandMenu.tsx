import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { assignColors, colorMap, loadCourseColors } from "../lib/courseColors";
import { courseLabel, isPersonal } from "../lib/courses";
import { loadDeadlines } from "../lib/deadlines";
import { logOut } from "../lib/logout";
import { bySchedule, longDate, todayISO } from "../lib/planner";
import type { Deadline } from "../types";
import { EmptyState } from "./ui";
import {
  IconCalendar,
  IconFile,
  IconLogout,
  IconPlus,
  IconSearch,
  IconUpload,
  IconUser,
  IconUserCircle,
  IconUsers,
} from "./Icons";

// The search palette (⌘K / Ctrl K, or the search button in the top bar): find a deadline, jump to a page, or
// do one of the few things that live elsewhere (add a date, log out), all from one input. App.tsx mounts it
// and owns whether it's open. Styles are the "Command menu" section at the end of index.css.

// Matches the closing animation in index.css (.cmdk[data-state="closing"]), so it's gone once it has faded
const CLOSE_MS = 150;
// With nothing typed: this many of the next things due
const UPCOMING = 5;
// While searching: at most this many deadlines, so pages and actions stay in reach
const MAX_DEADLINES = 12;

const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);

// ---------- What can be found ----------

type Page = { label: string; to: string; state?: object; icon: ReactNode; keywords: string };
type Action = { id: "add" | "logout"; label: string; icon: ReactNode; keywords: string };

const PAGES: Page[] = [
  { label: "Calendar", to: "/", icon: <IconCalendar />, keywords: "home today week schedule agenda" },
  { label: "Month view", to: "/", state: { view: "month" }, icon: <IconGrid />, keywords: "month grid calendar" },
  { label: "Upload a syllabus", to: "/upload", icon: <IconUpload />, keywords: "add course pdf import canvas" },
  { label: "Study buddy", to: "/study-buddy", icon: <IconUsers />, keywords: "chat friends match classmates" },
  { label: "Manage account", to: "/account", icon: <IconUserCircle />, keywords: "settings profile notifications email password delete" },
  { label: "Term wrapped", to: "/wrapped", icon: <IconSparkles />, keywords: "summary recap end of term stats" },
  { label: "Terms", to: "/terms", icon: <IconFile />, keywords: "terms of service legal rules" },
  { label: "Privacy", to: "/privacy", icon: <IconShield />, keywords: "privacy policy data legal" },
];

const ACTIONS: Action[] = [
  { id: "add", label: "Add a deadline", icon: <IconPlus />, keywords: "new create personal event deadline reminder" },
  { id: "logout", label: "Log out", icon: <IconLogout />, keywords: "sign out logout leave" },
];

type SavedDeadline = Deadline & { id: string };

type Row =
  | { kind: "deadline"; key: string; deadline: SavedDeadline; color: string }
  | { kind: "page"; key: string; page: Page }
  | { kind: "action"; key: string; action: Action };

type Group = { label: string; rows: Row[] };

type Loaded = { deadlines: SavedDeadline[]; colors: Record<string, string>; today: string };

// ---------- Matching ----------
// Every word typed has to turn up somewhere; where it turns up decides the order. The start of the title beats
// the start of any word (course, category, keywords), which beats anywhere inside a word, which beats the
// letters appearing in order in the title ("asgn" finds "Assignment").

const WORD_CHAR = /[\p{L}\p{N}]/u;

function startsAWord(text: string, word: string): boolean {
  for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
    if (i === 0 || !WORD_CHAR.test(text[i - 1])) return true;
  }
  return false;
}

function inOrder(text: string, word: string): boolean {
  let at = 0;
  for (const char of word) {
    at = text.indexOf(char, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

// 0 means no match
function score(words: string[], label: string, rest: string): number {
  const title = label.toLowerCase();
  const all = `${title} ${rest.toLowerCase()}`;
  let total = 0;
  for (const word of words) {
    const s = title.startsWith(word)
      ? 4
      : startsAWord(all, word)
        ? 3
        : all.includes(word)
          ? 2
          : word.length >= 3 && inOrder(title, word)
            ? 1
            : 0;
    if (s === 0) return 0;
    total += s;
  }
  return total;
}

// Course, category and a few words people search by, after the title. The course is there twice, with and
// without its space, so "cmput174" finds "CMPUT 174".
function deadlineWords(d: SavedDeadline): string {
  const course = courseLabel(d);
  const exam = d.category === "midterm" || d.category === "final" ? "exam" : "";
  return `${course} ${course.replace(/\s+/g, "")} ${d.category} ${exam}`;
}

function results(query: string, loaded: Loaded | null): Group[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const today = loaded?.today ?? "";
  const deadlineRow = (d: SavedDeadline): Row => ({
    kind: "deadline",
    key: `d-${d.id}`,
    deadline: d,
    color: loaded?.colors[courseLabel(d)] ?? "",
  });
  const pageRow = (page: Page): Row => ({ kind: "page", key: `p-${page.label}`, page });
  const actionRow = (action: Action): Row => ({ kind: "action", key: `a-${action.id}`, action });

  // Nothing typed: what's coming up next, and every page
  if (words.length === 0) {
    const upcoming = (loaded?.deadlines ?? [])
      .filter((d) => !d.done && d.date >= today)
      .slice(0, UPCOMING)
      .map(deadlineRow);
    return [
      { label: "Up next", rows: upcoming },
      { label: "Go to", rows: PAGES.map(pageRow) },
    ].filter((g) => g.rows.length > 0);
  }

  const deadlines = (loaded?.deadlines ?? [])
    .map((d) => ({ d, s: score(words, d.title, deadlineWords(d)) }))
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
  const pages = PAGES.map((p) => ({ p, s: score(words, p.label, p.keywords) })).filter((m) => m.s > 0);
  const actions = ACTIONS.map((a) => ({ a, s: score(words, a.label, a.keywords) })).filter((m) => m.s > 0);
  const best = (scores: { s: number }[]) => Math.max(0, ...scores.map((m) => m.s));

  // The group with the closest match goes first, so "upload" puts the Upload page above a lab called "Upload…"
  return [
    { label: "Deadlines", best: best(deadlines), rows: deadlines.map((m) => deadlineRow(m.d)) },
    { label: "Go to", best: best(pages), rows: pages.sort((a, b) => b.s - a.s).map((m) => pageRow(m.p)) },
    { label: "Actions", best: best(actions), rows: actions.sort((a, b) => b.s - a.s).map((m) => actionRow(m.a)) },
  ]
    .filter((g) => g.rows.length > 0)
    .sort((a, b) => b.best - a.best)
    .map(({ label, rows }) => ({ label, rows }));
}

// ---------- The palette ----------

type Props = { open: boolean; onClose: () => void };

// Stays on screen for a moment after `open` turns false, so it can shrink away instead of vanishing
export default function CommandMenu({ open, onClose }: Props) {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);

  useEffect(() => {
    if (open || !shown) return;
    const timer = window.setTimeout(() => setShown(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open, shown]);

  if (!shown) return null;
  // At the end of <body>, like Sheet.tsx: inside the frosted top bar, "position: fixed" would be measured from it
  return createPortal(<Palette closing={!open} onClose={onClose} />, document.body);
}

// ⌘K on a Mac, Ctrl+K elsewhere, from anywhere in the app: opens the palette, or closes it again.
// Kept next to the palette it opens; App.tsx calls it. Fast refresh reloads this file in full, which is fine.
// eslint-disable-next-line react-refresh/only-export-components
export function useCommandMenuShortcut(setOpen: Dispatch<SetStateAction<boolean>>) {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Chrome's autofill sends keydown events with no key
      if (typeof e.key !== "string" || e.key.toLowerCase() !== "k") return;
      if (!(IS_MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey || e.repeat) return;
      e.preventDefault();
      setOpen((wasOpen) => !wasOpen);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);
}

// Mounted fresh on every open, so the search box starts empty and the deadlines are current
function Palette({ closing, onClose }: { closing: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const id = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // Rows rise in one after another when the palette opens, and never again once you start typing
  const [intro, setIntro] = useState(true);

  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const glideRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowEls = useRef(new Map<string, HTMLElement>());
  const openerRef = useRef<Element | null>(null);
  // How the highlight gets to its next row: glide (arrow keys, hover), jump (typing changed the list), and
  // whether to scroll the row into view (only for the keyboard; the mouse is already on it)
  const moveRef = useRef<{ jump: boolean; scroll: boolean }>({ jump: true, scroll: false });

  const groups = useMemo(() => results(query, loaded), [query, loaded]);
  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const positions = useMemo(() => new Map(rows.map((row, i) => [row.key, i])), [rows]);
  const active = rows.length === 0 ? -1 : Math.min(activeIndex, rows.length - 1);
  const activeRow = active === -1 ? null : rows[active];
  const optionId = (row: Row) => `${id}-${row.key}`;

  // Remember what had focus (the search button, or the page for ⌘K) and take it
  useLayoutEffect(() => {
    openerRef.current = document.activeElement;
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  // Closing: give focus back, unless something else (say the calendar's popup) has already taken it
  useEffect(() => {
    if (!closing) {
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    const opener = openerRef.current;
    const now = document.activeElement;
    const ours = now === null || now === document.body || dialogRef.current?.contains(now);
    if (ours && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  }, [closing]);

  useEffect(() => {
    let stale = false;
    Promise.all([loadDeadlines(), loadCourseColors().catch(() => ({}))])
      .then(([all, saved]) => {
        if (stale) return;
        // The list reshuffles as deadlines arrive, so the highlight jumps to its new row instead of gliding
        moveRef.current = { jump: true, scroll: false };
        const deadlines = all.filter((d): d is SavedDeadline => Boolean(d.id)).sort(bySchedule);
        const colors = colorMap(deadlines, assignColors(deadlines, saved).choices);
        setLoaded({ deadlines, colors, today: todayISO() });
      })
      .catch((err) => {
        console.error(err);
        if (!stale) setLoadFailed(true);
      });
    return () => {
      stale = true;
    };
  }, []);

  // Slide the highlight under the active row. It's moved directly, not through state, so it can glide.
  const activeKey = activeRow?.key;
  useLayoutEffect(() => {
    const glide = glideRef.current;
    const row = activeKey ? rowEls.current.get(activeKey) : undefined;
    if (!glide) return;
    if (!row) {
      glide.style.opacity = "0";
      moveRef.current.jump = true;
      return;
    }
    const { jump, scroll } = moveRef.current;
    glide.style.transitionDuration = jump ? "0s" : "";
    glide.style.transform = `translateY(${row.offsetTop}px)`;
    glide.style.height = `${row.offsetHeight}px`;
    glide.style.opacity = "1";
    // Back at the top (typing resets to the first row): show its group heading too
    if (scroll && active === 0 && listRef.current) listRef.current.scrollTop = 0;
    else if (scroll) row.scrollIntoView({ block: "nearest" });
    moveRef.current = { jump: false, scroll: false };
  }, [activeKey, active, rows]);

  function choose(row: Row) {
    if (row.kind === "deadline") navigate("/", { state: { open: row.deadline.id } });
    else if (row.kind === "page") navigate(row.page.to, row.page.state ? { state: row.page.state } : undefined);
    else if (row.action.id === "add") navigate("/", { state: { draft: {} } });
    else logOut().catch(console.error);
    onClose();
  }

  function move(by: number) {
    if (rows.length === 0) return;
    moveRef.current = { jump: false, scroll: true };
    setActiveIndex((active + by + rows.length) % rows.length);
  }

  function hover(index: number) {
    if (index === active) return;
    moveRef.current = { jump: false, scroll: false };
    setActiveIndex(index);
  }

  function onInputKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter" && activeRow) {
      e.preventDefault();
      choose(activeRow);
    }
  }

  // Escape closes, and Tab stays inside (the input, and Cancel on phones)
  function onDialogKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      // Don't let a popup underneath (Sheet.tsx listens on window) close as well
      e.stopPropagation();
      onClose();
    } else if (e.key === "Tab") {
      const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button")].filter(
        (el) => el.offsetParent !== null
      );
      const at = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  }

  return (
    <div className="cmdk-scrim" data-state={closing ? "closing" : "open"} onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="cmdk"
        data-state={closing ? "closing" : "open"}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <div className="cmdk-field">
          <IconSearch size={20} className="cmdk-field-icon" />
          <input
            ref={inputRef}
            className="cmdk-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={activeRow ? optionId(activeRow) : undefined}
            aria-label="Search deadlines, pages and actions"
            placeholder="Search deadlines, pages, actions"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
              setIntro(false);
              moveRef.current = { jump: true, scroll: true };
            }}
            onKeyDown={onInputKeyDown}
          />
          <kbd className="cmdk-key" aria-hidden="true">
            {IS_MAC ? "⌘K" : "Ctrl K"}
          </kbd>
          <button type="button" className="cmdk-cancel" onClick={onClose}>
            Cancel
          </button>
        </div>

        <div
          ref={listRef}
          id={`${id}-list`}
          role="listbox"
          aria-label="Results"
          className="cmdk-list"
          data-intro={intro || undefined}
          hidden={rows.length === 0}
        >
          <div ref={glideRef} className="cmdk-glide" aria-hidden="true" />
          {groups.map((group) => (
            <div key={group.label} role="group" aria-labelledby={`${id}-${group.label}`} className="cmdk-group">
              <div id={`${id}-${group.label}`} role="presentation" className="cmdk-heading">
                {group.label}
              </div>
              {group.rows.map((row) => {
                const i = positions.get(row.key) ?? 0;
                return (
                  <div
                    key={row.key}
                    id={optionId(row)}
                    ref={(el) => {
                      if (el) rowEls.current.set(row.key, el);
                      return () => {
                        rowEls.current.delete(row.key);
                      };
                    }}
                    role="option"
                    aria-selected={i === active}
                    className="cmdk-row"
                    style={{ "--i": Math.min(i, 10) } as CSSProperties}
                    onPointerMove={() => hover(i)}
                    onPointerDown={() => hover(i)}
                    // Keep focus (and the phone keyboard) in the search box
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(row)}
                  >
                    <RowContent row={row} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {/* Nothing found: say what was searched, and when the deadlines didn't load, that they weren't part of it */}
        {rows.length === 0 && (
          <EmptyState
            className="cmdk-empty"
            tone="quiet"
            role="status"
            icon={<IconSearch size={20} />}
            titleAs="p"
            title={`No results for “${query.trim()}”`}
            text={loadFailed && "Your deadlines didn't load, so only pages were searched."}
          />
        )}
        {rows.length > 0 && loadFailed && query.trim() !== "" && (
          <p className="cmdk-note" role="status">
            Your deadlines didn't load, so only pages were searched.
          </p>
        )}
      </div>
    </div>
  );
}

function RowContent({ row }: { row: Row }) {
  if (row.kind === "deadline") {
    const d = row.deadline;
    return (
      <>
        {/* A personal item gets a person icon instead of a color dot and the word "Personal" */}
        {isPersonal(d) ? (
          <span className="cmdk-dot cmdk-personal" aria-hidden="true">
            <IconUser size={13} />
          </span>
        ) : (
          <span
            className="cmdk-dot"
            style={row.color ? ({ "--dot": row.color } as CSSProperties) : undefined}
            aria-hidden="true"
          />
        )}
        <span className="cmdk-label" data-done={d.done || undefined}>
          {d.title}
          {d.done && <span className="sr-only"> (done)</span>}
          {isPersonal(d) ? <span className="sr-only"> (personal)</span> : <span className="cmdk-sub">{courseLabel(d)}</span>}
        </span>
        <span className="cmdk-meta">{longDate(d.date)}</span>
      </>
    );
  }
  const { label, icon } = row.kind === "page" ? row.page : row.action;
  return (
    <>
      <span className="cmdk-icon">{icon}</span>
      <span className="cmdk-label">{label}</span>
    </>
  );
}

// ---------- Icons only this menu uses, in the same line style as Icons.tsx ----------

function LineIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="flex-none"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function IconGrid() {
  return (
    <LineIcon>
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
    </LineIcon>
  );
}

function IconSparkles() {
  return (
    <LineIcon>
      <path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" />
      <path d="M20 2v4M22 4h-4" />
    </LineIcon>
  );
}

function IconShield() {
  return (
    <LineIcon>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
    </LineIcon>
  );
}
