"""Google Calendar import: bring a student's Google events into Cohort, and keep them up to date there.

One-time events in the Google calendars the student owns come in as personal dates, by the same rules as the file
import (#160, calendar_rules.py): today through about six months, no repeating events, no cancelled ones, no
holiday or birthday calendars. When an event changes in Google, the copy in Cohort changes too; when it's deleted
there, it's deleted here (unless it was ticked done). A date the student deletes in Cohort isn't brought back.

It only reads. Nothing from Cohort is ever written to Google: students keep checking their deadlines in Cohort,
which is why the two-way version (#168) was turned down. Google's permissions are the narrowest that allows this:
see the list of calendars, and read events only in calendars the student owns.

The sync itself (sync()) only talks to two small interfaces, Store (our database) and GoogleCalendar (Google's
API), so eval/check_google_calendar.py can run it against in-memory fakes. The deciding is done by plan_pull(),
which has no I/O at all.
"""

import base64
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, time as clock, timedelta
from urllib.parse import quote, urlencode

import httpx
from dotenv import load_dotenv

from calendar_rules import (
    CALENDAR_IMPORT_DAYS,
    EDMONTON,
    MAX_CALENDAR_EVENTS,
    SKIPPED_CALENDAR,
    event_title,
    upcoming_event,
)
from models import CalendarEvent

load_dotenv()  # this module reads its keys when it's imported, before main.py loads backend/.env
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "")

# Both read-only. Google calls them "sensitive", so anyone outside the test users needs the app verified first
# (docs/how-it-works.md, "Google Calendar import").
SCOPES = [
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",  # see which calendars they have
    "https://www.googleapis.com/auth/calendar.events.owned.readonly",  # read events in calendars they own
]
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
API = "https://www.googleapis.com/calendar/v3"

# Events the two-way version tested in #168 copied into a "Cohort" calendar in testers' Google accounts. Those
# are Cohort's own dates, so they're never brought back in as personal ones.
OUR_EVENT_ID = re.compile(r"^cohort[0-9a-f]{32}$")
# A date whose event has gone into the past keeps its link this long, so an event moved from last week to next
# week still updates the date it became instead of coming in a second time
KEEP_PAST_LINKS_DAYS = 30
# Google's own event types that aren't plans: birthdays, out of office, focus time, working location
KEPT_EVENT_TYPES = {"default", "fromGmail"}
STATE_LIFETIME = 15 * 60  # seconds to finish Google's consent screen


def configured() -> bool:
    return bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)


# ===== Connecting =====
# The consent screen sends the student back to the app's /google-calendar page with a code, and the page hands
# it to the backend along with the student's own login. "state" says which Cohort account started connecting,
# signed so it can't be made up. The backend only accepts it from that same account, so nobody can send someone
# a link that connects the other person's Google Calendar to their own Cohort account.

