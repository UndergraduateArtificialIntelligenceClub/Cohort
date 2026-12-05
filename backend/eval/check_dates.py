"""Checks for everything the parser does to Gemini's answer in code: which term a syllabus is for, fixing wrong
years, repeating rules, Canvas titles, Edmonton time. No Gemini key and no network: the "answers" are made up.

A wrong date that a student trusts is the worst thing Cohort can do, and these rules are where a correct date
could be made wrong, so every case here is one that went wrong once or nearly did.

From backend/ with the venv active:
    python eval/check_dates.py

Prints "ALL CHECKS PASSED", or stops at the first one that fails. CI runs it on every pull request.
"""

import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import main as backend  # noqa: E402
from models import GeminiParse  # noqa: E402


def check(what: str, got, want) -> None:
    if got != want:
        sys.exit(f"FAIL: {what}\n  got      {got!r}\n  expected {want!r}")


def parse(text: str, dates: list[str], today: str, recurring: list[dict] | None = None, category: str = "assignment"):
    """What the student would get if Gemini returned these dates for this syllabus text on this day."""
    answer = GeminiParse.model_validate({
        "deadlines": [
            {"course": "TEST 101", "title": f"Item {n}", "date": d, "category": category, "source_text": "s"}
            for n, d in enumerate(dates, 1)
        ],
        "recurring": recurring or [],
    })
    deadlines, undated = backend.finish_parse(answer, text, date.fromisoformat(today))
    return [d.date for d in deadlines], [u.title for u in undated]


# ---------- Which term ----------
check("plain term", backend.terms_in("CMPUT 175 Winter 2027"), [("winter", 2027)])
check("term with the word Term", backend.terms_in("STAT 151 Fall Term 2026"), [("fall", 2026)])
check("year first", backend.terms_in("2026-Fall CMPUT 174"), [("fall", 2026)])
check("a date above the term isn't the term", backend.terms_in("Course outline posted December 15, 2026\nWinter 2027"), [("winter", 2027)])
check("a date beside the term isn't the term", backend.terms_in("Updated 15 Dec 2026 Winter 2027"), [("winter", 2027)])
check("two-term course", backend.terms_in("CHEM 101 Fall/Winter 2026-2027"), [("fall", 2026), ("winter", 2027)])
check("two-term course, short year", backend.terms_in("Fall/Winter 2026-27"), [("fall", 2026), ("winter", 2027)])
check("school year on a winter course", backend.terms_in("Winter 2026/27"), [("winter", 2027)])
check("both terms written out", backend.terms_in("Fall Term 2026 / Winter Term 2027"), [("fall", 2026), ("winter", 2027)])
check("no term", backend.terms_in("Assignment 1 due Jan 22"), [])

# ---------- Correct dates are never moved ----------
winter = ["2027-01-15", "2027-02-10", "2027-03-20", "2027-04-09"]
check("Winter 2027 outline dated in December (the launch term)",
      parse("Course outline posted December 15, 2026\nWinter 2027\nCMPUT 175", winter, "2026-12-20")[0], winter)
both = ["2026-09-15", "2026-12-10", "2027-01-15", "2027-03-20"]
check("two-term course keeps both terms' dates", parse("CHEM 101 Fall/Winter 2026-2027", both, "2026-09-05")[0], both)
fall = ["2026-09-15", "2026-10-20", "2026-12-10"]
check("last year's outline mentioned first", parse("Adapted from the Fall 2025 outline. CMPUT 174 Fall 2026", fall, "2026-09-05")[0], fall)
check("only an old term is mentioned", parse("Last offered Winter 2026. Schedule below.", winter, "2026-12-20")[0], winter)
check("a Fall course's January deferred exam", parse("STAT 151 Fall 2026", ["2026-10-20", "2027-01-09"], "2026-09-05")[0], ["2026-10-20", "2027-01-09"])

# ---------- Wrong years are still fixed (#128) ----------
check("some dates came back a year early",
      parse("STAT 151 Fall 2026", ["2026-09-15", "2025-10-01", "2025-11-05"], "2026-09-05")[0], ["2026-09-15", "2026-10-01", "2026-11-05"])
