"""Checks for Google Calendar import (google_calendar.py): which Google events come in, how they follow changes
in Google, that syncing again changes nothing, and that nothing is ever written to Google. No Google account, no Supabase and no network: Google and the database are
in-memory fakes with the same methods the sync calls.

From backend/ with the venv active:
    python eval/check_google_calendar.py

Prints "ALL CHECKS PASSED", or stops at the first one that fails. CI runs it on every pull request.
"""

import json
import os

import httpx
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("GOOGLE_CLIENT_SECRET", "test-secret")  # only signs the made-up states below

import google_calendar as gc  # noqa: E402
from calendar_rules import EDMONTON  # noqa: E402

TODAY = date(2026, 12, 7)


def check(what: str, got, want) -> None:
    if got != want:
        sys.exit(f"FAIL: {what}\n  got      {got!r}\n  expected {want!r}")


def event(eid: str, title: str, start: dict, **extra) -> dict:
    return {"id": eid, "summary": title, "start": start, "end": start, "status": "confirmed", **extra}


# ===== Which Google events come in (the same rules as the file import, #160) =====

def came_in(e: dict):
    kept = gc.from_google(e, TODAY)
    return kept and (kept.title, kept.date, kept.time)


check("a timed event in UTC becomes its Edmonton day and time (UTC-6 all year)",
      came_in(event("a", "Dentist", {"dateTime": "2026-12-10T20:30:00Z"})), ("Dentist", "2026-12-10", "14:30"))
check("late evening in Edmonton is still that day, though it's tomorrow in UTC",
      came_in(event("a", "Shift", {"dateTime": "2026-12-11T04:00:00Z"})), ("Shift", "2026-12-10", "22:00"))
check("an all-day event keeps its day and has no time",
      came_in(event("a", "Flight home", {"date": "2026-12-19"})), ("Flight home", "2026-12-19", None))
check("a title is put on one line", came_in(event("a", "  Book\n club ", {"date": "2026-12-19"})), ("Book club", "2026-12-19", None))
check("a repeating series is left out",
      came_in(event("a", "CMPUT 174 lecture", {"date": "2026-12-19"}, recurrence=["RRULE:FREQ=WEEKLY"])), None)
check("one changed day of a series is left out",
      came_in(event("a", "Gym", {"date": "2026-12-19"}, recurringEventId="series")), None)
check("a cancelled event is left out", came_in(event("a", "Party", {"date": "2026-12-19"}, status="cancelled")), None)
check("a birthday is left out", came_in(event("a", "Sam's birthday", {"date": "2026-12-19"}, eventType="birthday")), None)
check("out of office is left out", came_in(event("a", "Away", {"date": "2026-12-19"}, eventType="outOfOffice")), None)
check("a past event is left out", came_in(event("a", "Old", {"date": "2026-12-06"})), None)
check("today comes in", came_in(event("a", "Today", {"date": "2026-12-07"})), ("Today", "2026-12-07", None))
check("eight months out is left out", came_in(event("a", "Later", {"date": "2027-08-07"})), None)
check("an event with no title is left out", came_in(event("a", "  ", {"date": "2026-12-19"})), None)


check("a copy from the two-way version tested in #168 is left out",
      came_in(event("cohort" + "a" * 32, "CMPUT 174 · Lab 9", {"date": "2026-12-19"})), None)


# ===== Only ever reading =====

check("every permission Cohort asks Google for is read-only", all(s.endswith(".readonly") for s in gc.SCOPES), True)
check("nothing in the Calendar API client can write", [m for m in ("create_calendar", "delete_calendar", "put_event",
      "delete_event") if hasattr(gc.GoogleCalendar, m)], [])


# ===== Connecting: the signed state =====

state = gc.make_state("user-1", now=1000)
check("a state names who started connecting", gc.state_user(state, now=1000), "user-1")
check("a state runs out after 15 minutes", gc.state_user(state, now=1000 + 15 * 60 + 1), None)
check("a changed state is refused", gc.state_user(state.replace("user-1", "user-2"), now=1000), None)
check("a made-up state is refused", gc.state_user("user-2.99999999999.abc", now=1000), None)
check("junk is refused", gc.state_user("nonsense", now=1000), None)


