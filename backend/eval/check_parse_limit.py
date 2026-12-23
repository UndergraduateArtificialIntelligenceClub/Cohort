"""Checks for the 20 reads a day each student gets: what uses one up and what doesn't. Gemini is faked, so
no key and no network.

A read only uses one up when it reaches Gemini and comes back with deadlines. A file that isn't a PDF, a scanned
PDF, one that's too long, and Gemini being down or answering badly all fail without costing the student one.
A phone's automatic resend of the same upload counts once. And the limit still stops the 21st read.

From backend/ with the venv active:
    python eval/check_parse_limit.py

Prints each check, then "ALL CHECKS PASSED", or exits with an error if any failed. CI runs it on every pull request.
"""

import io
import json
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient  # noqa: E402
from pypdf import PdfWriter  # noqa: E402

import main as backend  # noqa: E402

logging.getLogger("pypdf").setLevel(logging.ERROR)  # it complains about the file that isn't a PDF, on purpose
backend.app.dependency_overrides[backend.require_user] = lambda: {"id": "student"}
client = TestClient(backend.app)

GOOD_REPLY = json.dumps({"deadlines": [], "undated": [], "instructor": None})


class FakeGemini:
    """Stands in for the Gemini client: answers with `reply`, or raises `error`, and counts the calls."""

    def __init__(self):
        self.calls = 0
        self.reply = GOOD_REPLY
        self.error: Exception | None = None
        self.interactions = self

    def create(self, **_):
        self.calls += 1
        if self.error:
            raise self.error
        return type("Interaction", (), {"output_text": self.reply})()


gemini = FakeGemini()
backend.get_client = lambda: gemini


def blank_pdf(pages: int) -> bytes:
    """A PDF with no text on it, like a scanned syllabus."""
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=612, height=792)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def send_text(text="Assignment 1 due Oct 3", upload_id: str | None = None):
    headers = {"X-Upload-Id": upload_id} if upload_id else {}
    return client.post("/parse", json={"text": text}, headers=headers)


def send_pdf(content: bytes, name="syllabus.pdf"):
    return client.post("/parse-pdf", files={"file": (name, content, "application/pdf")})


def new_day():
    backend.daily_reads.clear()
    gemini.reply, gemini.error, gemini.calls = GOOD_REPLY, None, 0


def good_reads_left() -> int:
    """Reads that succeed before the limit refuses one."""
    gemini.reply, gemini.error = GOOD_REPLY, None
    for done in range(30):
        res = send_text()
        if res.status_code == 429:
            return done
        assert res.status_code == 200, res.text
    return 30


failures = []


def check(what: str, got, want) -> None:
    ok = got == want
    print(f"{'ok  ' if ok else 'FAIL'}  {what}: got {got!r}, expected {want!r}")
    if not ok:
        failures.append(what)


def failed_reads_cost_nothing(what: str, send, status: int, times=5) -> None:
    new_day()
    codes = {send().status_code for _ in range(times)}
    check(f"{what} is refused with {status}", codes, {status})
    check(f"{times} of those leave all 20 reads", good_reads_left(), 20)


# Refused before Gemini is called
failed_reads_cost_nothing("a file that isn't a PDF", lambda: send_pdf(b"just some words", "notes.txt"), 400)
failed_reads_cost_nothing("a scanned PDF with no text", lambda: send_pdf(blank_pdf(1)), 400)
failed_reads_cost_nothing("a PDF over 150 pages", lambda: send_pdf(blank_pdf(151)), 413)
failed_reads_cost_nothing("pasted text over 100,000 characters", lambda: send_text("x" * 100_001), 413)


# Gemini fails: not the student's doing
def gemini_down():
    gemini.error = Exception("503 UNAVAILABLE")
    return send_text()


def gemini_out_of_requests():
    gemini.error = Exception("429 RESOURCE_EXHAUSTED")
    return send_text()


def gemini_bad_reply():
    gemini.error, gemini.reply = None, '{"deadlines": "not a list"}'
    return send_text()


failed_reads_cost_nothing("Gemini busy", gemini_down, 503)
failed_reads_cost_nothing("Gemini out of requests", gemini_out_of_requests, 429)
failed_reads_cost_nothing("Gemini's answer in the wrong format", gemini_bad_reply, 502)

# A phone resends the same upload after the connection was cut: both reach the server, and it counts once
new_day()
for n in range(5):
    send_text(upload_id=f"upload-{n}")
    send_text(upload_id=f"upload-{n}")
check("5 uploads each resent once leave 15 reads", good_reads_left(), 15)

# The resend can reach the server while the first send is still reading. Whichever one fails, the upload counts
# once if the other one read it, and not at all if both failed.
student = {"id": "student"}


def overlapping(first_fails: bool, resend_fails: bool) -> int:
    new_day()
    first = backend.daily_read(student, "overlap")
    first.__enter__()
    resend = backend.daily_read(student, "overlap")
    resend.__enter__()
    for read, fails in ((resend, resend_fails), (first, first_fails)):
        if fails:
            try:
                read.__exit__(RuntimeError, RuntimeError("Gemini failed"), None)
            except RuntimeError:
                pass
        else:
            read.__exit__(None, None, None)
    return backend.day_of_reads("student").used()


check("first send fails, its overlapping resend reads it: reads used", overlapping(True, False), 1)
check("first send reads it, its overlapping resend fails: reads used", overlapping(False, True), 1)
check("both fail: reads used", overlapping(True, True), 0)

# The limit still stops someone burning the Gemini quota
new_day()
check("a fresh day has 20 reads", good_reads_left(), 20)
calls = gemini.calls
check("the 21st read is refused", send_text().status_code, 429)
check("and never reaches Gemini", gemini.calls, calls)

# Resending one upload id over and over isn't a way around the limit: only its first resend is free
new_day()
codes = [send_text(upload_id="same").status_code for _ in range(25)]
check("one upload id sent 25 times: reads before the limit", codes.count(200), 21)
check("one upload id sent 25 times: the rest refused", codes[21:], [429] * 4)

# Gemini failing over and over still stops: every call that reaches Gemini, failed or not, counts toward a
# second, higher cap, so a student can try again on a bad day but can't keep Gemini busy without end
new_day()
gemini.error = Exception("503 UNAVAILABLE")
cap = backend.MAX_DAILY_GEMINI_CALLS
codes = [send_text().status_code for _ in range(cap + 5)]
check(f"Gemini failing {cap + 5} times in a row: calls that reach it stay within {cap}", gemini.calls <= cap, True)
check("and then the student is told they've hit the limit", codes[-1], 429)

# PDFs are read one at a time. Someone who'd wait too long is told so, and it costs them nothing
new_day()
backend.PDF_WAIT_SECONDS = 0.1
calls = gemini.calls
with backend.pdf_reading:
    check("a PDF while others have been waiting too long is turned away", send_pdf(blank_pdf(1)).status_code, 503)
    check("pasted text doesn't wait for PDFs", send_text().status_code, 200)
check("the PDF turned away never reaches Gemini", gemini.calls, calls + 1)
check("and doesn't use up a read", backend.day_of_reads("student").used(), 1)
send_pdf(b"not a pdf")
check("a PDF that can't be read lets the next one in", backend.pdf_reading.locked(), False)

if failures:
    sys.exit(f"\n{len(failures)} CHECK(S) FAILED")
print("\nALL CHECKS PASSED")