check("every date came back a year early",
      parse("STAT 151 Fall 2026", ["2025-10-01", "2025-11-05"], "2026-09-05")[0], ["2026-10-01", "2026-11-05"])
check("a Fall course's January date given the Fall's year",
      parse("STAT 151 Fall 2026", ["2026-10-20", "2026-01-09"], "2026-09-05")[0], ["2026-10-20", "2027-01-09"])
check("nothing is moved into a term that's over",
      parse("STAT 151 Fall 2025", ["2026-10-01"], "2026-09-05")[0], ["2026-10-01"])

# ---------- No term and no years: this year or next? ----------
check("a Winter schedule pasted in December", parse("Assignment 1 due Jan 22\nMidterm Feb 25", ["2026-01-22", "2026-02-25"], "2026-12-20")[0], ["2027-01-22", "2027-02-25"])
check("the same schedule pasted in January", parse("Assignment 1 due Jan 22\nMidterm Feb 25", ["2027-01-22", "2027-02-25"], "2027-01-05")[0], ["2027-01-22", "2027-02-25"])
check("a Fall schedule pasted in December stays", parse("Lab 1 Sept 15\nFinal Dec 18", ["2026-09-15", "2026-12-18"], "2026-12-03")[0], ["2026-09-15", "2026-12-18"])
check("an old schedule that writes its year stays", parse("Assignment 1 due Jan 22, 2026", ["2026-01-22"], "2026-12-20")[0], ["2026-01-22"])
check("a named old term stays", parse("Winter 2026\nAssignment 1 due Jan 22", ["2026-01-22"], "2026-12-20")[0], ["2026-01-22"])

# ---------- Dates that aren't days ----------
check("an impossible date is asked about, not saved", parse("Fall 2026", ["2026-11-31", "2026-10-01", "TBA"], "2026-09-05"), (["2026-10-01"], ["Item 1", "Item 3"]))

# ---------- Repeating rules ----------
weekly = {"course": "TEST 101", "title": "Weekly Quiz", "category": "quiz", "weekday": "friday", "start": "2027-01-15", "weight": 10, "source_text": "s"}
dates, undated = parse("STAT 252 Winter 2027", [], "2027-01-05", [weekly])
check("every Friday to the last day of classes", (dates[0], dates[-1], len(dates)), ("2027-01-15", "2027-04-09", 12))
check("not the Friday of Reading Week", "2027-02-19" in dates, False)
dates, undated = parse("STAT 252 Winter 2027", [], "2027-01-05", [{**weekly, "also": ["2027-02-19"]}])
check("unless the syllabus lists that Friday itself", "2027-02-19" in dates, True)
check("a rule with nothing to say where it stops is asked about",
      parse("Quizzes every Friday starting Jan 15 (10%)", [], "2027-01-05", [weekly]), ([], ["Weekly Quiz"]))
check("with no term named, it stops at the last item that isn't the final",
      parse("Quizzes every Friday starting Jan 15 (10%)", ["2027-02-26"], "2027-01-05", [weekly])[0][1:], [
          "2027-01-15", "2027-01-22", "2027-01-29", "2027-02-05", "2027-02-12", "2027-02-19", "2027-02-26"])
# A term missing from LAST_DAY_OF_CLASSES: Fall 2027's quizzes used to stop at a project due Nov 5 though
# classes run into December, with the weights still adding up to 100%. Asking beats a date that's weeks early.
fall_quiz = {**weekly, "start": "2027-09-10"}
check("a term with no last day of classes asks, instead of stopping at the last other item",
      parse("STAT 252 Fall 2027", ["2027-10-20", "2027-11-05"], "2027-09-01", [fall_quiz]),
      (["2027-10-20", "2027-11-05"], ["Weekly Quiz"]))
check("unless the syllabus says when it ends",
      parse("STAT 252 Fall 2027", ["2027-11-05"], "2027-09-01", [{**fall_quiz, "end": "2027-12-03"}])[0][-1], "2027-12-03")

