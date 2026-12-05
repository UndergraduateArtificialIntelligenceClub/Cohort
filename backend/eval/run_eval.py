"""Parser eval (#109): runs the syllabus parser on every test case in this folder and scores it,
so a parser PR can show whether results got better or worse before it's merged.

Each case is a pair: <name>.txt (syllabus text) and <name>.expected.json (what should come out).
It calls extract_deadlines() directly, so it needs only GEMINI_API_KEY in backend/.env (no login, no server).

From backend/ with the venv active:
    python eval/run_eval.py                  # every case
    python eval/run_eval.py tba_and_undated  # only the cases named
    python eval/run_eval.py --show NAME      # also print what the parser returned, as expected.json
    python eval/run_eval.py --delay 5        # wait between cases, if a free key hits its rate limit
    python eval/run_eval.py --runs 3         # run everything 3 times and report the average
    python eval/run_eval.py --model NAME     # try another Gemini model without editing main.py

Full-length syllabus PDFs go in eval/private/ (<name>.pdf + <name>.expected.json). Git ignores that folder,
because the outlines can't be posted publicly. They're read the way /parse-pdf reads them and scored separately,
so the main score is the same for teammates who don't have the PDFs.

Gemini doesn't answer exactly the same way every run, so a case can lose a point now and then.
Compare scores across a couple of runs before deciding a change made things worse.
"""

import argparse
import json
import re
import sys
import time
from collections import Counter
from datetime import date
from pathlib import Path

from pypdf import PdfReader

EVAL_DIR = Path(__file__).resolve().parent
PRIVATE_DIR = EVAL_DIR / "private"
# main.py lives one folder up. Python only looks next to this script, so add backend/ to the path.
sys.path.insert(0, str(EVAL_DIR.parent))

import main as backend  # noqa: E402  (has to come after the path fix above)

# Weights are rounded to two decimals by the parser (models.round_weight), so allow that much slack.
WEIGHT_TOLERANCE = 0.011

# Every case is parsed as if it were uploaded on this day, not today (#109). The parser uses the day to pick the
# year for a syllabus that names no term, and stops fixing wrong-year dates once a term is over, so with the real
# date the same answer would score lower every month after the cases' terms end. It's the first day of Fall 2026,
# where most cases are from. A case from another term can set its own "today" in its expected.json.
EVAL_TODAY = "2026-09-01"


def norm(title: str) -> str:
    """'Assignment #2', 'assignment no. 2' and 'Assignment 2' all become 'assignment 2'."""
    t = title.lower().replace("#", " ").replace("no.", " ")
    t = re.sub(r"[^a-z0-9]+", " ", t)
    return " ".join(t.split())


def same_weight(a: float | None, b: float | None) -> bool:
    if a is None or b is None:
        return a is b
    return abs(a - b) <= WEIGHT_TOLERANCE


def normalize_course(course: str) -> str:
    """The rule the app saves courses with ("Stat 151" and "stat151" -> "STAT 151"): normalizeCourse() in
    frontend/src/lib/courses.ts and public.normalize_course() in SQL. Keep the three the same."""
    course = re.sub(r"\s+", " ", course.strip()).upper()
    return re.sub(r"^([^0-9]*[A-Z])([0-9])", r"\1 \2", course)


def fits(field: str, want, have) -> bool:
    """An expected value can be a list when more than one answer is fair (e.g. "category": ["lab", "other"]
    for research participation), so the eval doesn't fail the parser over a judgment call."""
    if isinstance(want, list):
        return any(fits(field, w, have) for w in want)
    if field == "weight":
        return same_weight(want, have)
    # The app normalizes the course before saving, so a student never sees "Stat 151", only "STAT 151".
    # A section in the name ("ENGL 103 A23") still counts as wrong: it would split one course into several.
    if field == "course" and isinstance(want, str) and isinstance(have, str):
        return normalize_course(want) == normalize_course(have)
    return want == have


def contains(a: str, b: str) -> bool:
    """'midterm' and 'midterm exam' are the same item. Checked by whole words, so 'quiz 1' doesn't match 'quiz 10'."""
    wa, wb = norm(a).split(), norm(b).split()
    short, long = (wa, wb) if len(wa) <= len(wb) else (wb, wa)
    n = len(short)
    return n > 0 and any(long[i : i + n] == short for i in range(len(long) - n + 1))


def match(expected: list[dict], got: list[dict], rules) -> tuple[list[tuple[dict, dict]], list[dict], list[dict]]:
    """Pair expected items with parsed ones. Each rule is tried over everything still unpaired before the next,
    so an exact title match is never taken by a looser rule first. Returns (pairs, missed, extra)."""
    pairs = []
    left_exp, left_got = list(expected), list(got)
    for rule in rules:
        for e in list(left_exp):
            for g in left_got:
                if rule(e, g):
                    pairs.append((e, g))
                    left_exp.remove(e)
                    left_got.remove(g)
                    break
    return pairs, left_exp, left_got