# ===== Fakes =====

class FakeGoogle:
    """Calendars as {id: {event id: event}}. Only the read calls exist, so a sync that tried to write to Google
    would crash here."""

    def __init__(self, calendars: dict[str, list[dict]]):
        self.calendars = {cid: {e["id"]: e for e in events} for cid, events in calendars.items()}
        self.owned = list(calendars)

    def owned_calendars(self):
        return list(self.owned)

    def events(self, calendar_id, start, end):
        if calendar_id not in self.calendars:
            raise gc.GoogleError(404)
        return [json.loads(json.dumps(e)) for e in self.calendars[calendar_id].values()]

    def still_there(self, calendar_id, eid):
        return eid in self.calendars.get(calendar_id, {})


class FakeStore:
    def __init__(self, deadlines: list[dict]):
        self.rows = [dict(d) for d in deadlines]
        self.link_rows: dict[tuple[str, str], gc.Link] = {}
        self.conn = {"refresh_token": "token", "needs_reconnect": False, "syncing_since": None}

    def claim(self):
        if self.conn is None or self.conn["needs_reconnect"] or self.conn["syncing_since"]:
            return None
        self.claims = getattr(self, "claims", 0) + 1
        self.conn["syncing_since"] = f"claim {self.claims}"
        return dict(self.conn)

    def release(self, claimed_at, **values):
        if self.conn["syncing_since"] == claimed_at:
            self.conn.update(values, syncing_since=None)

    def update_connection(self, **values):
        self.conn.update(values)

    def deadlines(self):
        return [dict(d) for d in self.rows]

    def add_personal(self, rows):
        for r in rows:
            self.rows.append({**r, "course": None, "done": False})

    def update_deadline(self, did, values):
        next(d for d in self.rows if d["id"] == did).update(values)

    def delete_deadline(self, did):
        self.rows = [d for d in self.rows if d["id"] != did]
        for link in self.link_rows.values():  # ON DELETE SET NULL
            if link.deadline_id == did:
                link.deadline_id = None

    def links(self):
        return [gc.Link(l.calendar_id, l.event_id, l.deadline_id, l.synced) for l in self.link_rows.values()]

    def save_links(self, links):
        for link in links:
            self.link_rows[link.key] = link

    def delete_link(self, key):
        self.link_rows.pop(key, None)


def run(store, google, today=TODAY):
    def google_for(token):
        if token == "dead":
            raise gc.Disconnected()
        return google
    return gc.sync(store, google_for, today)


def personal(store):
    return sorted((d["title"], d["date"], d.get("time")) for d in store.rows if d["course"] is None)


# ===== A first sync =====

PRIMARY = "student@ualberta.ca"
google = FakeGoogle({
    PRIMARY: [
        event("dentist", "Dentist", {"dateTime": "2026-12-10T21:00:00Z"}),
        event("flight", "Flight home", {"date": "2026-12-19"}),
        event("lecture", "CMPUT 174 lecture", {"dateTime": "2026-12-08T16:00:00Z"}, recurrence=["RRULE:FREQ=WEEKLY"]),
        event("bday", "Sam's birthday", {"date": "2026-12-12"}, eventType="birthday"),
    ],
    "work@group.calendar.google.com": [
        event("shift", "Shift", {"dateTime": "2026-12-11T15:00:00-06:00"}),
        # The same event in a second calendar (an invitation) comes in once
        event("flight-copy", "Flight home", {"date": "2026-12-19"}),
    ],
    "en.canadian#holiday@group.v.calendar.google.com": [event("xmas", "Christmas", {"date": "2026-12-25"})],
})
store = FakeStore([
    {"id": "11111111-1111-1111-1111-111111111111", "course": "CMPUT 174", "title": "Assignment 3",
     "date": "2026-12-09", "time": "23:59:00", "done": False},
    # Brought in earlier from a Google export (#160): linked, not added again
    {"id": "33333333-3333-3333-3333-333333333333", "course": None, "title": "Shift",
     "date": "2026-12-11", "time": "15:00:00", "done": False},
    # Typed in on the calendar: left alone
    {"id": "44444444-4444-4444-4444-444444444444", "course": None, "title": "Call home",
     "date": "2026-12-13", "time": None, "done": False},
])