# ---------- Weights ----------
# The database refuses a weight outside 0 to 100 (20261204120000_weight_range.sql), and one such weight would
# stop the whole upload from saving, so the parser turns it into "unknown" instead.
def weights(given: list, recurring: list[dict] | None = None):
    answer = GeminiParse.model_validate({
        "deadlines": [
            {"course": "TEST 101", "title": f"Item {n}", "date": "2027-02-01", "category": "assignment", "source_text": "s", "weight": w}
            for n, w in enumerate(given, 1)
        ],
        "recurring": recurring or [],
    })
    deadlines, _ = backend.finish_parse(answer, "STAT 252 Winter 2027", date(2027, 1, 5))
    return [d.weight for d in deadlines]


check("real weights are kept, split ones rounded", weights([15, 0, 100, 0.714, None]), [15, 0, 100, 0.71, None])
check("a weight that can't be a percent becomes unknown", weights([120, -5, 100.5, float("inf"), float("nan")]), [None] * 5)
check("a weekly group's weight is split", weights([], [{**weekly, "end": "2027-04-09"}]), [0.83] * 12)
check("a weekly group worth more than the course isn't split into believable ones",
      weights([], [{**weekly, "end": "2027-04-09", "weight": 150}]), [None] * 12)

# ---------- Canvas ----------
for title, want in {
    "Final Exam": "final", "Final": "final", "Final Examination": "final", "Midterm": "midterm", "Midterm 2": "midterm",
    "Midterm Exam (in class)": "midterm", "Mid-term test": "midterm", "Midterm 1 - Chapters 1 to 5": "midterm",
    "Final Exam - Section A1": "final", "Final (2)": "final",
    "Final Draft": "other", "Essay 2: Final Draft": "other", "Final Essay": "other", "Final Lab Report": "lab",
    "Final Project": "assignment", "Final Quiz": "quiz", "Final reflection": "other", "Midterm Review Assignment": "assignment",
    "Quiz 3": "quiz", "Lab 4": "lab", "Assignment 1": "assignment",
}.items():
    check(f"Canvas category of {title!r}", backend.infer_canvas_category(title), want)
for summary, want in {
    "Assignment 1 [CMPUT 174 LEC A1]": "CMPUT 174", "Lab [MEC E 250 LAB D2]": "MEC E 250", "Essay [MUSIC 151A LEC A1]": "MUSIC 151",
    "Quiz [CMPUT174 LEC A1]": "CMPUT 174", "My own event": None,
}.items():
    check(f"Canvas course of {summary!r}", backend.extract_canvas_course(summary), want)

# ---------- Edmonton time ----------
# Alberta stopped changing its clocks in 2026, so Edmonton is 6 hours behind UTC all year from then on.
due = datetime(2027, 1, 16, 5, 59, tzinfo=timezone.utc)  # 11:59 PM on January 15 in Edmonton
check("a Canvas time in January 2027", (backend.format_canvas_date(due), backend.format_canvas_time(due)), ("2027-01-15", "23:59"))
due = datetime(2027, 7, 16, 5, 59, tzinfo=timezone.utc)
check("a Canvas time in July 2027", (backend.format_canvas_date(due), backend.format_canvas_time(due)), ("2027-07-15", "23:59"))

# ---------- The U of A's dates are kept up to date ----------
# Not a rule but a reminder, and the only check here that depends on the day it runs: CI goes red when the term
# that's on now, or starts within 60 days, has no last day of classes. Without it a syllabus for that term has
# its weekly items asked about instead of dated.
TERM_STARTS = {"winter": 1, "spring": 5, "summer": 7, "fall": 9}  # the month each term's classes start


def term_on(day: date) -> tuple[str, int]:
    return max(((s, day.year) for s, month in TERM_STARTS.items() if month <= day.month), key=lambda t: TERM_STARTS[t[0]])


today = backend.edmonton_today()
for day in (today, today + timedelta(days=60)):
    season, year = term_on(day)
    if (season, year) not in backend.LAST_DAY_OF_CLASSES:
        sys.exit(
            f"FAIL: {season.title()} {year} is on now or starts within 60 days, and isn't in LAST_DAY_OF_CLASSES in backend/main.py.\n"
            "  Copy its last day of classes (and any week with no classes, for NO_CLASSES) from the U of A Calendar's\n"
            "  Academic Schedule, and have a person check it. Add the term to frontend/src/lib/campusDates.ts too."
        )

print("ALL CHECKS PASSED")