# Deadlines: same title, else a similar title on the same date, else same date and category, else a similar title
# with the same category. The second rule keeps two items due the same day from being swapped (MATH 125, Dec 1).
DEADLINE_RULES = [
    lambda e, g: norm(e["title"]) == norm(g["title"]),
    lambda e, g: contains(e["title"], g["title"]) and fits("date", e["date"], g["date"]),
    lambda e, g: fits("date", e["date"], g["date"]) and fits("category", e["category"], g["category"]),
    lambda e, g: contains(e["title"], g["title"]) and fits("category", e["category"], g["category"]),
]
# Undated items have no date, so: same title, else one title inside the other, else same category and weight.
UNDATED_RULES = [
    lambda e, g: norm(e["title"]) == norm(g["title"]),
    lambda e, g: contains(e["title"], g["title"]) and fits("category", e["category"], g["category"]),
    lambda e, g: fits("category", e["category"], g["category"])
    and e.get("weight") is not None
    and fits("weight", e["weight"], g["weight"]),
]


def check_pair(e: dict, g: dict, fields: list[str], duplicates: set[str], counts: Counter) -> list[str]:
    """What's wrong with a matched item, as readable lines. Empty means it's right.
    A field is only checked when the expected item has it, so time and course are opt-in per case.
    Also adds to counts, so the summary can say which field goes wrong most."""
    problems = []
    for field in fields:
        if field not in e:
            continue
        want, have = e[field], g.get(field)
        counts[f"{field} checked"] += 1
        if fits(field, want, have):
            counts[f"{field} right"] += 1
        else:
            problems.append(f"wrong {field}: {e['title']!r} expected {want}, got {have}")
    # The prompt asks for unique titles: eight entries all called "Unit Quizzes (1-8)" can't be told apart
    if g["title"].strip().lower() in duplicates:
        problems.append(f"duplicate title: {g['title']!r} is used for more than one item")
    return problems


def read_case(folder: Path, name: str) -> str:
    """The case's syllabus text. A PDF is read page by page with read_page(), like /parse-pdf does."""
    pdf = folder / f"{name}.pdf"
    if pdf.exists():
        return "".join(backend.read_page(page) + "\n" for page in PdfReader(pdf).pages)
    return (folder / f"{name}.txt").read_text()


def run_case(folder: Path, name: str, show: bool) -> tuple[Counter, list[str]]:
    """Prints one case's result. Returns its counts and the problems found, for the summary."""
    text = read_case(folder, name)
    expected = json.loads((folder / f"{name}.expected.json").read_text())
    exp_dl, exp_un = expected.get("deadlines", []), expected.get("undated", [])
    # A top-level "course" applies to every item in the case
    if "course" in expected:
        exp_dl = [{"course": expected["course"], **e} for e in exp_dl]
        exp_un = [{"course": expected["course"], **e} for e in exp_un]
    total = len(exp_dl) + len(exp_un)

    result = backend.extract_deadlines(text, date.fromisoformat(expected.get("today", EVAL_TODAY)))
    got_dl = [d.model_dump() for d in result.deadlines]
    got_un = [u.model_dump() for u in result.undated]

    if show:
        shown = {
            "deadlines": [{k: d[k] for k in ("title", "date", "time", "weight", "category")} for d in got_dl],
            "undated": [{k: u[k] for k in ("title", "weight", "category")} for u in got_un],
        }
        print(json.dumps(shown, indent=2))

    titles = [x["title"].strip().lower() for x in got_dl + got_un]
    duplicates = {t for t in titles if titles.count(t) > 1}

    counts = Counter(expected=total, dated=len(exp_dl))
    lines, notes = [], []
    for label, exp, got, rules, fields in [
        ("deadline", exp_dl, got_dl, DEADLINE_RULES, ["course", "date", "time", "weight", "category"]),
        ("undated", exp_un, got_un, UNDATED_RULES, ["course", "weight", "category"]),
    ]:
        pairs, missed, extras = match(exp, got, rules)
        for e, g in pairs:
            problems = check_pair(e, g, fields, duplicates, counts)
            if problems:
                lines += problems
            else:
                counts["correct"] += 1
            # Matched on date or category instead of title: not scored, but worth a look ("1: Individual Draft Copy")
            if norm(e["title"]) != norm(g["title"]):
                notes.append(f"title: expected {e['title']!r}, got {g['title']!r}")
        lines += [f"missed {label}: {e['title']!r}" for e in missed]
        lines += [f"extra {label}: {g['title']!r} ({g.get('date', 'no date')})" for g in extras]
        counts["found"] += len(pairs)
        counts["extra"] += len(extras)

    print(f"{name}: {counts['correct']}/{total} right  (found {counts['found']}/{total}, {counts['extra']} extra)")
    for line in lines:
        print(f"    {line}")
    if show:
        for note in notes:
            print(f"    note, {note}")
    return counts, lines