check("first sync brings in two new events (the export's Shift is linked, not added)", run(store, google), 2)
check("Cohort now has Google's one-time events as personal dates, once each", personal(store), [
    ("Call home", "2026-12-13", None),
    ("Dentist", "2026-12-10", "15:00"),
    ("Flight home", "2026-12-19", None),
    ("Shift", "2026-12-11", "15:00:00"),
])
check("the sync let go of its claim and noted when it synced",
      (store.conn["syncing_since"], store.conn.get("last_synced_at") is not None), (None, True))

# ===== Syncing again changes nothing =====

check("a second sync changes nothing", run(store, google), 0)

# ===== Changes on either side =====

# Moved in Google: the Cohort copy moves
google.calendars[PRIMARY]["dentist"]["start"] = {"dateTime": "2026-12-14T17:00:00Z"}
# Edited in Cohort, unchanged in Google: the student's edit stays
flight = next(d for d in store.rows if d["title"] == "Flight home")
flight["title"] = "Flight home (YEG)"
# Deleted in Cohort: not brought back
shift_id = next(d["id"] for d in store.rows if d["title"] == "Shift")
store.delete_deadline(shift_id)
# A new event in Google
google.calendars[PRIMARY]["coffee"] = event("coffee", "Coffee with TA", {"date": "2026-12-16"})

check("Google's move, the new event: two changes here", run(store, google), 2)
check("Cohort follows Google's move, keeps the student's edit and their delete", personal(store), [
    ("Call home", "2026-12-13", None),
    ("Coffee with TA", "2026-12-16", None),
    ("Dentist", "2026-12-14", "11:00"),
    ("Flight home (YEG)", "2026-12-19", None),
])

# Deleted in Google: deleted in Cohort, unless ticked done
coffee = next(d for d in store.rows if d["title"] == "Coffee with TA")
coffee["done"] = True
del google.calendars[PRIMARY]["coffee"]
del google.calendars[PRIMARY]["dentist"]
run(store, google)
check("an event deleted in Google is deleted here, a done one stays", personal(store), [
    ("Call home", "2026-12-13", None),
    ("Coffee with TA", "2026-12-16", None),
    ("Flight home (YEG)", "2026-12-19", None),
])

# A calendar Google wouldn't list this time: its events aren't taken for deleted
class FlakyGoogle(FakeGoogle):
    def events(self, calendar_id, start, end):
        if calendar_id == PRIMARY:
            raise gc.GoogleError(500)
        return super().events(calendar_id, start, end)

flaky = FlakyGoogle({})
flaky.calendars, flaky.owned = google.calendars, google.owned
before = personal(store)
run(store, flaky)
check("a calendar Google couldn't list keeps its dates", personal(store), before)

# Once the flight is in the past, its date stays, and so does its link for a month
run(store, google, today=TODAY + timedelta(days=13))
check("a past event's date stays", "Flight home (YEG)" in [t for t, _, _ in personal(store)], True)
check("and its link, for a while", any(l.event_id == "flight" for l in store.links()), True)
run(store, google, today=TODAY + timedelta(days=60))
check("its link is let go after a month", any(l.event_id == "flight" for l in store.links()), False)

# ===== Events that are no longer listed, but weren't deleted =====

google.calendars[PRIMARY]["dentist2"] = event("dentist2", "Dentist", {"date": "2026-12-28"})
google.calendars[PRIMARY]["trip"] = event("trip", "Trip", {"date": "2026-12-29"})
google.calendars[PRIMARY]["club"] = event("club", "Club", {"date": "2026-12-30"})
run(store, google)
check("three more events came in", {"Dentist", "Trip", "Club"} <= {t for t, _, _ in personal(store)}, True)
# Moved into the past, moved a year out, turned into a weekly series: none of them are listed any more
google.calendars[PRIMARY]["dentist2"]["start"] = {"date": "2026-12-01"}
google.calendars[PRIMARY]["trip"]["start"] = {"date": "2027-12-29"}
google.calendars[PRIMARY]["club"]["recurrence"] = ["RRULE:FREQ=WEEKLY"]
run(store, google)
check("an event moved out of range in Google keeps its date in Cohort",
      {"Dentist", "Trip", "Club"} <= {t for t, _, _ in personal(store)}, True)

