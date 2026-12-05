import io
import json
import logging
import os
import zipfile
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, timedelta
from functools import lru_cache
from typing import get_args
from threading import Lock
from urllib.parse import urlsplit
from uuid import uuid4
from icalendar import Calendar
import re

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from google import genai
from google.genai import types
import httpx
from pydantic import BaseModel, ValidationError
from pypdf import PageObject, PdfReader

from calendar_rules import (
    SKIPPED_CALENDAR,
    edmonton_today,
    event_title,
    format_canvas_date,
    format_canvas_time,
    upcoming_event,
)
import google_calendar
from models import (
    CalendarEvent,
    Category,
    CalendarImportResponse,
    Deadline,
    GeminiParse,
    ParseResponse,
    Recurring,
    SyllabusParse,
    UndatedItem,
)


MAX_TEXT_LENGTH = 100_000
MAX_PDF_SIZE = 10_000_000   # 10 MB limit
# A PDF's text is read with its table columns padded out by spaces, so it's longer than the same syllabus pasted.
# Past this it isn't a syllabus, and sending it to Gemini would spend a lot of the quota on one upload.
MAX_PDF_TEXT_LENGTH = 400_000
MAX_PDF_PAGES = 150
MAX_DAILY_PARSES = 20
# Reads that fail don't use up one of the 20, so a bad day of Gemini errors could otherwise be retried
# without end. Every call that reaches Gemini counts toward this, failed, resent or not. Twice the limit leaves
# room for all 20 uploads to be resent once by a phone.
MAX_DAILY_GEMINI_CALLS = 2 * MAX_DAILY_PARSES
MAX_UPLOAD_ID_LENGTH = 64


@dataclass
class DayOfReads:
    """One student's syllabus reads on one Edmonton day. Kept in memory only, like the count before it."""

    # Upload id -> its sends that are reading or have read it. An upload uses one of the day's reads while
    # this is above 0, so a failed read gives it back, and a phone's resend of it doesn't take another.
    reading: dict[str, int] = field(default_factory=dict)
    sends: dict[str, int] = field(default_factory=dict)  # upload id -> times it was sent
    gemini_calls: int = 0

    def used(self) -> int:
        return sum(1 for n in self.reading.values() if n)

    def free_resend(self, upload_id: str) -> bool:
        """The phone's automatic resend of an upload already counted (startParse in frontend/src/lib/parseJob.ts).

        Only one per upload, so reusing an id isn't a way around the limit."""
        return self.reading.get(upload_id, 0) > 0 and self.sends.get(upload_id, 0) < 2

    def refuse_if_over(self, upload_id: str) -> None:
        if self.gemini_calls >= MAX_DAILY_GEMINI_CALLS or (
            self.used() >= MAX_DAILY_PARSES and not self.free_resend(upload_id)
        ):
            raise HTTPException(status_code=429, detail="You've hit today's upload limit, try again tomorrow")


daily_reads: dict[tuple[str, date], DayOfReads] = {}
daily_reads_lock = Lock()


def day_of_reads(user_id: str) -> DayOfReads:
    """Call with daily_reads_lock held."""
    return daily_reads.setdefault((user_id, edmonton_today()), DayOfReads())


def clean_upload_id(upload_id: str | None) -> str:
    """The id the frontend gives each upload, the same on its resend. Without one, every send is its own upload."""
    if not upload_id or len(upload_id) > MAX_UPLOAD_ID_LENGTH:
        return uuid4().hex
    return upload_id


# Calendar file import (Google Calendar's export, or any .ics). Google exports a .zip with one .ics per calendar.
MAX_CALENDAR_FILE_SIZE = 5_000_000      # the upload, zipped or not
MAX_CALENDAR_UNZIPPED = 25_000_000      # every .ics in a zip together, so a small zip can't unpack into gigabytes
# Which events come in, and for how long ahead, are in calendar_rules.py, shared with Google Calendar import.
# The soonest ones, as a bound on the reply. The page shows 300 at a time after leaving out what's already saved,
# so importing the file again brings in the next ones; this only stops a huge file. See calendarImport.ts.
MAX_CALENDAR_FILE_EVENTS = 2000

CANVAS_HOSTNAME = "canvas.ualberta.ca"
# Edmonton time (always from the pinned tzdata, never the server's own files) is in calendar_rules.py.


log = logging.getLogger(__name__)


load_dotenv()
MODEL = "gemini-3.5-flash-lite"
# How long one call to Gemini may take. The library waits forever by default, so a hung call kept the student on
# "Reading your syllabus" and held one of the server's 40 worker threads until a restart. 90 seconds leaves room
# for a long PDF. The frontend gives up a little later (READ_TIMEOUT_MS in lib/parseJob.ts), so this message wins.
GEMINI_TIMEOUT_SECONDS = 90

app = FastAPI()


# An unexpected bug used to come back as a bare 500 from outside the CORS middleware, so it had no CORS headers.
# The browser then hides it and reports a network failure, and students were told to check whether the backend
# was running (#40). Catching it here, inside CORS (this is added first, so CORS wraps it), sends a 500 the app
# can read. The traceback still goes to the server log.
@app.middleware("http")
async def unexpected_errors(request: Request, call_next):
    try:
        return await call_next(request)
    except Exception:
        logging.getLogger("uvicorn.error").exception("Unexpected error on %s %s", request.method, request.url.path)
        return JSONResponse(status_code=500, content={"detail": "Something went wrong on our end. Try again in a minute."})


origins = ["http://localhost:5173", "http://127.0.0.1:5173"]
if os.getenv("FRONTEND_URL"):
    origins.append(os.getenv("FRONTEND_URL"))

class ParseRequest(BaseModel):
    text: str


class CanvasImportRequest(BaseModel):
    url: str


class GoogleStartRequest(BaseModel):
    origin: str            # the app's address, e.g. http://localhost:5173: Google sends the student back there


class GoogleConnectRequest(BaseModel):
    origin: str
    code: str
    state: str


SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")


def refuse_if_over_limit(user: dict, upload_id: str) -> None:
    """Refuse early, before a PDF is read: reading a big one is the slow part. Uses up nothing."""
    if not user:
        return
    with daily_reads_lock:
        day_of_reads(user["id"]).refuse_if_over(upload_id)


