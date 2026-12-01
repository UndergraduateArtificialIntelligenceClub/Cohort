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

Gemini doesn't answer exactly the same way every run, so a case can lose a point now and then.
Compare scores across a couple of runs before deciding a change made things worse.
"""

import argparse
import json
import re
import sys
import time
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
# main.py lives one folder up. Python only looks next to this script, so add backend/ to the path.
sys.path.insert(0, str(EVAL_DIR.parent))

from main import extract_deadlines  # noqa: E402  (has to come after the path fix above)

# Weights are rounded to two decimals by the parser (models.round_weight), so allow that much slack.
WEIGHT_TOLERANCE = 0.011


def norm(title: str) -> str:
    """'Assignment #2', 'assignment no. 2' and 'Assignment 2' all become 'assignment 2'."""
    t = title.lower().replace("#", " ").replace("no.", " ")
    t = re.sub(r"[^a-z0-9]+", " ", t)
    return " ".join(t.split())


def same_weight(a: float | None, b: float | None) -> bool:
    if a is None or b is None:
        return a is b
    return abs(a - b) <= WEIGHT_TOLERANCE


def fits(field: str, want, have) -> bool:
    """An expected value can be a list when more than one answer is fair (e.g. "category": ["lab", "other"]
    for research participation), so the eval doesn't fail the parser over a judgment call."""
    if isinstance(want, list):
        return any(fits(field, w, have) for w in want)
    return same_weight(want, have) if field == "weight" else want == have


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


# Deadlines: same title, else same date and category, else one title inside the other with the same category.
DEADLINE_RULES = [
    lambda e, g: norm(e["title"]) == norm(g["title"]),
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


def check_pair(e: dict, g: dict, fields: list[str], duplicates: set[str]) -> list[str]:
    """What's wrong with a matched item, as readable lines. Empty means it's right.
    A field is only checked when the expected item has it, so time and course are opt-in per case."""
    problems = []
    for field in fields:
        if field not in e:
            continue
        want, have = e[field], g.get(field)
        if not fits(field, want, have):
            problems.append(f"wrong {field}: {e['title']!r} expected {want}, got {have}")
    # The prompt asks for unique titles: eight entries all called "Unit Quizzes (1-8)" can't be told apart
    if g["title"].strip().lower() in duplicates:
        problems.append(f"duplicate title: {g['title']!r} is used for more than one item")
    return problems


def run_case(name: str, show: bool) -> tuple[int, int, int]:
    """Prints one case's result. Returns (correct, expected, extra) for the overall score."""
    text = (EVAL_DIR / f"{name}.txt").read_text()
    expected = json.loads((EVAL_DIR / f"{name}.expected.json").read_text())
    exp_dl, exp_un = expected.get("deadlines", []), expected.get("undated", [])
    # A top-level "course" applies to every item in the case
    if "course" in expected:
        exp_dl = [{"course": expected["course"], **e} for e in exp_dl]
        exp_un = [{"course": expected["course"], **e} for e in exp_un]
    total = len(exp_dl) + len(exp_un)

    result = extract_deadlines(text)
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

    lines, notes, correct, extra = [], [], 0, 0
    for label, exp, got, rules, fields in [
        ("deadline", exp_dl, got_dl, DEADLINE_RULES, ["course", "date", "time", "weight", "category"]),
        ("undated", exp_un, got_un, UNDATED_RULES, ["course", "weight", "category"]),
    ]:
        pairs, missed, extras = match(exp, got, rules)
        for e, g in pairs:
            problems = check_pair(e, g, fields, duplicates)
            if problems:
                lines += problems
            else:
                correct += 1
            # Matched on date or category instead of title: not scored, but worth a look ("1: Individual Draft Copy")
            if norm(e["title"]) != norm(g["title"]):
                notes.append(f"title: expected {e['title']!r}, got {g['title']!r}")
        lines += [f"missed {label}: {e['title']!r}" for e in missed]
        lines += [f"extra {label}: {g['title']!r} ({g.get('date', 'no date')})" for g in extras]
        extra += len(extras)

    found = total - sum(1 for line in lines if line.startswith("missed"))
    print(f"{name}: {correct}/{total} right  (found {found}/{total}, {extra} extra)")
    for line in lines:
        print(f"    {line}")
    if show:
        for note in notes:
            print(f"    note, {note}")
    return correct, total, extra


def main() -> int:
    parser = argparse.ArgumentParser(description="Score the syllabus parser on the cases in backend/eval/.")
    parser.add_argument("cases", nargs="*", help="case names to run (default: all)")
    parser.add_argument("--show", action="store_true", help="print what the parser returned, and titles that differ")
    parser.add_argument("--delay", type=float, default=0, help="seconds to wait between cases")
    parser.add_argument("--runs", type=int, default=1, help="run everything this many times and report the spread")
    args = parser.parse_args()

    all_cases = sorted(p.name.removesuffix(".expected.json") for p in EVAL_DIR.glob("*.expected.json"))
    cases = args.cases or all_cases
    unknown = [c for c in cases if c not in all_cases]
    if unknown:
        print(f"No such case: {', '.join(unknown)}. Cases: {', '.join(all_cases)}")
        return 2

    scores, errors, first = [], 0, True
    for run in range(1, args.runs + 1):
        if args.runs > 1:
            print(f"--- Run {run} of {args.runs}")
        correct = expected = extra = 0
        for name in cases:
            if not first and args.delay:
                time.sleep(args.delay)
            first = False
            try:
                c, t, x = run_case(name, args.show)
            except Exception as e:  # one bad Gemini reply shouldn't stop the other cases
                detail = getattr(e, "detail", None) or e
                print(f"{name}: ERROR {detail}")
                errors += 1
                continue
            correct, expected, extra = correct + c, expected + t, extra + x

        # Extra items count against the score too, so a parser that invents deadlines can't score 100%.
        denominator = expected + extra
        score = 100 * correct / denominator if denominator else 0
        scores.append(score)
        print()
        print(f"Overall: {correct}/{expected} expected items right, {extra} extra -> score {score:.1f}%")
        print()

    if args.runs > 1:
        # Gemini varies between runs, so compare averages, not single runs, when judging a parser change.
        mean = sum(scores) / len(scores)
        print(f"Over {args.runs} runs: average {mean:.1f}%, lowest {min(scores):.1f}%, highest {max(scores):.1f}%")
    if errors:
        print(f"{errors} case run(s) errored and aren't in the score. Run them again.")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
