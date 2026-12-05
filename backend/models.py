# The deadline shape the AI parser returns. Keep it in sync with frontend/src/types.ts.

import math
import re
from typing import Literal

from pydantic import BaseModel, field_validator

Category = Literal["assignment", "lab", "quiz", "midterm", "final", "other"]

TIME_PATTERN = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$")


def clean_time(value: object) -> str | None:
    """Turn "9:00" or "09:00:00" into "09:00". Anything else becomes None.

    A time Gemini wrote wrong (like "11:59 PM") is dropped instead of failing the whole syllabus,
    because the date is still right and the student can add the time in the review popup.
    """
    if not isinstance(value, str):
        return None
    match = TIME_PATTERN.match(value.strip())
    if not match:
        return None
    return f"{int(match.group(1)):02d}:{match.group(2)}"


def round_weight(value: float | None) -> float | None:
    """Round a split weight to two decimals: 5% over 7 due dates is 0.71 each, not 0.7142857142857143,
    which the calendar would otherwise print as is.

    A weight that can't be a percent (Gemini reading "out of 120 marks" as 120, a negative, NaN) becomes None,
    meaning unknown. The database refuses anything outside 0 to 100 (20261204120000_weight_range.sql), and one
    such weight would otherwise stop the whole upload from saving.
    """
    if value is None or not math.isfinite(value) or not 0 <= value <= 100:
        return None
    return round(value, 2)


class Deadline(BaseModel):
    course: str                  # e.g. "CMPUT 174"
    title: str                   # e.g. "Assignment 2"
    date: str                    # "YYYY-MM-DD"
    time: str | None = None      # "HH:MM", 24-hour: due time, or an exam's start time. None when not given
    category: Category
    source_text: str             # the exact sentence from the syllabus
    weight: float | None = None  # percent of final grade, e.g. 15. None when unknown

    @field_validator("time", mode="before")
    @classmethod
    def clean_time(cls, value: object) -> str | None:
        return clean_time(value)

    @field_validator("weight")
    @classmethod
    def clean_weight(cls, value: float | None) -> float | None:
        return round_weight(value)


# A graded item the syllabus gives no date for: a final exam the Registrar schedules later, participation,
# anything "TBA". The review popup warns about these so the student can add a date; ones they skip aren't saved.
class UndatedItem(BaseModel):
    course: str
    title: str
    category: Category
    source_text: str
    weight: float | None = None

    @field_validator("weight")
    @classmethod
    def clean_weight(cls, value: float | None) -> float | None:
        return round_weight(value)


# What Gemini is asked to return (its JSON schema is sent with the prompt), and what POST /import-canvas returns
class ParseResponse(BaseModel):
    deadlines: list[Deadline]
    undated: list[UndatedItem] = []
    instructor: str | None = None  # e.g. "Dr. Smith". None when the syllabus doesn't say


# A deadline the syllabus gives as a rule instead of a list of dates: "learning activities are due every Thursday,
# starting Sept. 17, except Nov. 12" (#103). Gemini picked a different number of dates on every run when it had to
# work them out itself, so it describes the rule and expand_recurring() in main.py makes the dates.
Weekday = Literal["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


class Recurring(BaseModel):
    course: str
    title: str                     # e.g. "Learning Activities". Each date gets its own title from it
    category: Category
    weekday: Weekday
    start: str                     # "YYYY-MM-DD": the first one
    end: str | None = None         # "YYYY-MM-DD": the last one, when the syllabus says. None when it doesn't
    skip: list[str] = []           # dates the rule skips ("except Nov. 12")
    also: list[str] = []           # one-off dates in the same group ("plus one due Tuesday, Dec. 1")
    time: str | None = None
    weight: float | None = None    # the whole group's weight, split over the dates in code
    source_text: str

    @field_validator("time", mode="before")
    @classmethod
    def clean_time(cls, value: object) -> str | None:
        return clean_time(value)

    @field_validator("weight")
    @classmethod
    def clean_weight(cls, value: float | None) -> float | None:
        # A group can't be worth more than the whole course. Not rounded here: it's split over the dates first.
        return value if value is not None and math.isfinite(value) and 0 <= value <= 100 else None


# What Gemini is asked to return. Only the parser sees recurring: it's turned into deadlines before anything
# is sent to the frontend, so the frontend's types don't change.
class GeminiParse(ParseResponse):
    recurring: list[Recurring] = []


# What POST /parse and POST /parse-pdf return: the above plus the text that was read, so the review popup
# can warn when a course name the student typed doesn't appear in the syllabus. Kept off ParseResponse,
# or Gemini would be asked to copy the whole syllabus back.
class SyllabusParse(ParseResponse):
    text: str


# One event from a calendar file the student uploaded (POST /import-calendar). Not a Deadline: these become the
# student's own personal items, with no course, which the parser never returns (see frontend/src/types.ts).
class CalendarEvent(BaseModel):
    title: str
    date: str                    # "YYYY-MM-DD", Edmonton
    time: str | None = None      # "HH:MM" start time, Edmonton. None for an all-day event


class CalendarImportResponse(BaseModel):
    events: list[CalendarEvent]
    left_out: int = 0            # events past MAX_CALENDAR_FILE_EVENTS (main.py), so the page can say they can't be brought in