@contextmanager
def daily_read(user: dict, upload_id: str):
    """Wrap the Gemini call: it takes one of the day's reads, and gives it back if the read fails.

    Only reads that reach Gemini and come back with deadlines use one up. Whatever is refused before Gemini
    (not a PDF, a scanned PDF, too long) never gets here, and a Gemini error isn't the student's doing.
    """
    if not user:  # running locally without Supabase keys
        yield
        return
    # Check and take together, so concurrent requests can't claim the same remaining read.
    with daily_reads_lock:
        day = day_of_reads(user["id"])
        day.refuse_if_over(upload_id)
        if day.reading.get(upload_id) and not day.free_resend(upload_id):
            upload_id = uuid4().hex  # already resent once: count this one as a new upload
        day.reading[upload_id] = day.reading.get(upload_id, 0) + 1
        day.sends[upload_id] = day.sends.get(upload_id, 0) + 1
        day.gemini_calls += 1
    try:
        yield
    except Exception:
        with daily_reads_lock:
            day.reading[upload_id] -= 1
        raise


def require_user(request: Request) -> dict:
    """Check the login token with Supabase, so only logged in users can spend our Gemini quota."""
    # The upload routes were already checked by LoginBeforeBody, before their body was read
    if hasattr(request.state, "user"):
        return request.state.user
    return check_login(request.headers.get("authorization"))


def check_login(authorization: str | None) -> dict:
    if not SUPABASE_URL or not SUPABASE_KEY:
        # No Supabase keys in backend/.env: allow it locally so teammates can still work on parsing,
        # like the frontend does. FRONTEND_URL is only set on the deployed backend, so refuse there.
        if os.getenv("FRONTEND_URL"):
            raise HTTPException(status_code=500, detail="Supabase isn't set up on the backend.")
        return {}
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Please log in first.")
    try:
        res = httpx.get(
            f"{SUPABASE_URL}/auth/v1/user",
            headers={"Authorization": authorization, "apikey": SUPABASE_KEY},
            timeout=10,
        )
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Couldn't reach Supabase to check your login. Try again.")
    if res.status_code != 200:
        raise HTTPException(status_code=401, detail="Your login expired. Please log in again.")
    return res.json()


# The upload routes, the most each request may be in bytes, and what to say when it's more. A little over each
# file limit for the form around the file. Pasted text is sent as JSON, where one character can take up to
# 12 bytes (an emoji escaped as \ud83d\ude00), so 100,000 characters always fit.
UPLOAD_LIMITS = {
    "/parse": (1_300_000, "That text is too long. Please shorten it to 100,000 characters or fewer."),
    "/parse-pdf": (MAX_PDF_SIZE + 100_000, "That PDF is too big, try pasting the text."),
    "/import-calendar": (MAX_CALENDAR_FILE_SIZE + 100_000, "That file is over 5 MB. Export just the calendar you need."),
}


