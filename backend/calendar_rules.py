"""Edmonton's clock, and which events from someone's own calendar come into Cohort.

Two features read a student's calendar: the one-time file import (POST /import-calendar, #160) and Google
Calendar sync (google_calendar.py). Both follow the rules here, so an event that one would bring in, the other
does too.
"""

import re
import zoneinfo
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from models import CalendarEvent

# Alberta stopped changing its clocks in 2026. A server whose own time zone files are older than that still
# has Edmonton an hour behind all winter, which would put a Canvas assignment due at 6:00 PM on the calendar
# at 5:00 PM. So the rules always come from the tzdata package pinned in requirements.txt, never from the server.
zoneinfo.reset_tzpath(to=[])
EDMONTON = ZoneInfo("America/Edmonton")

CALENDAR_IMPORT_DAYS = 183              # bring in about the next six months: this term and the next
# Google Calendar sync keeps the soonest this many. The file import's picker shows this many at a time too
# (PICKER_LIMIT in calendarImport.ts); its reply has its own, larger bound (MAX_CALENDAR_FILE_EVENTS in main.py).
MAX_CALENDAR_EVENTS = 300
MAX_CALENDAR_TITLE = 200
# Calendars Google adds to everyone's export: public holidays and contacts' birthdays. They're not the
# student's own dates, and a holiday calendar alone would fill the picker.
SKIPPED_CALENDAR = re.compile(r"#(?:holiday|contacts)@group\.v\.calendar\.google\.com", re.IGNORECASE)


def edmonton_today() -> date:
    """Today at the U of A. The server's own clock is UTC, which is already tomorrow by 5 or 6 PM in Edmonton."""
    return datetime.now(EDMONTON).date()


def format_canvas_date(value: date | datetime) -> str:
    if isinstance(value, datetime):
        # Convert timezone-aware timestamps before choosing the calendar day.
        if value.tzinfo is not None:
            value = value.astimezone(EDMONTON)

        return value.date().isoformat()

    # Date-only values already identify the intended calendar day.
    return value.isoformat()


def format_canvas_time(value: date | datetime) -> str | None:
    # Canvas gives assignments an exact due time, so keep it as "HH:MM" Edmonton time (#93).
    # All-day events are date-only and have no time, which the calendar shows as unknown.
    if not isinstance(value, datetime):
        return None

    if value.tzinfo is not None:
        value = value.astimezone(EDMONTON)

    return value.strftime("%H:%M")


def event_title(summary: object) -> str:
    """A calendar event's title on one line, cut to a length the calendar can show. Empty when it has none."""
    return " ".join(str(summary or "").split())[:MAX_CALENDAR_TITLE].strip()


def upcoming_event(title: str, start: date | datetime, today: date) -> CalendarEvent | None:
    """The event as Cohort keeps it, or None when it's outside today through about six months or has no title.
    Same conversion as Canvas: a timed event becomes its Edmonton day and start time, an all-day one keeps its
    day and has no time. Whether it repeats or was cancelled is for the caller to check, since every calendar
    format says that differently."""
    if not title:
        return None
    day = format_canvas_date(start)
    if not today.isoformat() <= day <= (today + timedelta(days=CALENDAR_IMPORT_DAYS)).isoformat():
        return None
    return CalendarEvent(title=title, date=day, time=format_canvas_time(start))