def percent(part: int, whole: int) -> str:
    return f"{100 * part / whole:.1f}% ({part}/{whole})" if whole else "nothing to check"


def score_of(c: Counter) -> float:
    # Extra items count against the score too, so a parser that invents deadlines can't score 100%.
    denominator = c["expected"] + c["extra"]
    return 100 * c["correct"] / denominator if denominator else 0


def print_summary(label: str, runs: list[Counter], problems: Counter) -> None:
    """One group's totals over every run: the overall score, then what it's made of."""
    c = sum(runs, Counter())
    print(f"=== {label}")
    scores = [score_of(r) for r in runs]
    spread = f" (average of {len(scores)} runs, {min(scores):.1f}% to {max(scores):.1f}%)" if len(scores) > 1 else ""
    print(f"Overall score:   {sum(scores) / len(scores):.1f}%{spread}")
    # Dates matter most: a wrong or missing date is how a student misses something. Missed items count as wrong here.
    print(f"Dates right:     {percent(c['date right'], c['dated'])} of dated items, counting missed ones as wrong")
    print(f"Items found:     {percent(c['found'], c['expected'])}")
    print(f"Extra items:     {c['extra']}")
    print("Of the items found:")
    for field in ["time", "weight", "category", "course"]:
        print(f"  {field + ' right:':<16}{percent(c[f'{field} right'], c[f'{field} checked'])}")
    if len(runs) > 1 and problems:
        # A problem in every run is a parser bug to fix. One that comes and goes is Gemini being inconsistent.
        print(f"Problems by how many of the {len(runs)} runs had them:")
        for (name, line), times in sorted(problems.items(), key=lambda item: (-item[1], item[0])):
            print(f"  {times}/{len(runs)}  {name}: {line}")
    print()


def main() -> int:
    parser = argparse.ArgumentParser(description="Score the syllabus parser on the cases in backend/eval/.")
    parser.add_argument("cases", nargs="*", help="case names to run (default: all, including eval/private/)")
    parser.add_argument("--show", action="store_true", help="print what the parser returned, and titles that differ")
    parser.add_argument("--delay", type=float, default=0, help="seconds to wait between cases")
    parser.add_argument("--runs", type=int, default=1, help="run everything this many times and report the spread")
    parser.add_argument("--model", help="Gemini model to use instead of the one in main.py")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be at least 1")

    if args.model:
        backend.MODEL = args.model

    # Same name in both folders is fine (an excerpt and its full PDF): naming it runs both.
    all_cases = [
        (folder, path.name.removesuffix(".expected.json"))
        for folder in (EVAL_DIR, PRIVATE_DIR)
        for path in sorted(folder.glob("*.expected.json"))
    ]
    names = {name for _, name in all_cases}
    unknown = [c for c in args.cases if c not in names]
    if unknown:
        print(f"No such case: {', '.join(unknown)}. Cases: {', '.join(sorted(names))}")
        return 2
    cases = [(folder, name) for folder, name in all_cases if not args.cases or name in args.cases]

    print(f"Model: {backend.MODEL}. {len(cases)} cases x {args.runs} = {len(cases) * args.runs} Gemini requests.\n")

    results = {folder: [] for folder in (EVAL_DIR, PRIVATE_DIR)}  # one Counter per run
    problems = {folder: Counter() for folder in (EVAL_DIR, PRIVATE_DIR)}  # (case, problem) -> runs that had it
    errors, first = 0, True
    for run in range(1, args.runs + 1):
        if args.runs > 1:
            print(f"--- Run {run} of {args.runs}")
        totals = {folder: Counter() for folder in results}
        for folder, name in cases:
            if not first and args.delay:
                time.sleep(args.delay)
            first = False
            if folder == PRIVATE_DIR:
                print("[private] ", end="")
            try:
                counts, lines = run_case(folder, name, args.show)
            except Exception as e:  # one bad Gemini reply shouldn't stop the other cases
                detail = getattr(e, "detail", None) or e
                print(f"{name}: ERROR {detail}")
                errors += 1
                continue
            totals[folder] += counts
            problems[folder].update((name, line) for line in set(lines))
        for folder, total in totals.items():
            if total:
                results[folder].append(total)
        print()

    for folder, label in [(EVAL_DIR, "Public cases"), (PRIVATE_DIR, "Private cases (full PDFs, only on this computer)")]:
        if results[folder]:
            print_summary(label, results[folder], problems[folder])
    if errors:
        print(f"{errors} case run(s) errored and aren't in the score. Run them again.")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