def _sign(payload: str) -> str:
    digest = hmac.new(GOOGLE_CLIENT_SECRET.encode(), payload.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")


def make_state(user_id: str, now: float | None = None) -> str:
    payload = f"{user_id}.{int((now or time.time()) + STATE_LIFETIME)}"
    return f"{payload}.{_sign(payload)}"


def state_user(state: str, now: float | None = None) -> str | None:
    """The Cohort user who started connecting, or None if the state is made up or too old."""
    payload, _, signature = state.rpartition(".")
    user_id, _, expires = payload.rpartition(".")
    if not user_id or not expires.isdigit() or not hmac.compare_digest(signature, _sign(payload)):
        return None
    if int(expires) < (now or time.time()):
        return None
    return user_id


def consent_url(user_id: str, redirect_uri: str, email: str | None) -> str:
    params = {
        "client_id": GOOGLE_CLIENT_ID,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(SCOPES),
        # A refresh token, so syncing keeps working after the hour an access token lasts. "consent" makes Google
        # send one every time, including when someone connects a second time.
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": make_state(user_id),
    }
    if email:
        # Most students' calendar is their @ualberta.ca Google account, the same address they log in with
        params["login_hint"] = email
    return f"{AUTH_URL}?{urlencode(params)}"


class GoogleError(Exception):
    def __init__(self, status: int, message: str = ""):
        super().__init__(f"Google answered {status}: {message[:300]}")
        self.status = status


class Disconnected(Exception):
    """Google no longer accepts the refresh token: the student removed Cohort's access or changed password."""


class MissingPermission(Exception):
    """The student unticked one of the boxes on Google's consent screen."""


def exchange_code(http: httpx.Client, code: str, redirect_uri: str) -> str:
    """Trade the consent screen's code for a refresh token."""
    res = http.post(TOKEN_URL, data={
        "code": code,
        "client_id": GOOGLE_CLIENT_ID,
        "client_secret": GOOGLE_CLIENT_SECRET,
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
    })
    if res.status_code != 200:
        raise GoogleError(res.status_code, res.text)
    tokens = res.json()
    granted = set(tokens.get("scope", "").split())
    if not set(SCOPES) <= granted or not tokens.get("refresh_token"):
        # Revoke what was granted, so a half-connected account doesn't linger in their Google settings
        revoke(http, tokens.get("refresh_token") or tokens.get("access_token", ""))
        raise MissingPermission()
    return tokens["refresh_token"]


def access_token(http: httpx.Client, refresh_token: str) -> str:
    res = http.post(TOKEN_URL, data={
        "client_id": GOOGLE_CLIENT_ID,
        "client_secret": GOOGLE_CLIENT_SECRET,
        "refresh_token": refresh_token,
        "grant_type": "refresh_token",
    })
    if res.status_code == 400 and "invalid_grant" in res.text:
        raise Disconnected()
    if res.status_code != 200:
        raise GoogleError(res.status_code, res.text)
    return res.json()["access_token"]


def revoke(http: httpx.Client, token: str) -> None:
    """Remove Cohort from the student's Google account. Best effort: a token that's already dead is fine."""
    if not token:
        return
    try:
        http.post(REVOKE_URL, data={"token": token})
    except httpx.HTTPError:
        pass


# ===== Google's Calendar API =====

class GoogleCalendar:
    """The few Calendar API calls the sync makes, with one access token."""

    def __init__(self, http: httpx.Client, token: str):
        self.http = http
        self.headers = {"Authorization": f"Bearer {token}"}

    def _call(self, method: str, path: str, **kwargs) -> dict:
        # Google turns away bursts with 403 "rate limit exceeded" or 429, so wait and try again a few times
        # before giving up
        for wait in (1, 2, 4, 0):
            res = self.http.request(method, f"{API}{path}", headers=self.headers, **kwargs)
            limited = res.status_code == 429 or (res.status_code == 403 and "ateLimitExceeded" in res.text)
            if limited and wait:
                time.sleep(wait)
                continue
            if res.status_code >= 400:
                raise GoogleError(res.status_code, res.text)
            return res.json() if res.content else {}
        raise AssertionError("unreachable")

    def _pages(self, path: str, params: dict) -> list[dict]:
        items: list[dict] = []
        page = None
        for _ in range(10):  # 25,000 items at most; nobody's calendar is that big
            data = self._call("GET", path, params={**params, **({"pageToken": page} if page else {})})
            items.extend(data.get("items", []))
            page = data.get("nextPageToken")
            if not page:
                break
        return items

    def email(self) -> str | None:
        # The primary calendar's id is the account's address
        return self._call("GET", "/users/me/calendarList/primary").get("id")

    def owned_calendars(self) -> list[str]:
        # Hidden ones too: hiding a calendar in Google isn't deleting it, so its events must not count as deleted
        calendars = self._pages("/users/me/calendarList", {"minAccessRole": "owner", "maxResults": 250, "showHidden": "true"})
        return [c["id"] for c in calendars if not c.get("deleted")]

    def events(self, calendar_id: str, start: datetime, end: datetime | None) -> list[dict]:
        params = {"timeMin": start.isoformat(), "showDeleted": "false", "maxResults": 2500}
        if end:
            params["timeMax"] = end.isoformat()
        return self._pages(f"/calendars/{_path(calendar_id)}/events", params)

    def still_there(self, calendar_id: str, event_id: str) -> bool:
        """Whether an event that wasn't listed still exists. Only a clear "gone" (deleted, or its calendar
        deleted) counts as gone; anything else, like Google erroring, counts as still there."""
        try:
            event = self._call("GET", f"/calendars/{_path(calendar_id)}/events/{quote(event_id, safe='')}")
        except GoogleError as e:
            return e.status not in (404, 410)
        return event.get("status") != "cancelled"

def _path(calendar_id: str) -> str:
    # Calendar ids are addresses like "abc@group.calendar.google.com", and Google's own ones contain "#"
    return quote(calendar_id, safe="")


# ===== Our database =====

@dataclass
class Link:
    calendar_id: str
    event_id: str
    deadline_id: str | None  # None once the student deleted the date in Cohort
    synced: str              # the event as last brought in, see synced_value()

    @property
    def key(self) -> tuple[str, str]:
        return (self.calendar_id, self.event_id)

    @property
    def date(self) -> str:
        return json.loads(self.synced)[1]


class Store:
    """The backend's reads and writes for one student, through Supabase's API with the service role key.
    Every query is filtered to that student, so one sync can never touch anyone else's rows."""

    def __init__(self, http: httpx.Client, url: str, key: str, user_id: str):
        self.http = http
        self.rest = f"{url}/rest/v1"
        self.user_id = user_id
        self.headers = {"Authorization": f"Bearer {key}", "apikey": key}

    def _call(self, method: str, path: str, *, params: dict | None = None, json_body=None, prefer: str = "") -> list:
        headers = {**self.headers, **({"Prefer": prefer} if prefer else {})}
        res = self.http.request(method, f"{self.rest}/{path}", params=params, json=json_body, headers=headers)
        if res.status_code >= 400:
            raise RuntimeError(f"Supabase answered {res.status_code} to {method} {path}: {res.text[:300]}")
        return res.json() if res.content else []

    def _mine(self, **filters: str) -> dict:
        return {"user_id": f"eq.{self.user_id}", **filters}

    # --- the connection ---
    def connection(self) -> dict | None:
        rows = self._call("GET", "google_calendar_connections", params=self._mine())
        return rows[0] if rows else None

    def save_connection(self, refresh_token: str, email: str | None) -> None:
        self._call("POST", "google_calendar_connections", params={"on_conflict": "user_id"}, json_body={
            "user_id": self.user_id,
            "refresh_token": refresh_token,
            "google_email": email,
            "needs_reconnect": False,
            "syncing_since": None,
            "connected_at": datetime.now(EDMONTON).isoformat(),
        }, prefer="resolution=merge-duplicates")

    def claim(self) -> dict | None:
        rows = self._call("POST", "rpc/claim_google_calendar_sync", json_body={"p_user": self.user_id})
        return rows[0] if rows else None

    def update_connection(self, **values) -> None:
        self._call("PATCH", "google_calendar_connections", params=self._mine(), json_body=values)

    def release(self, claimed_at: str, **values) -> None:
        """End this sync's claim, unless it ran out and another sync has claimed it since."""
        self._call("PATCH", "google_calendar_connections", params=self._mine(syncing_since=f"eq.{claimed_at}"),
                   json_body={**values, "syncing_since": None})

    def forget(self) -> None:
        """Disconnect: the links go, and nothing in deadlines (those stay as personal dates)."""
        self._call("DELETE", "google_calendar_links", params=self._mine())
        self._call("DELETE", "google_calendar_connections", params=self._mine())

    # --- deadlines ---
    def deadlines(self) -> list[dict]:
        return self._call("GET", "deadlines", params=self._mine(
            select="id,course,title,date,time,done",
        ))

    def add_personal(self, rows: list[dict]) -> None:
        if rows:
            self._call("POST", "deadlines", json_body=[
                {**row, "user_id": self.user_id, "course": None, "category": "personal", "source_text": None, "weight": None}
                for row in rows
            ], prefer="return=minimal")

    def update_deadline(self, deadline_id: str, values: dict) -> None:
        self._call("PATCH", "deadlines", params=self._mine(id=f"eq.{deadline_id}"), json_body=values)

    def delete_deadline(self, deadline_id: str) -> None:
        self._call("DELETE", "deadlines", params=self._mine(id=f"eq.{deadline_id}"))

    # --- links ---
    def links(self) -> list[Link]:
        rows = self._call("GET", "google_calendar_links", params=self._mine(select="calendar_id,event_id,deadline_id,synced"))
        return [Link(**row) for row in rows]

    def save_links(self, links: list[Link]) -> None:
        if links:
            self._call("POST", "google_calendar_links", params={"on_conflict": "user_id,calendar_id,event_id"}, json_body=[
                {"user_id": self.user_id, "calendar_id": l.calendar_id, "event_id": l.event_id,
                 "deadline_id": l.deadline_id, "synced": l.synced}
                for l in links
            ], prefer="resolution=merge-duplicates,return=minimal")

    def delete_link(self, key: tuple[str, str]) -> None:
        self._call("DELETE", "google_calendar_links", params=self._mine(
            calendar_id=f"eq.{key[0]}", event_id=f"eq.{key[1]}",
        ))


# ===== Deciding =====

def edmonton_midnight(day: date) -> datetime:
    return datetime.combine(day, clock(0), tzinfo=EDMONTON)


def _start(when: dict) -> date | datetime | None:
    """An event's start or end: a "date" for all-day events, a "dateTime" with its offset otherwise."""
    try:
        if "dateTime" in when:
            return datetime.fromisoformat(when["dateTime"].replace("Z", "+00:00"))
        if "date" in when:
            return date.fromisoformat(when["date"])
    except ValueError:
        pass
    return None


def from_google(event: dict, today: date) -> CalendarEvent | None:
    """The Google event as a Cohort date, or None when it shouldn't come in (same rules as the file import)."""
    # A series, or one changed day of a series: classes, shifts and the gym, not dates to keep track of
    if event.get("recurrence") or event.get("recurringEventId"):
        return None
    if OUR_EVENT_ID.match(event.get("id", "")):
        return None
    if event.get("status") == "cancelled" or event.get("eventType", "default") not in KEPT_EVENT_TYPES:
        return None
    start = _start(event.get("start") or {})
    if start is None:
        return None
    return upcoming_event(event_title(event.get("summary")), start, today)


def synced_value(e: CalendarEvent) -> str:
    return json.dumps([e.title, e.date, e.time])


@dataclass
class PullPlan:
    add: list[tuple[tuple[str, str], CalendarEvent]] = field(default_factory=list)
    # A personal date already in Cohort with the same title and day (brought in from an export with #160, say),
    # now linked to the event instead of being added a second time
    adopt: list[tuple[tuple[str, str], dict, CalendarEvent]] = field(default_factory=list)
    change: list[tuple[Link, CalendarEvent]] = field(default_factory=list)
    remove: list[Link] = field(default_factory=list)     # gone from Google: delete the date, then the link
    unlink: list[Link] = field(default_factory=list)     # forget the link; the date (if any) is kept


def plan_pull(
    events: dict[tuple[str, str], CalendarEvent],
    unreadable: set[str],
    links: list[Link],
    deadlines: list[dict],
    today: date,
) -> PullPlan:
    """What to change in Cohort so it matches the student's Google events.

    events: every event that passed from_google(), by (calendar, event id). unreadable: calendars Google
    wouldn't list this time; their links are left alone rather than taken for deleted."""
    plan = PullPlan()
    by_id = {d["id"]: d for d in deadlines}
    linked = {l.key: l for l in links}

    for link in links:
        event = events.get(link.key)
        if event is None:
            deadline = by_id.get(link.deadline_id or "")
            if link.date < today.isoformat():
                # In the past, so Google doesn't list it any more, and the date stays as it is
                if link.date < (today - timedelta(days=KEEP_PAST_LINKS_DAYS + 1)).isoformat():
                    plan.unlink.append(link)
            elif link.calendar_id in unreadable:
                continue
            elif deadline and not deadline["done"]:
                plan.remove.append(link)
            elif deadline is None:
                # Deleted in both places: nothing left to remember
                plan.unlink.append(link)
            # Ticked done in Cohort, then deleted in Google: the student's tick stays, and so does the link
        elif link.deadline_id and link.deadline_id in by_id and synced_value(event) != link.synced:
            plan.change.append((link, event))

    # New events, soonest first, up to the same limit as the file import. The same event in two calendars (an
    # invitation, say) comes in once, like the file import.
    # Compared with what each linked event was when brought in, so a copy still counts after the student renamed
    # it in Cohort, deleted it, or its calendar couldn't be read this time
    seen = set()
    for link in links:
        title, day, at = json.loads(link.synced)
        seen.add((day, at or "", title))
    taken = {l.deadline_id for l in links if l.deadline_id}
    free = {}
    for d in deadlines:
        if d["course"] is None and d["id"] not in taken:
            free.setdefault((d["date"], d["title"]), d)
    room = MAX_CALENDAR_EVENTS - sum(1 for l in links if l.deadline_id and l.key in events)
    for key, event in sorted(events.items(), key=lambda kv: (kv[1].date, kv[1].time or "", kv[1].title)):
        if key in linked or room <= 0:
            continue
        same = (event.date, event.time or "", event.title)
        if same in seen:
            continue
        seen.add(same)
        room -= 1
        existing = free.pop((event.date, event.title), None)
        if existing:
            plan.adopt.append((key, existing, event))
        else:
            plan.add.append((key, event))
    return plan


# ===== Syncing =====

def sync(store: Store, google_for, today: date) -> int | None:
    """Bring Google's changes into Cohort once. Returns how many dates were added, changed or removed here (so
    the page knows to reload), or None when another sync for this student is already running.

    google_for(refresh_token) gives a GoogleCalendar; it raises Disconnected when Google refuses the token."""
    connection = store.claim()
    if connection is None:
        return None
    synced = False
    try:
        try:
            google: GoogleCalendar = google_for(connection["refresh_token"])
        except Disconnected:
            store.update_connection(needs_reconnect=True)
            raise
        start = edmonton_midnight(today)
        end = edmonton_midnight(today + timedelta(days=CALENDAR_IMPORT_DAYS + 1))
        events: dict[tuple[str, str], CalendarEvent] = {}
        unreadable: set[str] = set()
        for calendar_id in google.owned_calendars():
            if SKIPPED_CALENDAR.search(calendar_id):
                continue
            try:
                found = google.events(calendar_id, start, end)
            except GoogleError:
                unreadable.add(calendar_id)
                continue
            for event in found:
                kept = from_google(event, today)
                if kept:
                    events[(calendar_id, event["id"])] = kept
        plan = plan_pull(events, unreadable, store.links(), store.deadlines(), today)
        # An event that's no longer listed may only have moved into the past or past six months, become a
        # repeating event, or lost its title. Only delete the student's date when Google says the event is gone.
        kept = [link for link in plan.remove if google.still_there(link.calendar_id, link.event_id)]
        plan.remove = [link for link in plan.remove if link not in kept]
        changed = apply_pull(store, plan)
        synced = True
        return changed
    finally:
        values: dict = {"last_synced_at": datetime.now(EDMONTON).isoformat()} if synced else {}
        try:
            store.release(connection["syncing_since"], **values)
        except Exception:
            pass  # the claim runs out after ten minutes anyway


def apply_pull(store: Store, plan: PullPlan) -> int:
    new_links: list[Link] = []
    added = []
    for key, event in plan.add:
        # Our own id for the new date, so its link can be saved without reading it back
        deadline_id = str(uuid.uuid4())
        added.append({"id": deadline_id, "title": event.title, "date": event.date, "time": event.time})
        new_links.append(Link(key[0], key[1], deadline_id, synced_value(event)))
    store.add_personal(added)
    for key, deadline, event in plan.adopt:
        if event.time and not deadline["time"]:
            # Fill in a time the student's copy doesn't have; one it has (maybe set by them) stays
            store.update_deadline(deadline["id"], {"time": event.time})
        new_links.append(Link(key[0], key[1], deadline["id"], synced_value(event)))
    for link, event in plan.change:
        store.update_deadline(link.deadline_id, {"title": event.title, "date": event.date, "time": event.time})
        new_links.append(Link(link.calendar_id, link.event_id, link.deadline_id, synced_value(event)))
    store.save_links(new_links)
    for link in plan.remove:
        store.delete_deadline(link.deadline_id)
        store.delete_link(link.key)
    for link in plan.unlink:
        store.delete_link(link.key)
    return len(plan.add) + len(plan.change) + len(plan.remove)


def save_connection(store: Store, http: httpx.Client, refresh_token: str, email: str | None) -> None:
    """Keep a new connection. Connecting a different Google account than before first disconnects the old one:
    Cohort's access to it is taken back and its links are forgotten, so the old
    account's events (which the new one can't see) aren't taken for deleted. Connecting the same account again
    keeps everything. Its old key isn't revoked, since that could also revoke the new one."""
    old = store.connection()
    if old and old.get("google_email") != email:
        disconnect(store, http)
    store.save_connection(refresh_token, email)


def disconnect(store: Store, http: httpx.Client) -> None:
    """Take back Cohort's access and forget the connection. Dates that came from Google stay in Cohort as
    ordinary personal dates."""
    connection = store.connection()
    if connection is None:
        return
    revoke(http, connection["refresh_token"])
    store.forget()