# ===== Only one sync at a time, and a dead token =====

store.conn["syncing_since"] = "another tab"
check("a second sync while one runs does nothing", run(store, google), None)
check("and leaves the other sync's claim alone", store.conn["syncing_since"], "another tab")
store.conn["syncing_since"] = None

store.conn["refresh_token"] = "dead"
try:
    run(store, google)
    sys.exit("FAIL: a refused token should stop the sync")
except gc.Disconnected:
    pass
check("a refused token asks the student to connect again", store.conn["needs_reconnect"], True)
check("and the claim is let go", store.conn["syncing_since"], None)

# ===== Connecting a different Google account =====

class ConnectStore(FakeStore):
    def connection(self):
        return dict(self.conn) if self.conn else None

    def save_connection(self, refresh_token, email):
        self.conn = {**(self.conn or {}), "refresh_token": refresh_token,
                     "google_email": email, "needs_reconnect": False, "syncing_since": None}

    def forget(self):
        self.link_rows.clear()
        self.conn = None


calls = []
def google_server(request: httpx.Request) -> httpx.Response:
    calls.append(f"{request.method} {request.url.path}")
    if request.url.path == "/token":
        return httpx.Response(200, json={"access_token": "access"})
    return httpx.Response(204)

with httpx.Client(transport=httpx.MockTransport(google_server)) as http:
    switching = ConnectStore([])
    switching.conn["google_email"] = "old@gmail.com"
    run(switching, FakeGoogle({"old@gmail.com": [event("a", "Flight", {"date": "2026-12-19"})]}))
    gc.save_connection(switching, http, "new-token", "student@ualberta.ca")
    check("switching accounts takes back the old account's access, and nothing else", calls, ["POST /revoke"])
    check("and starts fresh", switching.links(), [])
    run(switching, FakeGoogle({"student@ualberta.ca": []}))
    check("the old account's events stay as personal dates", personal(switching), [("Flight", "2026-12-19", None)])

    calls.clear()
    same = ConnectStore([])
    same.conn["google_email"] = "student@ualberta.ca"
    run(same, FakeGoogle({"student@ualberta.ca": [event("a", "Flight", {"date": "2026-12-19"})]}))
    gc.save_connection(same, http, "new-token", "student@ualberta.ca")
    check("connecting the same account again keeps everything",
          (calls, len(same.links()), same.conn["refresh_token"]), ([], 1, "new-token"))

# ===== The 300 limit =====

many = FakeGoogle({PRIMARY: [event(f"e{n}", f"Event {n}", {"date": (TODAY + timedelta(days=n % 150)).isoformat()}) for n in range(400)]})
crowded = FakeStore([])
run(crowded, many)
check("only the soonest 300 come in", len(crowded.rows), 300)
check("and the latest one in is no later than any left out",
      max(d["date"] for d in crowded.rows) <= min(
          e.date for e in (gc.from_google(x, TODAY) for x in many.calendars[PRIMARY].values())
          if (e.title, e.date) not in {(d["title"], d["date"]) for d in crowded.rows}
      ), True)
check("syncing again adds nothing more", run(crowded, many), 0)

# ===== Times in Edmonton =====

check("Edmonton midnight is UTC-6 in winter",
      gc.edmonton_midnight(date(2027, 1, 15)).astimezone(timezone.utc), datetime(2027, 1, 15, 6, tzinfo=timezone.utc))
check("and in summer, since Alberta stopped changing its clocks in 2026",
      gc.edmonton_midnight(date(2027, 7, 15)).astimezone(timezone.utc), datetime(2027, 7, 15, 6, tzinfo=timezone.utc))
check("EDMONTON is the pinned zone", str(EDMONTON), "America/Edmonton")

print("ALL CHECKS PASSED")