class LoginBeforeBody:
    """Checks an upload's login and size before any of it is read.

    FastAPI reads the whole body before it runs require_user, so anyone could send 60 MB and the server held
    it all (about 200 MB of memory for /parse) just to answer "Please log in first". A few at once would
    restart the free Render server, which also wipes the day's upload counts.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        upload = UPLOAD_LIMITS.get(scope["path"]) if scope["type"] == "http" else None
        if upload is None:
            return await self.app(scope, receive, send)
        limit, too_big = upload

        request = Request(scope)
        length = request.headers.get("content-length")
        try:
            if length and int(length) > limit:
                raise HTTPException(status_code=413, detail=too_big)
            # Kept on the request so require_user doesn't ask Supabase again
            request.state.user = await run_in_threadpool(check_login, request.headers.get("authorization"))
        except HTTPException as e:
            return await JSONResponse({"detail": e.detail}, status_code=e.status_code)(scope, receive, send)

        # A chunked upload has no Content-Length, so count what arrives as well and stop at the limit
        received = 0

        async def counted_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise HTTPException(status_code=413, detail=too_big)
            return message

        await self.app(scope, counted_receive, send)


app.add_middleware(LoginBeforeBody)
# Added last so it's outermost: LoginBeforeBody's refusals need CORS headers too, or the browser shows a
# network error instead of the message
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


def validate_canvas_url(url: str) -> None:
    try:
        parsed_url = urlsplit(url)
        port = parsed_url.port
    except ValueError:
        # malformed URLs and invalid ports should produce a client error.
        raise HTTPException(status_code=400, detail="Invalid Canvas calendar URL.") from None

    if (
        parsed_url.scheme != "https"
        or parsed_url.hostname != CANVAS_HOSTNAME
        or port not in (None, 443)
        or parsed_url.username is not None
        or parsed_url.password is not None
    ):
        raise HTTPException(status_code=400, detail="Please provide an HTTPS calendar feed URL from canvas.ualberta.ca.")


def extract_canvas_course(summary: str) -> str | None:
    # Canvas puts the course in brackets after the event name, e.g. "Assignment 1 [CMPUT 174 ...]".
    # Subjects can be more than one word ("MEC E 250", "CH E 243"), so allow spaces inside the subject.
    # A number can run into the subject ("CMPUT174") or end in a letter for a two-term course ("MUSIC 151A").
    match = re.search(r"\[\s*([A-Z]+(?:\s[A-Z]+)*)\s*(\d{3})[A-Z]?\b", summary, flags=re.IGNORECASE)

    if match is None:
        # No course tag usually means the student's own Canvas event. Return None so the caller skips it,
        # instead of saving it under a made-up course that study buddy and the library would treat as real (#62).
        return None

    # Same rule as normalizeCourse() in frontend/src/lib/courses.ts: single spaces, upper case.
    subject = " ".join(match.group(1).split()).upper()
    return f"{subject} {match.group(2)}"


def strip_canvas_course(summary: str) -> str:
    # The calendar already shows the course, so drop the trailing "[CMPUT 174 ...]" from the title.
    title = re.sub(r"\s*\[[^\]]*\]\s*$", "", summary).strip()
    return title or summary.strip()


def infer_canvas_category(title: str) -> str:
    # Classify the assessment name; the title has already had the course tag removed.
    assessment_title = title.lower()

    # "Midterm" and "final" mean an exam you sit: the calendar says "Starts at", gives a 3-day heads-up and asks
    # how it went. A midterm is one unless the title says it's coursework about the midterm.
    if re.search(r"\bmid[\s-]?terms?\b(?!\s+(?:review|assignment|report|project|paper|reflection|prep|practice|survey|feedback|evaluation|grades?)\b)", assessment_title):
        return "midterm"

    # "Final" is the other way round, because it's an ordinary word: "Final draft", "Final essay", "Final lab
    # report", "Final reflection". Only "final exam" (or test), or a title that's just "Final", is the exam.
    if re.search(r"\bfinals?\s+(?:exam(?:ination)?|test)\b", assessment_title) or re.fullmatch(
        r"\W*finals?\W*\d*\W*", assessment_title
    ):
        return "final"

    if re.search(r"\bquiz(?:zes)?\b", assessment_title):
        return "quiz"

    if re.search(r"\b(?:lab|labs|laboratory)\b", assessment_title):
        return "lab"

    if re.search(
        r"\b(?:assignment|homework|project|problem\s+set)\b",
        assessment_title,
    ):
        return "assignment"

    return "other"


@lru_cache(maxsize=1)
def get_client() -> genai.Client:
    """Create the Gemini client once, on first use, and reuse it after."""
    key = os.getenv("GEMINI_API_KEY")
    if not key:
        raise HTTPException(
            status_code=500,
            detail="GEMINI_API_KEY is not set. Add it to backend/.env (see .env.example).",
        )
    return genai.Client(api_key=key, http_options=types.HttpOptions(timeout=GEMINI_TIMEOUT_SECONDS * 1000))


def gemini_error(e: Exception) -> HTTPException:
    """Turn a Gemini crash into a clear message for the frontend."""
    # The library wraps the timeout in its own error; the httpx one underneath is the one that's public
    if isinstance(e, httpx.TimeoutException) or isinstance(e.__cause__, httpx.TimeoutException):
        return HTTPException(
            status_code=504,
            detail="Reading this syllabus took too long, so it was stopped. Try again, or paste just the schedule.",
        )
    message = str(e)
    if "429" in message:
        return HTTPException(status_code=429, detail="Out of Gemini requests for now. Try again later.")
    if "503" in message:
        return HTTPException(status_code=503, detail="Gemini is busy right now. Try again in a minute.")
    return HTTPException(status_code=502, detail="Something went wrong talking to Gemini.")


# "Spring/Summer 2027" is one term, May to August, not Summer alone: read as Summer, its May dates were left in
# the wrong year while June's were moved, splitting one course across two years
SPRING_SUMMER = r"spring[ \t]*(?:/|&|and|-|–)[ \t]*summer"
# "Fall 2026", "Winter Term 2027", and "Fall/Winter 2026-2027" or "Winter 2026/27" for a school year
SEASON_YEAR = re.compile(
    rf"\b({SPRING_SUMMER}|fall|winter|spring|summer)\s*(?:term|session)?\s*[,-]?\s*(20\d\d)(?:\s*[-–/]\s*(20\d\d|\d\d)\b)?",
    re.IGNORECASE,
)
# "2026-Fall", "2026 Fall": on one line, and the year mustn't be the end of something else (see terms_in)
YEAR_SEASON = re.compile(
    rf"(?<![\w/.-])(20\d\d)[ \t]*[-–]?[ \t]*({SPRING_SUMMER}|fall|winter|spring|summer)\b", re.IGNORECASE
)
# "December 15, " or "15 Dec " right before a year: that year belongs to a date, not to a term
DATE_BEFORE = re.compile(
    r"(?:\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(?:\d{1,2}(?:st|nd|rd|th)?)?,?|\d{1,2}(?:st|nd|rd|th)?,?)\s*$",
    re.IGNORECASE,
)
FALL_BEFORE = re.compile(r"\bfall\s*(?:/|&|and|-|–)\s*$", re.IGNORECASE)

Term = tuple[str, int]
Window = tuple[date, date]

# The months a term's dates can fall in, as (years after the term's year, month): first month, last month.
# A month either side, so the Fall term's January deferred exams and a Winter course's December prep still fit.
TERM_MONTHS = {
    "fall": ((0, 8), (1, 1)),     # Aug to Jan
    "winter": ((-1, 12), (0, 5)), # Dec to May
    "spring": ((0, 4), (0, 7)),   # Apr to Jul
    "summer": ((0, 6), (0, 9)),   # Jun to Sep
    "spring/summer": ((0, 4), (0, 9)),  # Apr to Sep
}


def season_of(name: str) -> str:
    """Lowercase, and every way of writing Spring/Summer ("Spring & Summer", "Spring-Summer") as "spring/summer"."""
    name = name.lower()
    return "spring/summer" if "summer" in name and "spring" in name else name


# The last day of classes, for a weekly deadline whose syllabus never says when it stops (#103). From the
# U of A's academic schedule: add each term before it starts, copied from the Calendar and checked by a person.
# A syllabus for a term that isn't here gets its open-ended weekly items asked about, never cut short.
LAST_DAY_OF_CLASSES = {
    ("fall", 2026): date(2026, 12, 8),
    ("winter", 2027): date(2027, 4, 9),
}

# Weeks with no classes, first and last day. "Every Friday" doesn't mean the Friday of Reading Week, so a
# repeating rule skips these unless the syllabus lists the date itself. Same source and same upkeep as above.
NO_CLASSES = {
    ("winter", 2027): (date(2027, 2, 15), date(2027, 2, 19)),
}


def terms_in(text: str) -> list[Term]:
    """Every term the syllabus names, like ("fall", 2026), in the order they first appear.

    A syllabus can name more than one: a two-term course ("Fall/Winter 2026-2027"), or last year's in passing
    ("adapted from the Fall 2025 outline"). pick_term() decides which one its dates belong to.
    """
    found: list[tuple[int, Term]] = []
    for match in SEASON_YEAR.finditer(text):
        season, year = season_of(match.group(1)), int(match.group(2))
        second = match.group(3)
        if second is not None:
            second_year = int(second) if len(second) == 4 else 2000 + int(second)
            if second_year != year + 1:
                second = None
        if second is None:
            found.append((match.start(), (season, year)))
            continue
        # A school year, "2026-2027": Fall is in its first year and every other term in its second
        if FALL_BEFORE.search(text[: match.start()]):
            found.append((match.start() - 1, ("fall", year)))
        found.append((match.start(), ("fall", year) if season == "fall" else (season, year + 1)))
    for match in YEAR_SEASON.finditer(text):
        # "posted December 15, 2026\nWinter 2027" is not Winter 2026
        if DATE_BEFORE.search(text[: match.start()]):
            continue
        found.append((match.start(), (season_of(match.group(2)), int(match.group(1)))))
    terms: list[Term] = []
    for _, term in sorted(found, key=lambda item: item[0]):
        if term not in terms:
            terms.append(term)
    return terms


def term_window(term: Term) -> Window:
    """The first and last day a deadline in this term could be on."""
    season, year = term
    (start_offset, start_month), (end_offset, end_month) = TERM_MONTHS[season]
    first = date(year + start_offset, start_month, 1)
    # The last day of end_month: the day before the next month starts
    next_month = date(year + end_offset + end_month // 12, end_month % 12 + 1, 1)
    return first, date.fromordinal(next_month.toordinal() - 1)


# Exactly "YYYY-MM-DD". Since Python 3.11, date.fromisoformat() also reads "20261210" and "2026-W50-4", which
# the review popup shows as "Invalid Date" and the database may refuse, so the shape is checked first.
ISO_DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def as_date(value: str | None) -> date | None:
    """A real "YYYY-MM-DD" day, or None ("2026-11-31", "20261210", "2026-W50-4", "TBA", nothing)."""
    if not value or not ISO_DAY.fullmatch(value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def pick_term(terms: list[Term], days: list[date]) -> Term | None:
    """The term the syllabus is for: of the ones it names, the one most of its dates are already in.

    The first one named wins a tie, which also covers a syllabus whose dates all came back in the wrong year.
    """
    if not terms:
        return None

    def inside(term: Term) -> int:
        first, last = term_window(term)
        return sum(first <= day <= last for day in days)

    return max(terms, key=inside)  # max keeps the first of equals


def fit_to_term(value: str, window: Window | None, keep: list[Window] = [], spill: list[Window] = []) -> str:
    """Move a "YYYY-MM-DD" date that's outside the syllabus's term into it, if only one year fits. Else unchanged.

    On long PDFs Gemini sometimes reads the month and day right but writes the wrong year: STAT 151's Fall 2026
    outline came back with every lab in 2025 on 2 of 3 eval runs, even though it never mentions 2025. A student
    would never see those deadlines. Picking a year is arithmetic, so it's done here instead of with another
    prompt rule. Dates that fit no year of the term are left alone, and so is a date inside any other term the
    syllabus names (keep): in a two-term course the Winter dates are right where they are.

    A date whose month isn't in the term at all can still go to one of the other named terms that's still going
    on or coming up (spill), again only if one day fits: a Fall/Winter 2026-27 course's February midterm that
    came back in 2026 is in Winter 2027, not left a year early (#36).
    """
    if window is None:
        return value
    day = as_date(value)
    if day is None:
        return value
    if any(start <= day <= stop for start, stop in [window, *keep]):
        return value
    for windows in ([window], spill):
        fits = set()
        for first, last in windows:
            for year in range(first.year, last.year + 1):
                try:
                    candidate = day.replace(year=year)
                except ValueError:  # Feb 29 in a year that doesn't have one
                    continue
                if first <= candidate <= last:
                    fits.add(candidate)
        if fits:
            return fits.pop().isoformat() if len(fits) == 1 else value
    return value


def year_fix(
    text: str, days: list[date], today: date
) -> tuple[Term | None, Window | None, list[Window], list[Window]]:
    """Which term the syllabus is for, the window wrong-year dates may be moved into (None: move nothing), the
    other named terms' windows (whose dates are left alone), and those of them still going on or coming up (which
    a date that fits no year of the main term may be moved into).

    Moving a date is only safe toward a term that's still going on or coming up. A syllabus that only mentions
    an old term ("last offered Winter 2026") must never have its correct dates dragged back into it, so a term
    that ended more than a month ago moves nothing.
    """
    terms = terms_in(text)
    term = pick_term(terms, days)
    if term is None:
        return None, None, [], []
    window = term_window(term)
    keep = [term_window(other) for other in terms if other != term]
    if window[1] < today - timedelta(days=30):
        return term, None, keep, []
    return term, window, keep, [other for other in keep if other[1] >= today - timedelta(days=30)]


def add_year(day: date) -> date:
    try:
        return day.replace(year=day.year + 1)
    except ValueError:  # Feb 29
        return day.replace(year=day.year + 1, day=28)


MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
MONTH = rf"({'|'.join(MONTHS)})[a-z]*\.?"
DAY = r"(\d{1,2})(?:st|nd|rd|th)?"
# A whole date written with its year, and which groups hold its (year, month, day). "11/30/2026" is read both
# ways round, since day-first and month-first are both used.
WRITTEN_DATES = [
    (re.compile(rf"\b{MONTH}\s*{DAY},?\s*(20\d\d)\b", re.IGNORECASE), [(3, 1, 2)]),
    (re.compile(rf"\b{DAY}\s*{MONTH},?\s*(20\d\d)\b", re.IGNORECASE), [(3, 2, 1)]),
    (re.compile(r"\b(20\d\d)-(\d\d)-(\d\d)\b"), [(1, 2, 3)]),
    (re.compile(r"\b(\d{1,2})/(\d{1,2})/(20\d\d)\b"), [(3, 1, 2), (3, 2, 1)]),
]


def readings(match: re.Match, orders: list[tuple[int, int, int]]) -> list[date]:
    """The real days a written date could mean."""
    days = []
    for year, month, day in orders:
        name = match[month]
        number = int(name) if name.isdigit() else MONTHS.index(name[:3].lower()) + 1
        try:
            days.append(date(int(match[year]), number, int(match[day])))
        except ValueError:
            pass
    return days


def without_other_dates(text: str, days: list[date]) -> str:
    """The text minus the dates it writes that are more than a month away from every one of these days.

    "Last updated Nov 30, 2026" in a footer says when the page was written, not which year the schedule is in.
    A date within a month of the schedule (a day off, the first day of classes, a final exam Gemini missed)
    still says the schedule's year, and so does a date that isn't a real day, to be safe.
    """
    first, last = min(days) - timedelta(days=31), max(days) + timedelta(days=31)
    for pattern, orders in WRITTEN_DATES:
        def keep(match: re.Match) -> str:
            found = readings(match, orders)
            return match[0] if not found or any(first <= day <= last for day in found) else ""
        text = pattern.sub(keep, text)
    return text


def assumed_last_year(text: str, days: list[date], today: date) -> bool:
    """True when a syllabus that names no term and writes no years came back with every date long past.

    With no year to go on, Gemini is told to use this year. In December that puts a Winter schedule ("Assignment 1
    due Jan 22") eleven months in the past, when it plainly means next month. Only when every date is more than
    half a year old, a year later would be within the coming year, and the text never writes that year itself,
    other than in a date far from the schedule, like "Last updated Nov 30, 2026" in a footer.
    """
    if not days or terms_in(text):
        return False
    schedule = without_other_dates(text, days)
    if any(str(day.year) in schedule for day in days):
        return False
    return all(day < today - timedelta(days=180) and add_year(day) <= today + timedelta(days=366) for day in days)


WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
# A rule that would make more than this many dates has a wrong start or end (a term is about 13 weeks)
MAX_RECURRING_DATES = 20


def expand_recurring(
    rules: list[Recurring], window: Window | None, open_end: date | None,
    keep: list[Window] = [], no_classes: Window | None = None,
) -> tuple[list[Deadline], list[UndatedItem]]:
    """Turn each repeating rule into one deadline per date (#103), with the group's weight split evenly over them.

    A rule with no end date stops on open_end (see finish_parse). A rule whose dates can't be worked out becomes
    one undated item, so the review popup still asks the student for it instead of it disappearing. That
    includes a rule with nothing to say where it stops: one "Weekly Quiz" carrying all 10% would look complete
    and isn't. Dates in a week with no classes (no_classes) are left out unless the syllabus lists them itself.
    """
    deadlines, undated = [], []
    for rule in rules:
        def day(value: str) -> date:
            fitted = as_date(fit_to_term(value, window, keep))
            if fitted is None:
                raise ValueError(f"not a YYYY-MM-DD day: {value!r}")
            return fitted

        try:
            start = day(rule.start)
            if rule.end:
                end = day(rule.end)
            else:
                end = open_end
            skip = {day(value) for value in rule.skip}
            also = {day(value) for value in rule.also}
        except ValueError:
            end = None
        if end is not None and window is not None:
            end = min(end, window[1])

        dates = set()
        if end is not None:
            # The first matching weekday on or after start, then every 7 days
            current = date.fromordinal(start.toordinal() + (WEEKDAYS.index(rule.weekday) - start.weekday()) % 7)
            while current <= end and len(dates) <= MAX_RECURRING_DATES:
                off = no_classes is not None and no_classes[0] <= current <= no_classes[1]
                if current not in skip and not off:
                    dates.add(current)
                current = date.fromordinal(current.toordinal() + 7)
            dates |= also

        if not dates or len(dates) > MAX_RECURRING_DATES:
            undated.append(UndatedItem(
                course=rule.course, title=rule.title, category=rule.category,
                source_text=rule.source_text, weight=rule.weight,
            ))
            continue

        each = None if rule.weight is None else rule.weight / len(dates)
        for when in sorted(dates):
            deadlines.append(Deadline(
                course=rule.course,
                title=f"{rule.title} ({when.strftime('%b')} {when.day})",  # unique: "Learning Activities (Sep 17)"
                date=when.isoformat(),
                time=rule.time,
                category=rule.category,
                source_text=rule.source_text,
                weight=each,
            ))
    return deadlines, undated


def extract_deadlines(text: str, today: date | None = None) -> SyllabusParse:
    """The shared brain: syllabus text in, deadlines out.

    today decides the year used when a syllabus names none, and which wrong-year dates get fixed. The app always
    uses the real day in Edmonton; the parser eval passes a fixed one, so its score doesn't drift with the date (#109).
    """
    today = today or edmonton_today()
    prompt = (
        "Extract every graded deadline from this syllabus text. "
        # Fields, in the same order as the Deadline model
        "course is the course code, like CMPUT 174. "
        "title is the item's name as written in the syllabus, like Assignment 2. "
        "Every deadline must have a unique title. If the syllabus names items by what they cover instead of a number, "
        "use that (e.g., Homework (Module 1 & 2)), so the titles match the syllabus and don't suggest a different count. "
        "Only if the syllabus gives no name or number, number them in date order (Quiz 1, Quiz 2, ...). "
        "Write dates as YYYY-MM-DD. If a date has no year, use the year of the term named in the syllabus "
        "(e.g., Winter 2026 -> 2026). "
        f"If no term is given, use the year {today.year}. "
        "time is when it's due, or when it starts for an exam or test, as HH:MM in 24-hour time "
        "(e.g., 11:59 PM -> 23:59, 9 AM -> 09:00). Use null if the syllabus gives no time for that item. "
        "Never guess a time. Midnight means 23:59 on the date it's due, and noon means 12:00. "
        "If a time range is given (e.g., 9:00-11:50), use the start time. "
        "A time stated for a whole group (e.g., 'All assignments are due at 11:59 PM') applies to each item in it. "
        "category must be one of: assignment, lab, quiz, midterm, final, other. "
        "source_text is the exact sentence from the syllabus this deadline came from, copied word for word, unchanged. "
        "weight is the percent of the final grade for that one item, e.g. 15. If a group is given as a total, divide "
        "the total by the number of deadlines you make for that group (9 quizzes worth 18% -> 2 each). "
        # A real syllabus listed 'Online Homework (10), 5%' with only 7 due dates (some covered two modules)
        # and graded it as total marks earned, and the weight was dropped, so the course added up to 95%.
        "Divide by the deadlines you made, not by a count the syllabus states, since one date can cover several "
        "items, and do it even when it's graded as total marks earned. For example, 'Online Homework (10), 5%' "
        "with 7 due dates is 7 deadlines at 5 / 7 = 0.71 each, not 0.5, so the group still adds up to 5. "
        "Never drop a weight the syllabus gives. "
        "Use null only if the syllabus gives no weight for it. "
        "instructor lists every instructor named in the syllabus (one syllabus often covers several sections "
        "with different instructors), as written, separated by commas, or null if none is given. "
        # Rules about what to include and skip
        "Only put items with a specific date in deadlines. Never guess a date. "
        "Graded items with no date (TBA, a final exam scheduled later, participation, ongoing work) go in undated "
        "instead, with the same course, title, category, source_text and weight. A group with no dates "
        "(e.g., 'Weekly reflections, 10%') is one undated item with the group's total weight. "
        # Decided by the column header, not by what missing it costs: the consequences are often explained pages
        # away from the table, and judging them gave a different number of items on each run of the same syllabus.
        "In a table with several date columns, the item's date is the column labelled Due Date (or Due). "
        "Every other column whose header contains the word Deadline makes its own deadline for each row, titled with "
        "the item and the header without 'Deadline for' ('Deadline for Individual Draft Copy' -> Lab 1: Individual "
        "Draft Copy), with the same category and weight null, so the item's weight isn't counted twice. "
        "A column whose header doesn't contain Deadline or Due is never a deadline, even if it has dates "
        "(e.g., when something is posted or released, help session dates). "
        "If several dates are listed for one kind of item, make one deadline per date "
        "(e.g., 'Labs: Sept 10, 17, 24, Oct 1 (20% total)' -> four lab deadlines, 5% each). "
        # Working out every Thursday between two dates gave a different number of deadlines on every run (#103),
        # so Gemini only describes the rule and expand_recurring() makes the dates.
        "If the syllabus gives a repeating rule instead of listing the dates (e.g., 'quizzes are due every Thursday "
        "starting Sept 17, except Nov 12'), don't make those deadlines yourself. Add one item to recurring instead, "
        "with the weekday, start (the first date), skip (dates the rule leaves out), also (other dates the syllabus "
        "gives for the same group, like 'plus one more due Tuesday, Dec 1'), time, and weight (the group's total). "
        "end is the last date if the syllabus gives one, else the last day of classes if it gives that, "
        "else the last date in the course schedule that isn't the final exam, else null. "
        "Ignore dates that are not deadlines: publication dates, document dates, add/drop deadlines, holidays. "
        "Ignore unfilled template text, such as 'Assignment [X] is due on [DATE].' "
        "If there is a range of dates, use the last date (e.g., 'Oct 1-5' -> Oct 5). "
        "Include optional items, like a bonus assignment, and add (optional) to the end of the title "
        "(e.g., Bonus Quiz (optional)). Their weight is the bonus marks they can add (e.g., 2 for a 2% bonus). "
        "\n\nSyllabus text:\n"
        + text
    )

    # Get the shared client (created on the first request).
    client = get_client()

    # Ask Gemini. Only the network call is in this try.
    try:
        interaction = client.interactions.create(
            model=MODEL,
            input=prompt,
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": GeminiParse.model_json_schema(),
            },
        )
        raw = interaction.output_text
    except Exception as e:
        raise gemini_error(e)

    result = read_reply(raw)
    deadlines, undated = finish_parse(result, text, today)

    # Only the start is sent back: the course code is near the top, and a huge PDF shouldn't mean a huge reply
    return SyllabusParse(
        deadlines=deadlines,
        undated=undated,
        instructor=result.instructor,
        text=text[:MAX_TEXT_LENGTH],
    )


def read_reply(raw: str | None) -> GeminiParse:
    """Gemini's answer, keeping every item it wrote right.

    One item Gemini wrote wrong (a null date, a category not in the list) used to fail the whole syllabus with
    pydantic's error text. Now that item is asked about instead (see ask_about), and the rest are kept.

    A reply that isn't readable JSON at all, usually one cut off partway, is refused: the items before the cut
    would look like the whole syllabus while everything after it was missing.
    """
    try:
        reply = json.loads(raw or "")
    except ValueError:
        reply = None
    lists = ("deadlines", "undated", "recurring")
    if not isinstance(reply, dict) or not all(isinstance(reply.get(key, []), list) for key in lists):
        raise HTTPException(
            status_code=502,
            detail="Couldn't read the deadlines this time. Try again, or paste just the schedule.",
        )

    instructor = reply.get("instructor")
    result = GeminiParse(deadlines=[], instructor=instructor if isinstance(instructor, str) else None)
    for key, model, kept in (
        ("deadlines", Deadline, result.deadlines),
        ("undated", UndatedItem, result.undated),
        ("recurring", Recurring, result.recurring),
    ):
        for item in reply.get(key, []):
            try:
                kept.append(model.model_validate(item))
            except ValidationError:
                asked = ask_about(item)
                if asked:
                    result.undated.append(asked)
    return result


def ask_about(item: object) -> UndatedItem | None:
    """An item Gemini wrote wrong, as an undated item, so the review popup asks the student for its date.

    Its date isn't kept even when it looks fine: Gemini got something about this item wrong, and a wrong date
    that a student trusts is worse than asking. Without a course and a title there's nothing to ask about.
    """
    if not isinstance(item, dict):
        return None
    course, title = item.get("course"), item.get("title")
    if not isinstance(course, str) or not course.strip() or not isinstance(title, str) or not title.strip():
        return None
    category, source_text, weight = item.get("category"), item.get("source_text"), item.get("weight")
    return UndatedItem(
        course=course,
        title=title,
        category=category if category in get_args(Category) else "other",
        source_text=source_text if isinstance(source_text, str) else "",
        weight=weight if isinstance(weight, (int, float)) and not isinstance(weight, bool) else None,
    )


def finish_parse(result: GeminiParse, text: str, today: date) -> tuple[list[Deadline], list[UndatedItem]]:
    """Everything done to Gemini's answer in code: no network, so it can be tested with made-up answers.

    Dates that aren't real days are asked about, wrong years are fixed, and repeating rules become dates.
    """
    # "Nov 31" in a syllabus comes back as 2026-11-31. The database refuses it, and with it the whole upload,
    # so it goes with the undated items, where the review popup asks the student for the date.
    dated, undated = [], list(result.undated)
    for deadline in result.deadlines:
        if as_date(deadline.date) is None:
            undated.append(UndatedItem(
                course=deadline.course, title=deadline.title, category=deadline.category,
                source_text=deadline.source_text, weight=deadline.weight,
            ))
        else:
            dated.append(deadline)

    days = [date.fromisoformat(d.date) for d in dated]
    starts = [day for day in (as_date(rule.start) for rule in result.recurring) if day]

    if assumed_last_year(text, days + starts, today):
        for deadline in dated:
            deadline.date = add_year(date.fromisoformat(deadline.date)).isoformat()
        for rule in result.recurring:
            def later(value: str) -> str:
                day = as_date(value)
                return add_year(day).isoformat() if day else value
            rule.start = later(rule.start)
            rule.end = later(rule.end) if rule.end else rule.end
            rule.skip = [later(value) for value in rule.skip]
            rule.also = [later(value) for value in rule.also]

    term, window, keep, spill = year_fix(text, days + starts, today)
    for deadline in dated:
        deadline.date = fit_to_term(deadline.date, window, keep, spill)
    # Where a weekly rule with no end date stops: the term's last day of classes. A syllabus that names no term
    # has none, so it's the last dated item that isn't the final exam. A named term missing from the table has
    # no good guess: its last dated item can be weeks early (a project due in early November in a term whose
    # classes run to December) and the weights would still add up to 100%, so those rules are asked about.
    if term is None:
        open_end = max((date.fromisoformat(d.date) for d in dated if d.category != "final"), default=None)
    else:
        open_end = LAST_DAY_OF_CLASSES.get(term)
        if open_end is None and window is not None and any(not rule.end for rule in result.recurring):
            log.warning("%s %d isn't in LAST_DAY_OF_CLASSES, so weekly items were asked about", term[0].title(), term[1])
    recurring, more_undated = expand_recurring(result.recurring, window, open_end, keep, NO_CLASSES.get(term))
    return dated + recurring, undated + more_undated


@app.get("/")
def home():
    return {"message": "Backend is alive"}


@app.post("/parse", response_model=SyllabusParse)
def parse(req: ParseRequest, user: dict = Depends(require_user), x_upload_id: str | None = Header(default=None)):
    if req.text.strip() == "":
        raise HTTPException(status_code=400, detail="No syllabus text provided.")

    if len(req.text) > MAX_TEXT_LENGTH:
        raise HTTPException(status_code=413, detail="That text is too long. Please shorten it to 100,000 characters or fewer.")

    with daily_read(user, clean_upload_id(x_upload_id)):
        return extract_deadlines(req.text)


def read_page(page: PageObject) -> str:
    """One PDF page as text, keeping table rows on one line under their column headers.

    Plain extraction lists a table cell by cell, so a row of seven dates (like STAT 151's lab table) turns into
    a run of dates that Gemini had to match to headers by counting, and it picked the wrong column on most runs.
    Layout mode keeps the columns lined up. It can fail on unusual fonts, so fall back to plain text then.
    """
    try:
        return page.extract_text(extraction_mode="layout") or ""
    except Exception:
        return page.extract_text() or ""


@app.post("/parse-pdf", response_model=SyllabusParse)
def parse_pdf(file: UploadFile, user: dict = Depends(require_user), x_upload_id: str | None = Header(default=None)):
    file_size = file.size

    # If upload metadata has no size, measure the underlying binary file.
    if file_size is None:
        original_position = file.file.tell()

        try:
            file.file.seek(0, 2)  # Move to the end, where the byte position equals the size.
            file_size = file.file.tell()
        finally:
            # Restore the position so subsequent reads start where expected.
            file.file.seek(original_position)

    if file_size > MAX_PDF_SIZE:
        raise HTTPException(status_code=413, detail="That PDF is too big, try pasting the text.")

    upload_id = clean_upload_id(x_upload_id)
    refuse_if_over_limit(user, upload_id)

    try:
        reader = PdfReader(file.file)
        if len(reader.pages) > MAX_PDF_PAGES:
            raise HTTPException(status_code=413, detail="That PDF is too long for a syllabus. Try pasting just the schedule.")
        text = ""

        for page in reader.pages:
            text += read_page(page) + "\n"

    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=400,
            detail="Couldn't read this PDF, try pasting the text."
        )
    if not text.strip():
        raise HTTPException(
            status_code=400, 
            detail="Couldn't read this PDF, try pasting the text."
        )

    # All of it goes to Gemini, so a PDF with far more text than any syllabus would spend the quota on one upload.
    # Refused, not cut short: the schedule is often at the end, and half a syllabus would look complete.
    if len(text) > MAX_PDF_TEXT_LENGTH:
        raise HTTPException(status_code=413, detail="That PDF has too much text for a syllabus. Try pasting just the schedule.")

    with daily_read(user, upload_id):
        return extract_deadlines(text)

@app.delete("/account", status_code=204)
def delete_account(user: dict = Depends(require_user)):
    user_id = user.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Please log in first.")
    # Take back Google Calendar access first: deleting the user deletes the token, and after that there's no way
    # to. Never stops the account being deleted.
    try:
        with httpx.Client(timeout=20) as http:
            google_calendar.disconnect(google_calendar.Store(http, SUPABASE_URL, SUPABASE_KEY, user_id), http)
    except Exception:
        pass
    try:
        res = httpx.delete(
            f"{SUPABASE_URL}/auth/v1/admin/users/{user_id}",
            headers={"Authorization": f"Bearer {SUPABASE_KEY}", "apikey": SUPABASE_KEY},
            timeout=10,
        )
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Couldn't reach Supabase. Try again.")
    if res.status_code not in (200, 204):
        raise HTTPException(status_code=502, detail="Couldn't delete your account. Try again.")


@app.post("/import-canvas", response_model=ParseResponse)
def import_canvas(req: CanvasImportRequest, user: dict = Depends(require_user)):
    validate_canvas_url(req.url)

    try:
        response = httpx.get(
            req.url,
            timeout=10,
            follow_redirects=False,
        )

        # Reject unsuccessful responses before processing their contents.
        response.raise_for_status()

    except httpx.InvalidURL:
        raise HTTPException(status_code=400, detail="Invalid Canvas calendar URL.") from None

    except httpx.HTTPError:
        raise HTTPException(
            status_code=502,
            detail=(
                "Couldn't download your Canvas calendar. "
                "Check the feed link and try again."
            )
        ) from None

    calendar_data = response.content

    try:
        calendar = Calendar.from_ical(calendar_data)
    except ValueError:
        raise HTTPException(status_code=400, detail="Couldn't read this calendar. Check your Canvas feed link.")

     # Confirm the downloaded content represents a calendar.
    if calendar.name != "VCALENDAR":
        raise HTTPException(status_code=400, detail="The feed link did not return a valid calendar.")

    deadlines = []

    for event in calendar.walk("VEVENT"):
        summary = str(event.get("SUMMARY", "")).strip()
        course = extract_canvas_course(summary)

        # Skip events with no title or no course tag (see extract_canvas_course).
        if not summary or course is None:
            continue

        title = strip_canvas_course(summary)

        try:
            start = event.decoded("DTSTART")
        except (KeyError, ValueError):
            # Skip events whose date is missing or cannot be decoded.
            continue

        # This accepts both date and datetime objects.
        if not isinstance(start, date):
            continue

        deadlines.append(
            Deadline(
                course=course,
                title=title,
                date=format_canvas_date(start),
                time=format_canvas_time(start),
                category=infer_canvas_category(title),
                source_text=summary,
                weight=None,
            )
        )

    return ParseResponse(
        deadlines=deadlines,
        instructor=None,
    )


def calendar_files(content: bytes) -> list[tuple[str, bytes]]:
    """The .ics files in an upload: the file itself, or each .ics inside a .zip (Google's export)."""
    if not content.startswith(b"PK\x03\x04"):
        return [("", content)]
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="Couldn't open that .zip file.") from None

    files = []
    total = 0
    for info in archive.infolist():
        if info.is_dir() or not info.filename.lower().endswith(".ics"):
            continue
        # zipfile stops reading a file at its listed size, so adding up the listed sizes caps what's unpacked
        total += info.file_size
        if total > MAX_CALENDAR_UNZIPPED:
            raise HTTPException(status_code=413, detail="That calendar is too big to import.")
        files.append((info.filename, archive.read(info)))
    if not files:
        raise HTTPException(status_code=400, detail="There's no calendar (.ics file) in that .zip.")
    return files


def calendar_events(calendar: Calendar, today: date) -> list[CalendarEvent]:
    """One-time events from today on, for about six months. Repeating events are left out: in a student's
    calendar they're classes, work shifts and the gym, not dates to keep track of."""
    events = []
    for event in calendar.walk("VEVENT"):
        # A series (RRULE, RDATE) or one changed day of a series (RECURRENCE-ID)
        if any(key in event for key in ("RRULE", "RDATE", "RECURRENCE-ID")):
            continue
        if str(event.get("STATUS", "")).upper() == "CANCELLED":
            continue
        try:
            start = event.decoded("DTSTART")
        except (KeyError, ValueError):
            continue
        if not isinstance(start, date):
            continue
        kept = upcoming_event(event_title(event.get("SUMMARY")), start, today)
        if kept:
            events.append(kept)
    return events


@app.post("/import-calendar", response_model=CalendarImportResponse)
def import_calendar(file: UploadFile, user: dict = Depends(require_user)):
    # The file is read here and never kept: nothing in it is saved until the student picks events on the page
    content = file.file.read(MAX_CALENDAR_FILE_SIZE + 1)
    if len(content) > MAX_CALENDAR_FILE_SIZE:
        raise HTTPException(status_code=413, detail="That file is over 5 MB. Export just the calendar you need.")

    today = edmonton_today()
    events: list[CalendarEvent] = []
    for name, data in calendar_files(content):
        try:
            calendar = Calendar.from_ical(data)
        except ValueError:
            raise HTTPException(status_code=400, detail="Couldn't read that file. Is it a calendar (.ics) file?") from None
        if calendar.name != "VCALENDAR":
            raise HTTPException(status_code=400, detail="Couldn't read that file. Is it a calendar (.ics) file?")
        if SKIPPED_CALENDAR.search(name) or SKIPPED_CALENDAR.search(str(calendar.get("X-WR-CALID", ""))):
            continue
        events.extend(calendar_events(calendar, today))

    # The same event in two calendars (an invitation, say) comes in once
    unique = {(e.date, e.time or "", e.title): e for e in events}
    ordered = [unique[key] for key in sorted(unique)]
    return CalendarImportResponse(
        events=ordered[:MAX_CALENDAR_FILE_EVENTS],
        left_out=max(0, len(ordered) - MAX_CALENDAR_FILE_EVENTS),
    )


# ===== Google Calendar import =====
# The live version of the file import above: reads the student's Google events and keeps their Cohort copies up
# to date. It never writes to Google. The rules and the sync are in google_calendar.py. The file import stays for
# Apple Calendar, Outlook and anyone who'd rather not connect.

def google_user(user: dict) -> str:
    """The student's id, once we know syncing can work here."""
    if not google_calendar.configured():
        raise HTTPException(status_code=503, detail="Google Calendar isn't set up on the server yet.")
    if not user.get("id") or not SUPABASE_URL or not SUPABASE_KEY:
        raise HTTPException(status_code=503, detail="Google Calendar needs the Supabase keys in backend/.env.")
    return user["id"]


def google_redirect(origin: str) -> str:
    # Only our own app's address: the live site when deployed, localhost when running locally. Google also
    # refuses any address that isn't listed in the Google Cloud console.
    allowed = [os.getenv("FRONTEND_URL", "").rstrip("/")] if os.getenv("FRONTEND_URL") else origins
    if origin.rstrip("/") not in allowed:
        raise HTTPException(status_code=400, detail="Google Calendar can't connect from this address.")
    return f"{origin.rstrip('/')}/google-calendar"


@app.post("/google-calendar/start")
def google_calendar_start(req: GoogleStartRequest, user: dict = Depends(require_user)):
    """Where to send the student to say yes on Google's consent screen."""
    user_id = google_user(user)
    return {"url": google_calendar.consent_url(user_id, google_redirect(req.origin), user.get("email"))}


@app.post("/google-calendar/connect", status_code=204)
def google_calendar_connect(req: GoogleConnectRequest, user: dict = Depends(require_user)):
    """Google sent the student back with a code: keep the refresh token. The page syncs right after."""
    user_id = google_user(user)
    # Must be the same Cohort account that pressed Connect (see make_state in google_calendar.py)
    if google_calendar.state_user(req.state) != user_id:
        raise HTTPException(status_code=400, detail="That link to Google ran out or wasn't yours. Press Connect again.")
    with httpx.Client(timeout=20) as http:
        try:
            refresh_token = google_calendar.exchange_code(http, req.code, google_redirect(req.origin))
            google = google_calendar.GoogleCalendar(http, google_calendar.access_token(http, refresh_token))
            email = google.email()
        except google_calendar.MissingPermission:
            raise HTTPException(
                status_code=400,
                detail="Cohort needs both boxes ticked on Google's screen to bring your events in. Press Connect and leave them ticked.",
            ) from None
        except (google_calendar.GoogleError, google_calendar.Disconnected, httpx.HTTPError):
            raise HTTPException(status_code=502, detail="Google didn't finish connecting. Try again.") from None
        store = google_calendar.Store(http, SUPABASE_URL, SUPABASE_KEY, user_id)
        google_calendar.save_connection(store, http, refresh_token, email)


@app.post("/google-calendar/sync")
def google_calendar_sync(user: dict = Depends(require_user)):
    """Bring in what changed in Google. The app calls it when the calendar opens, and from Sync now."""
    user_id = google_user(user)
    with httpx.Client(timeout=30) as http:
        store = google_calendar.Store(http, SUPABASE_URL, SUPABASE_KEY, user_id)
        try:
            changed = google_calendar.sync(
                store,
                lambda token: google_calendar.GoogleCalendar(http, google_calendar.access_token(http, token)),
                edmonton_today(),
            )
        except google_calendar.Disconnected:
            raise HTTPException(status_code=409, detail="Google stopped letting Cohort in. Connect again.") from None
        except (google_calendar.GoogleError, httpx.HTTPError):
            raise HTTPException(status_code=502, detail="Couldn't reach Google Calendar. Try again in a bit.") from None
    if changed is None:
        # Another tab is syncing right now (or it isn't connected): the app tries again in a few seconds
        return {"changed_here": 0, "busy": True}
    return {"changed_here": changed}


@app.delete("/google-calendar", status_code=204)
def google_calendar_disconnect(user: dict = Depends(require_user)):
    user_id = google_user(user)
    with httpx.Client(timeout=20) as http:
        google_calendar.disconnect(google_calendar.Store(http, SUPABASE_URL, SUPABASE_KEY, user_id), http)
