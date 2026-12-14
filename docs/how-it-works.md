# How Cohort works

How each feature works, and what has to be set up by hand on Supabase, Vercel or Render for it. To run the app on your computer, see [setup.md](setup.md).

- [The live site](#the-live-site)
- [Keeping the backend awake](#keeping-the-backend-awake)
- [Upload size and login](#upload-size-and-login)
- [Data shape](#data-shape)
- [Parser eval](#parser-eval)
- [Course library](#course-library)
- [Import from Google Calendar](#import-from-google-calendar)
- [Study buddy](#study-buddy)
- [Terms and Privacy](#terms-and-privacy)
- [Launch metrics](#launch-metrics)
- [Notifications](#notifications)
- [After an upload, and installing on phones](#after-an-upload-and-installing-on-phones)
- [How cooked are you?](#how-cooked-are-you)
- [Term wrapped](#term-wrapped)
- [U of A dates, and moving a deadline](#u-of-a-dates-and-moving-a-deadline)
- [Classmate date changes](#classmate-date-changes)

## The live site
Cohort is at https://mycohort.ca. The old address, https://cohort-uais.vercel.app, redirects there and keeps the path and `?utm_source=`, so old links and QR codes still work ([frontend/vercel.json](../frontend/vercel.json)). Don't remove the old address in Vercel, or they stop. The redirect is temporary (307) for now so it's easy to undo. Once the new address has run fine for a while, set `permanent` to `true`.

The address is also set by hand in three places: Supabase (Authentication → URL Configuration: Site URL and Redirect URLs), Render (`FRONTEND_URL`, no trailing slash) and the Google OAuth client (JavaScript origins).

Continue with Google, the email confirmation link and the password reset link send people back to the page they were on, not the home page, so a study buddy link opened while logged out still opens after they sign in (#67, `returnUrl()` in [frontend/src/lib/supabase.ts](../frontend/src/lib/supabase.ts)). Supabase accepts any page on the Site URL's own address, so the live site needs no change. Any other address in Redirect URLs must end in `/**` (for example `http://localhost:5173/**`), or Supabase sends people from it to the Site URL's home page instead.

### Security headers
[frontend/vercel.json](../frontend/vercel.json) sends security headers with every page. Nothing to set up: they ship with the deploy. The main one is the Content-Security-Policy, which lists the only places the app may load code from or send data to: our own site, Google Fonts (also downloaded directly, to draw the term wrapped picture), Supabase (`*.supabase.co`, including Realtime and chat pictures), the backend on Render (`*.onrender.com`) and GIPHY (`api.giphy.com` for GIF searches, `*.giphy.com` for the GIFs themselves). The others stop other sites from showing Cohort inside a frame (so nobody can trick a click on a hidden "Delete account"), stop browsers guessing file types, and keep full page addresses out of the `Referer` sent to other sites.

- **Adding an outside service** (analytics, a Supabase custom domain, moving the backend off Render): add its address to `connect-src` (or `script-src`, `img-src`...) in vercel.json in the same PR, or the browser blocks it in production. Local `npm run dev` doesn't use vercel.json, so it won't show up there; check the browser console on the Vercel preview.
- **The theme script in index.html** is allowed by its exact text's hash. After editing it, `npm run build` fails and prints the new hash to put in `script-src`.
- **Vercel's preview toolbar** (comments on preview deployments) is blocked by the policy. The app itself works on previews.
- **The camera** is allowed only on our own pages (`camera=(self)` in `Permissions-Policy`), for scanning a friend's QR code. Microphone, location and the rest stay off.

## Keeping the backend awake
The parser backend is on Render's free plan, which puts it to sleep after 15 minutes without a request, so the next upload waited up to a minute for it to start. A `pg_cron` job on Supabase now sends it `GET /` every 10 minutes ([20261207090000_backend_heartbeat.sql](../supabase/migrations/20261207090000_backend_heartbeat.sql)). That request never calls Gemini.

Setup (project lead, once): run the migration, then give the database the backend's address in the Supabase SQL editor:
```sql
select vault.create_secret('https://<service>.onrender.com', 'cohort_backend_url');
```
Until that secret exists the job does nothing. To check it's working, `select * from net._http_response order by created desc limit 5;` should show status 200 replies, and Render's logs show a `GET /` every 10 minutes.

Render gives 750 free instance hours a month per workspace, and one service awake all month uses at most 744. If the workspace gets a second free service, turn the heartbeat off with `select cron.unschedule('cohort-backend-heartbeat');`.

## Upload size and login
FastAPI reads a request's whole body before it checks the login, so anyone could send 60 MB without logging in and the backend held it in memory (about 200 MB) just to say "Please log in first". A few at once would restart the free Render server, which also wipes the day's upload counts. `LoginBeforeBody` in [backend/main.py](../backend/main.py) now checks the login and the size of `/parse`, `/parse-pdf` and `/import-calendar` before reading any of the body. A new route that takes a file or long text needs a line in `UPLOAD_LIMITS` next to it.

Setup: none beyond redeploying the backend on Render.

## Data shape
Every deadline looks like this, in both the frontend ([frontend/src/types.ts](../frontend/src/types.ts)) and the backend ([backend/models.py](../backend/models.py)). If you change it, change both files in the same pull request.

| Field | Type | Example |
|---|---|---|
| `course` | string | `"CMPUT 174"` |
| `title` | string | `"Assignment 2"` |
| `date` | string, `YYYY-MM-DD` | `"2026-10-15"` |
| `time` | string `HH:MM` (24-hour, Edmonton time) or null (optional): when it's due, or when an exam starts. null when the syllabus doesn't say | `"23:59"` |
| `category` | `assignment`, `lab`, `quiz`, `midterm`, `final`, or `other` | `"assignment"` |
| `source_text` | string, the exact sentence from the syllabus | `"Assignment 2 is due October 15."` |
| `weight` | number from 0 to 100, or null (optional), percent of final grade. The parser turns anything else into null, and the database refuses it | `15` |

```json
{
  "course": "CMPUT 174",
  "title": "Assignment 2",
  "date": "2026-10-15",
  "time": "23:59",
  "category": "assignment",
  "source_text": "Assignment 2 is due October 15 at 11:59 PM and is worth 15% of your final grade.",
  "weight": 15
}
```

Saved deadlines can also be dates people add themselves on the calendar. Those have `source_text: null`, and personal ones (a dentist appointment, a shift) also have `course: null`, `category: "personal"` and `weight: null`. The parser never returns these, so `backend/models.py` doesn't have them. Anything keyed on course (study buddy, the course library) leaves personal items out. See [supabase/migrations/20261122000000_own_dates.sql](../supabase/migrations/20261122000000_own_dates.sql).

`time` is a time of day next to `date`, not a timestamp: everything that works on days (the sidebar, the unique key, which day a reminder is about) only looks at `date`. The time only decides when on the day before a reminder goes out, and when an exam's poll opens. A missing time is shown as no time, never as "11:59 PM". See [supabase/migrations/20261124120000_due_times.sql](../supabase/migrations/20261124120000_due_times.sql).

Each person's course colors are saved in `course_colors`, so adding or removing a course never changes the others' colors, and the color dot next to a course in the calendar's **Courses** dropdown picks a new one (ticking the course's box shows or hides it). A saved color is a position in the 12-color palette in [frontend/src/lib/courseColors.ts](../frontend/src/lib/courseColors.ts), not a hex value. Run [supabase/migrations/20261126120000_course_colors.sql](../supabase/migrations/20261126120000_course_colors.sql) in the SQL Editor to turn this on. Until then the calendar uses the old alphabetical colors, and picking a color shows an error.

`POST /parse` and `POST /parse-pdf` return a `SyllabusParse`:

```
{
  "deadlines": [ ...Deadline objects like the one above... ],
  "undated": [
    {
      "course": "CMPUT 174",
      "title": "Final exam",
      "category": "final",
      "source_text": "Final exam (40%): date and time set by the Office of the Registrar.",
      "weight": 40
    }
  ],
  "instructor": "Dr. Smith",
  "text": "CMPUT 174: Introduction to ..."
}
```

`undated` lists graded items the syllabus gives no date for (a final scheduled later, participation, anything TBA). The review popup warns about each one so the student can add a date. Ones they skip aren't saved, and dates they add aren't shared to the course library. `instructor` is `null` when the syllabus doesn't name one. `text` is the syllabus text that was read (the first 100,000 characters), so the review popup can warn when a course name the student typed doesn't appear in it.

Gemini gets `GeminiParse`'s schema: `ParseResponse` (`deadlines`, `undated`, `instructor`) plus `recurring`, so it's never asked to copy the text back. `POST /import-canvas` returns a `ParseResponse` with `undated` always empty.

A read can't run forever. The backend stops waiting for Gemini after 90 seconds (`GEMINI_TIMEOUT_SECONDS` in [backend/main.py](../backend/main.py)) and answers 504 with "took too long, try again, or paste just the schedule", which frees its worker thread. The browser gives up after 120 seconds (`READ_TIMEOUT_MS` in [frontend/src/lib/parseJob.ts](../frontend/src/lib/parseJob.ts)), later than the backend so the backend's message normally arrives first. While it reads, Cancel on the Upload page stops the request so the student can start another. The backend keeps going until Gemini answers or times out, and the read still counts toward the day's 20. Nothing to set up: the backend change ships with the usual Render redeploy.

Two things are worked out in Python after Gemini answers, because Gemini gets arithmetic wrong on long syllabi:
- **The year.** A date outside the term the syllabus names ("Fall 2026") is moved into it when only one year fits (`fit_to_term()` in [backend/main.py](../backend/main.py)).
- **Weekly deadlines (#103).** For "due every Thursday, starting Sept. 17, except Nov. 12", Gemini returns one `recurring` rule (weekday, start, end, skipped dates, extra dates, the group's weight), and `expand_recurring()` makes one deadline per date with the weight split evenly. `recurring` never reaches the frontend. When the syllabus doesn't say when the series stops, it stops on the term's last day of classes from `LAST_DAY_OF_CLASSES` in `main.py`. **Add each new term's last day of classes there before it starts**, copied from the U of A Calendar's Academic Schedule and checked by a person (and its week with no classes in `NO_CLASSES`). If a syllabus names a term that isn't listed, its open-ended weekly items are asked about in the review popup, and the backend logs "Fall 2027 isn't in LAST_DAY_OF_CLASSES" on Render. They used to stop at the syllabus's last dated item, which can be weeks before classes end while the weights still add up to 100%. A syllabus that names no term still stops at its last dated item that isn't the final.

Course names are stored normalized: trimmed, upper case, single spaces, and a space where the subject's letters first meet the number (`"cmput174"` → `"CMPUT 174"`, while `"INT D 137B"` stays as it is). The rule is `normalizeCourse()` in [frontend/src/lib/courses.ts](../frontend/src/lib/courses.ts) and `public.normalize_course()` in [supabase/migrations/20261127120000_course_code_spacing.sql](../supabase/migrations/20261127120000_course_code_spacing.sql), which every table's CHECK uses. To set it up, deploy the frontend first, then run that migration (an older page saving `"cmput174"` would be refused). [supabase/scripts/test_course_code_spacing.sql](../supabase/scripts/test_course_code_spacing.sql) checks it.

### The daily upload limit
Each account gets 20 syllabus reads a day (Edmonton time), so nobody can spend the Gemini quota on their own. A read only uses one up when it reaches Gemini and comes back with deadlines. Anything refused before Gemini (not a PDF, a scanned PDF with no text, too long) and any Gemini failure gives it back. The frontend sends each upload with an `X-Upload-Id` header, the same on the automatic resend after a phone drops the connection, so that resend counts once; only one resend per upload is free. Because failures are free, every call that reaches Gemini (failed, resent or not) also counts toward a second cap of 40 a day. Both numbers are `MAX_DAILY_PARSES` and `MAX_DAILY_GEMINI_CALLS` in [backend/main.py](../backend/main.py). The counts live in the backend's memory, so a restart or redeploy resets them. [backend/eval/check_parse_limit.py](../backend/eval/check_parse_limit.py) checks all of this with Gemini faked, and CI runs it. Nothing to set up: it ships with the backend's Render deploy.

## Parser eval
Changing the parser prompt or how PDFs are read? Run the parser eval before and after, and put both scores in your pull request. It runs the parser on a small set of syllabus excerpts in [backend/eval/](../backend/eval/) and scores what comes out (issue #109).

From `backend/` with the venv active (it only needs `GEMINI_API_KEY`):
```bash
python eval/run_eval.py                 # every case
python eval/run_eval.py cmput274_fall2026  # only the cases you name
python eval/run_eval.py --show NAME     # also print what the parser returned
python eval/run_eval.py --delay 5       # wait between cases if your free key hits its rate limit
python eval/run_eval.py --runs 3        # run everything 3 times and report the average
python eval/run_eval.py --model NAME    # try another Gemini model without editing main.py
```
Each case prints what it missed, what it added that isn't in the syllabus, any wrong dates, times, weights, categories or courses, and titles used for more than one item. The overall score counts extra items against it, so a parser that invents deadlines can't get 100%. Gemini doesn't answer the same way every time (the same code has scored anywhere from 75% to 87%), so compare `--runs 3` averages before and after your change, not single runs.

The summary also splits the score up: dates right (a missed item counts as a wrong date), items found, extra items, and how often the time, weight, category and course were right. Courses are compared the way the app saves them, so "Stat 151" counts as "STAT 151", but a section like "ENGL 103 A23" still counts as wrong. Dates matter most, because a wrong one is how a student misses something. With `--runs`, it lists each problem with how many runs had it: one in every run is a parser bug to fix, one that comes and goes is Gemini being inconsistent.

The excerpts are short, but real outlines run to tens of thousands of characters and go through the PDF reader. To test those too, put `<name>.pdf` and `<name>.expected.json` in `backend/eval/private/`. Git ignores that folder, so the PDFs stay on your computer. They're scored separately, so the public score means the same thing for everyone. Put the public score in your pull request, and the private one too if you have PDFs.

To add a case, put a `<name>.txt` with the syllabus text next to a `<name>.expected.json` listing the right `deadlines` (title, date, weight, category) and `undated` items (title, weight, category). Optionally add a top-level `course`, and a `time` on deadlines (`null` when the syllabus gives none, so a guessed time fails). When more than one answer is fair, write a list, like `"category": ["lab", "other"]`. `--show` gives you a starting point, but check every value against the syllabus yourself. Every case is parsed as if it were uploaded on 1 September 2026 (`EVAL_TODAY` in `run_eval.py`), so the score doesn't change with the day you run it. For a syllabus that names no term, that means years are 2026; a case from a term long after that can set its own top-level `"today": "YYYY-MM-DD"`. The repo is public: outside `private/`, copy only the grading and schedule text, never a PDF, and remove names, emails and anything personal.

## Course library
The library has one entry per course and prof, because everyone in the same prof's class gets the same syllabus. The first person to share a course and prof owns the entry. Anyone who uploads the same course and prof after them is counted as a classmate using it ("used by N") instead of adding a copy. Prof names are matched ignoring case, spacing, dots and "Dr."/"Prof.", using `public.normalize_instructor()`. Syllabi that name no prof can't be matched, so they stay one entry per uploader. Sharing goes through the `share_syllabus` function in [supabase/migrations/20261130120000_library_one_per_prof.sql](../supabase/migrations/20261130120000_library_one_per_prof.sql).

The library only lists syllabi with a deadline today or later. "Use" brings in every deadline of the entry, past ones too, the same as uploading the syllabus yourself, and each entry says how many are left ("12 deadlines · 8 left"). Syllabi with no dates and Canvas imports aren't shared at all. Sharing is the "Share with classmates" tick under Options at the bottom of the Upload page: on by default, and it only applies to your own syllabus uploads, not Canvas imports or library entries. When someone saves a syllabus with no upcoming dates with it ticked, a note on the calendar says why it isn't in the library (`whyNotInLibrary()` in [frontend/src/lib/library.ts](../frontend/src/lib/library.ts)).

To set it up, run that migration **before** deploying the frontend. It also merges entries already in the library that have the same course and prof. Until it runs, the new frontend can't share uploads to the library (the user's own deadlines still save). [supabase/scripts/test_library_one_per_prof.sql](../supabase/scripts/test_library_one_per_prof.sql) checks it.

Entries also keep the graded items the syllabus gave no date for, like "Final exam (40%)" when the final isn't scheduled yet (bug 44). They're in their own `undated` list, apart from `deadlines`, so nothing that works on library dates sees them (hiding last term's entries, classmate date changes). "Use" shows them in the review popup with "Add a date", the same as an upload. A date someone types in for one is their guess, so it's never shared: the item goes to the library still undated. Entries shared before this have none until someone shares the course again.

**Setup for undated items:** run [20261209110000_library_undated.sql](../supabase/migrations/20261209110000_library_undated.sql) **before** the frontend that goes with it is deployed. That frontend reads the new column, and its library search fails until the column exists. The older frontend keeps working after the migration runs. [supabase/scripts/test_library_undated.sql](../supabase/scripts/test_library_undated.sql) checks it.

## Import from Google Calendar
A small box on the Upload page, for students who already keep their dates in another calendar. They upload Google Calendar's export (Settings → Import & export → Export gives a .zip with one .ics per calendar), or an .ics from Apple Calendar or Outlook. `POST /import-calendar` in [backend/main.py](../backend/main.py) reads it and sends back one-time events from today through about six months, soonest first (at most 2,000, so a huge file can't make a huge reply). The page leaves out what's already on the student's calendar, then shows the soonest 300 to pick from; importing the same file again brings in the next 300. Repeating events (classes, shifts), cancelled ones, and Google's holiday and birthday calendars are left out. The file is never stored, and nothing goes to Gemini.

The student ticks which to keep, and they're saved as personal items ([frontend/src/lib/calendarImport.ts](../frontend/src/lib/calendarImport.ts)): an event has no course we could trust, and personal items stay out of everything keyed on course. The database's duplicate check can't catch personal items (their course is null), so events already on the calendar with the same title and day are skipped before the picker opens.

Setup: none beyond redeploying the backend on Render.

## Study buddy
You can have up to 5 buddies per course at once, and find up to 3 new ones per course per day (Edmonton time). Unmatching frees a place but doesn't give back one of the day's 3, so nobody can work through a whole class in one evening. Being paired with someone while you wait in the queue doesn't count toward your 3. Both limits are in `find_study_buddy_in_course` (called `find_study_buddy` until study groups, when `find_study_buddy` became a wrapper that takes the study group lock first). They were added in [supabase/migrations/20261129120000_multiple_study_buddies.sql](../supabase/migrations/20261129120000_multiple_study_buddies.sql), and the newest copy of the function is in [supabase/migrations/20261203120000_rematch_after_unmatch.sql](../supabase/migrations/20261203120000_rematch_after_unmatch.sql), renamed in [20261206130000_study_conversation_moderation.sql](../supabase/migrations/20261206130000_study_conversation_moderation.sql). Change them in a new migration that replaces the function, and in `MAX_BUDDIES_PER_COURSE` and `MAX_NEW_PER_DAY` in [frontend/src/lib/studyBuddy.ts](../frontend/src/lib/studyBuddy.ts) together.

To set it up, run that migration, then deploy the frontend. Until the migration runs, "Find another" just reopens the buddy you already have. [supabase/scripts/test_multiple_study_buddies.sql](../supabase/scripts/test_multiple_study_buddies.sql) checks it.

### Unmatching
Unmatching ends the pair chat for both people. For a day after that, counted from when the chat ended, the two aren't paired again in that course; after the day they can be, in a new chat (the old one stays closed). Before, they were never paired in that course again, which used up a small class's queue quickly. It's a day and not an hour so that pressing "Find another" the same evening doesn't hand back the person you just left. Block is the "never again": it covers every course and has no time limit. The rule is `rematch_after` in `find_study_buddy`, in [supabase/migrations/20261203120000_rematch_after_unmatch.sql](../supabase/migrations/20261203120000_rematch_after_unmatch.sql). The unmatch popup, the unblock popup and the Terms page all say "a day", so change them together.

To set it up, run that migration (after the chat list one). It can run before or after the frontend deploys: until it runs, the app says "for a day" but unmatched people still aren't paired again in that course. [supabase/scripts/test_rematch_after_unmatch.sql](../supabase/scripts/test_rematch_after_unmatch.sql) checks it.

### The chat list
The study buddy page lists your chats under each course, like a messaging app's inbox: each row shows the buddy's name, the last message (with "You:" if you sent it), its time and a dot if it's unread. Study groups sit in their course next to the one-on-one chats, and a group invitation shows at the top of its course until it's answered (it opens on the right with Accept and Decline). In each course the newest chat comes first, then a "Find a buddy" row, or "Looking for a classmate" while you're in the queue, and "Start a study group" once you have 2 buddies there. Starting a group opens on the right with that course already chosen. This follows Omer's mockup for [#137](https://github.com/UndergraduateArtificialIntelligenceClub/Cohort/issues/137). "Unread" is the same rule as the nav badge. The preview is only shown in the app; notifications still never show message text. The list comes from `my_study_chats` in [supabase/migrations/20261201140000_study_buddy_inbox.sql](../supabase/migrations/20261201140000_study_buddy_inbox.sql).

To set it up, run that migration (after the unblocking one) **before** deploying the frontend. Until it runs, the study buddy page can't load your chats. [supabase/scripts/test_study_buddy_inbox.sql](../supabase/scripts/test_study_buddy_inbox.sql) checks it.

### Unblocking
Manage account has a "Blocked people" section that lists everyone you've blocked, with an Unblock button. Unblocking lets you be paired with that person again in any course you share. It's always a new chat; the old one stays closed. (A chat that ended less than a day ago still keeps its course closed until the day is up, the same as an unmatch.) If they also blocked you, you still won't be paired. A report you made stays with the team. Nobody is told about a block or an unblock. The functions are `my_study_blocks` and `unblock_study_buddy` in [supabase/migrations/20261201130000_unblock_study_buddy.sql](../supabase/migrations/20261201130000_unblock_study_buddy.sql).

To set it up, run that migration (after the bios one) **before** deploying the frontend. Until it runs, the Blocked people section shows an error. [supabase/scripts/test_unblock_study_buddy.sql](../supabase/scripts/test_unblock_study_buddy.sql) checks it.

### Bios and the profile popup
Clicking a buddy's avatar or the chat's header opens their profile: their initial, first name, the course and their bio. People write a bio (up to 200 words) under "About you" on the Manage account page, which the account menu opens. Only people you have an active match with can read your bio, through `study_buddy_bio`. Unmatching, blocking or reporting hides it again. Reports save a copy of the reported person's bio. All of this is in [supabase/migrations/20261201120000_profiles_bio.sql](../supabase/migrations/20261201120000_profiles_bio.sql). The 200 is there and in `MAX_BIO_WORDS` in [frontend/src/lib/profile.ts](../frontend/src/lib/profile.ts); change them together.

To set it up, run that migration **before** deploying the frontend. Until it runs, the Manage account page can't load or save a bio, and the profile popup shows an error instead of the bio. [supabase/scripts/test_profiles_bio.sql](../supabase/scripts/test_profiles_bio.sql) checks it.

The Privacy Policy and Terms now mention bios.

### Classes you share
The profile popup also lists the classes you and your buddy both have this term ("3 classes together"), each with your own color for it. A class counts when you both have a deadline in it in the current term (Edmonton's today, same terms as `term_of`), so a course one of you took last year doesn't show. It's only course codes: never their deadlines, dates or the courses only they have, and only while the chat is active, like the bio. The rule is `mutual_courses` in [supabase/migrations/20261205130000_mutual_courses.sql](../supabase/migrations/20261205130000_mutual_courses.sql).

To set it up, run that migration (after the notifications one that adds `term_of`). It can run before or after the frontend deploys: until it runs, the popup just leaves the section out. [supabase/scripts/test_mutual_courses.sql](../supabase/scripts/test_mutual_courses.sql) checks it.

### Study groups

Each pair chat and study group has a conversation ID. Messages stay in `study_messages` with their original IDs. The group-capable inbox uses `my_study_conversations()`, and group push links use `/study-buddy?conversation=<id>`. During rollout, pair push links include both IDs so older clients can open them. Those clients can keep using pair match IDs for their inbox, message reads and writes, and mark-read calls. Keep resolving older `/study-buddy?chat=<match_id>` links through an authorized pair lookup. [Issue #137](https://github.com/UndergraduateArtificialIntelligenceClub/Cohort/issues/137)

- **Invites and seats.** An owner creates a group by inviting two to five active buddies in one course. The owner, active members and unexpired invitations count toward the six seats: everyone can have 5 buddies in a course, so 6 lets the owner invite all of them. The number is `study_group_seats()` in `20261206110000_study_group_lifecycle.sql` and `MAX_GROUP_MEMBERS` in [frontend/src/lib/studyBuddy.ts](../frontend/src/lib/studyBuddy.ts); change both together. Invitations expire after seven days. A decline, revocation or expiry frees a seat. The owner can rename the group and invite eligible buddies into any free seats. The first acceptance opens the group. Posting requires at least two active members.
- **History and unread state.** An invitation grants access to invitation details. Active members can see group messages sent after their latest join. That same boundary controls direct reads, Realtime, inbox previews, unread state and report context. A member who leaves loses access to the conversation. A lone remaining member keeps their visible history. Names shown to students are first names. An active pair match is still required to read a buddy's bio.
- **Leaving, blocking and reports.** Unmatching cancels pending invitations between the two people for that course. Accepted group memberships continue. Blocking ends pair matches and removes the blocker from every shared group, cancels conflicting invitations and prevents future pairing. When the owner leaves or deletes their account, the earliest-joined active member takes over and the departing owner's pending invitations are cancelled. When the last member leaves, the group and its history are deleted. The owner can remove a member from Group details (after a confirm), which is the same as that member leaving: they lose the chat straight away, earlier messages included, and see "This chat is no longer available." if they had it open. The owner can invite them back later. It's `remove_study_group_member()` in `20270106100000_remove_group_member.sql`, and the owner can't remove themselves (that's Leave group). Members can report a visible message with a reason and optionally block its sender. A report saves the selected message, up to two messages the reporter could see on either side, the reported student's bio and both accounts' email addresses. Only the team can access the submitted evidence. It stays in the moderation queue after the source chat is deleted.
- **Push notifications.** The Study buddy switch covers group messages and invitations. Each recipient gets one alert per unread period in a group ("New message in your CMPUT 174 study group."), and one push per invitation ("Ada invited you to a CMPUT 174 study group."), never a second one before it expires. Pushes never include message text or group names, since owners type those and they show on a lock screen. The badge counts unread chats plus invitations waiting for an answer (`open_study_group_invites_for()`, which the invite list and the push use too).

- **Join notices.** When an invitation is accepted, the thread shows a muted line at the join point. Members see the buddy's first name, and the buddy sees “You joined the group.” The timeline starts at the viewer's current membership, including when they rejoin. A join notice leaves the last-message preview, unread badge and push state as they were.

#### Setting up study groups

1. Apply these migrations in order in the Supabase SQL Editor after the earlier migrations have run. Start on staging and check both a fresh database and one with existing pair history.
   1. [20261206100000_study_conversations.sql](../supabase/migrations/20261206100000_study_conversations.sql)
   2. [20261206110000_study_group_lifecycle.sql](../supabase/migrations/20261206110000_study_group_lifecycle.sql)
   3. [20261206120000_study_conversation_access.sql](../supabase/migrations/20261206120000_study_conversation_access.sql)
   4. [20261206130000_study_conversation_moderation.sql](../supabase/migrations/20261206130000_study_conversation_moderation.sql)
   5. Redeploy `send-notifications` using `supabase functions deploy send-notifications --no-verify-jwt`, then apply [20261206140000_study_conversation_notifications_metrics.sql](../supabase/migrations/20261206140000_study_conversation_notifications_metrics.sql). The Edge Function handles both payloads so existing pair pushes work during rollout. For a new Supabase project, follow the [initial notification setup](#setting-it-up-on-a-supabase-project-project-lead-once) for credentials and scheduling.
   6. Apply [20261206150000_study_group_join_markers.sql](../supabase/migrations/20261206150000_study_group_join_markers.sql) before deploying the frontend with join notices. For a project already running study groups, this is the only new migration.
2. Reapply the study group migrations on staging. Run the [conversation migration](../supabase/scripts/test_study_conversation_migration.sql), [invitation](../supabase/scripts/test_study_group_invites.sql), [message access](../supabase/scripts/test_study_conversation_access.sql), [moderation](../supabase/scripts/test_study_group_moderation.sql) and [notification](../supabase/scripts/test_study_group_notifications.sql) scripts, along with the existing pair inbox, matching, unblock and notification checks. Run each with `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/scripts/<filename>` against the staging database.
3. With separate authenticated accounts, check a waiting invitation and direct reads as an outsider. Send a message before a third member joins and another afterward, then check the late joiner's chat, inbox preview, unread count and Realtime feed. Verify two invite requests racing for the last seat, owner succession through account deletion, loss of access on leave, a report with optional blocking, and a private push whose badge matches the inbox. Compare existing pair history and read state before and after the migration. Confirm an older client can open a pair push link, read and send messages, and mark the chat read.
4. Deploy the group-capable frontend after staging passes and the database and Edge Function are in place. Open a group push and an invitation push with the app closed and again with it already open. Check a legacy pair link too.
5. Keep a group thread open while a buddy accepts on another account. The existing member sees the join line after the pre-join message. The buddy sees their own join line at the start of their visible thread. Send a new message and refresh both tabs to confirm the placement. Try two acceptances without a message between them to verify their order and each viewer's history boundary.

### Chat: replies
In a chat, pair or group, hovering a message (or tabbing to it) shows a reply button, like Discord. On phones, pressing and holding a message opens Reply and Copy text (and Report in a group), and swiping it right replies, like WhatsApp. The message being answered shows above the composer, then as a quote inside the sent message; tapping the quote jumps to the original.

The messages and composer are [frontend/src/components/ChatThread.tsx](../frontend/src/components/ChatThread.tsx) (laying out messages and join notices, replies and the phone menu), `ChatMessage.tsx` (one message) and `ChatComposer.tsx` (the box at the bottom). `StudyChatThread.tsx` around them still loads the messages, checks access, keeps the scroll and read state and owns the header and moderation. The data calls are in [frontend/src/lib/chatMessages.ts](../frontend/src/lib/chatMessages.ts). A chat is named by its conversation id, and the database lets `study_messages`' own read policy decide what someone can see, so a reply can only quote a message the sender can see in the same chat: in a group, nothing from before they joined. The chat features after this one follow the same rule.

To set it up, run [supabase/migrations/20261208140000_chat_replies.sql](../supabase/migrations/20261208140000_chat_replies.sql) after the study group migrations and **before** deploying the frontend. Until it runs, chats can't load (the app asks for `reply_to`). [supabase/scripts/test_chat_replies.sql](../supabase/scripts/test_chat_replies.sql) checks it, in pair chats and in a group.

### Chat: forwarding (taken out)
Forwarding was added in [supabase/migrations/20261208141000_chat_forwarding.sql](../supabase/migrations/20261208141000_chat_forwarding.sql) and taken out again with editing and deleting (below). Messages forwarded before keep their "Forwarded" label (`study_messages.forwarded`), and the database refuses new ones.

### Chat: editing and deleting
Your own messages have Edit on the message toolbar and Delete message under its ⋯ (see the toolbar below), and both in the press-and-hold menu on phones. Both work while the chat can take messages, the same rule as reacting (`study_message_chat_open`): not after a pair chat ends, and not in a group you've left.

- **Edit** puts the text in the composer, like WhatsApp: Save or Enter saves, Escape cancels, and whatever you'd typed comes back after. A file's caption can be edited or taken off; a text message can't be emptied (delete it instead), and a GIF has no text to edit. Edited messages say "Edited" next to the time.
- **Delete** asks first, then clears the message's text, GIF or file for everyone and shows "Message deleted" where it was, in the chat, the chat list and any reply's quote. The row stays (`deleted_at`), so the chat's order and replies still line up. A deleted file has no message pointing to it anymore, so only its uploader can open it and the hourly clean-up deletes it from storage.

Both are plain updates on `study_messages`, not RPCs: the update policy asks `study_message_chat_open()` (which asks the read policy), people can only send `body` and `deleted_at`, and the `study_messages_before_update` trigger decides what each can do. Everyone in the chat gets a live ping and loads the change (see [Live updates](#live-updates-chats-the-badge-reactions)), and after a dropped connection the app loads the changes it missed. A report keeps the copy of the chat it took when it was sent, so deleting afterwards doesn't hide anything from the team; a message deleted before a report shows up empty in it. The Privacy Policy now says you can edit and delete, and no longer mentions forwarding, so the legal version is now 2026-12-06a.

To set it up, run [supabase/migrations/20261212100000_chat_edit_delete.sql](../supabase/migrations/20261212100000_chat_edit_delete.sql) **before** deploying the frontend. Until it runs, chats can't load (the app asks for `edited_at` and `deleted_at`). [supabase/scripts/test_chat_edit_delete.sql](../supabase/scripts/test_chat_edit_delete.sql) checks it, in pair chats and in a group.

### Chat: the message toolbar and Mark unread
Hovering a message on a computer shows a toolbar, like Discord: the three reactions you use most, a line, then the smiley for any other emoji. After that:
- **Someone else's message:** Reply, and ⋯ with Copy text, Mark unread and Report message.
- **Your own message:** Edit, and ⋯ with Reply, Copy text and Delete message. A GIF can't be edited, so Reply stays on the toolbar.

Phones have the same actions in the press-and-hold menu, under the six quick reactions.

**Report message** in a group reports that message (`report_study_group_message`). In a pair chat it opens the same report form as the chat's ⋯ menu, which sends the team a copy of the chat and blocks them.

**Mark unread** moves your read marker back to just before that message (`mark_study_message_unread` in [supabase/migrations/20261213100000_chat_mark_unread.sql](../supabase/migrations/20261213100000_chat_mark_unread.sql)), so the chat list, the unread count and the app badge show it as unread. The chat you're in stays open but isn't read again until a new message comes in or you open it again. It never sends a push: the unread period it opens is recorded as already pushed in `study_conversation_alerts`.

To set it up, run that migration **before** deploying the frontend; until it runs, Mark unread shows an error and nothing else changes. [supabase/scripts/test_chat_mark_unread.sql](../supabase/scripts/test_chat_mark_unread.sql) checks it.

### Chat: reactions
Reactions are one per person per message and can be any emoji, like Instagram. On a computer, the three you use most are one click away at the start of the message toolbar (`topReactions()` in `lib/chatMessages.ts`, counted from your own reactions and topped up from your six). On phones, six are one tap away at the top of the press-and-hold menu, and "+" opens a full picker with search and skin tones, with your six on top and Customize beside them. Customize lets you swap any of the six; they're saved to your account in `quick_reactions`, so they follow you between devices. The defaults are ❤️ 😂 🥀 😭 💀 🙏 (`DEFAULT_REACTIONS`). The picker is emoji-mart, loaded the first time it's opened, with its data bundled so nothing goes to another service. The database checks a reaction is only emoji, never text (`is_emoji`). Reactions work the same in pair chats and study groups: you see the reactions on the messages you can see, and you can react whenever you could send a message there (`study_message_chat_open`, which asks `can_read_study_message` and `can_send_study_message`). So none after a pair chat ends, none in a group you've left or that's waiting for a second member, and none on group messages from before you joined. Reactions from someone who leaves stay. The Privacy Policy mentions reactions, so the legal version is now 2026-12-05c.

To set it up, run [supabase/migrations/20261208142000_chat_reactions.sql](../supabase/migrations/20261208142000_chat_reactions.sql) **before** deploying the frontend. Until it runs, the chat shows an error instead of reactions. [supabase/scripts/test_chat_reactions.sql](../supabase/scripts/test_chat_reactions.sql) checks it.

### Chat: GIFs
The GIF button in the composer searches KLIPY ([frontend/src/lib/gifs.ts](../frontend/src/lib/gifs.ts)), in pair chats and study groups. It used to be GIPHY, whose unlimited key costs money; KLIPY describes its production key as free (check the terms when requesting it). Before anything is typed, it shows the GIFs you sent most recently (read from your own messages), then trending ones. The browser calls KLIPY's API directly with its public key, and sends no user or device id.

A message stores only an id, never an address, so it can't point at any other site: a KLIPY GIF as `k` and its number (`k5544765380983011`), and GIFs sent before the switch as their GIPHY id. KLIPY's addresses can't be worked out from the id, so every GIF in a chat is looked up before it shows (in batches, remembered for the session). Old GIPHY GIFs still show from GIPHY ([frontend/src/lib/giphy.ts](../frontend/src/lib/giphy.ts)).

Only clean GIFs are shown, because a GIF lands in someone else's chat. The picker asks KLIPY for its strictest content filter (`content_filter=high`, the same results as its G rating), drops any GIF whose title has a sexual, hateful or self-harm word, and a search with one of those words gets no results at all. KLIPY gives no rating per GIF and its lookup by id ignores the filter, so a GIF in a chat is checked by its title: one sent some other way with a blocked title, or since removed by KLIPY, shows as "GIF hidden". If KLIPY can't be reached it says "GIF didn't load" and tries again the next time the chat opens. Old GIPHY GIFs keep #238's check (rated G or Y, clean title) while `VITE_GIPHY_API_KEY` is set. The word list is the `obscenity` package's English set plus a short list in [frontend/src/lib/gifFilter.ts](../frontend/src/lib/gifFilter.ts); add to that list when a bad GIF gets through.

To set it up:
1. Run [supabase/migrations/20261208143000_chat_gifs.sql](../supabase/migrations/20261208143000_chat_gifs.sql) **before** deploying the frontend. [supabase/scripts/test_chat_gifs.sql](../supabase/scripts/test_chat_gifs.sql) checks it.
2. Make a KLIPY key at partner.klipy.com/api-keys and add it in Vercel as `VITE_KLIPY_API_KEY`, then redeploy. Without it the GIF button is hidden and everything else works. In the Partner Panel, turn ads off for the key (Update App Details) and set its content filter to the strictest, with any blocked words. A test key allows 100 calls an hour across everyone; request a production key in the Partner Panel once it works. The KLIPY credit is the "Search KLIPY" placeholder.
3. Keep `VITE_GIPHY_API_KEY` in Vercel so GIFs sent before the switch are still checked. Without it they show unchecked.

A GIF has no text, so it shows as "GIF" in the chat list (once the files migration below has run), a reply's quote and a group message report. The Privacy Policy lists KLIPY and GIPHY, so the legal version is now 2026-12-06b.

### Chat: files
The paperclip in the composer attaches any file up to 25 MB, in pair chats and study groups, and pasting a screenshot attaches it too. Pictures show in the chat and open big over the page when tapped ([frontend/src/components/ImageViewer.tsx](../frontend/src/components/ImageViewer.tsx)), not in a new tab; anything else is a row with its name, size and a download button. Files are in the private `chat-files` storage bucket. Anyone who can read a message can download its file (in a group, that's active members, for messages sent after they joined), and only that exact upload: the message keeps the stored file's id, so uploading something else under the same name later doesn't change what people were sent. Stored names are random and don't name the uploader, since a forwarded file keeps its name. Deleting an account deletes that person's files first ([frontend/src/components/DeleteAccount.tsx](../frontend/src/components/DeleteAccount.tsx)), because storage keeps files after the account is gone.

The file is uploaded as soon as it's attached, so a student who closes the tab instead of sending leaves a file no message points to. Nobody can have more than 10 of those from the last day, and once an hour pg_cron asks the `clean-chat-files` Edge Function to delete the ones that have sat unsent for a day (it has to go through the Storage API, since deleting the row in SQL leaves the file behind). The rules are in [supabase/migrations/20261208144700_chat_file_cleanup.sql](../supabase/migrations/20261208144700_chat_file_cleanup.sql).

To set it up, run [supabase/migrations/20261208144000_chat_files.sql](../supabase/migrations/20261208144000_chat_files.sql) and then [supabase/migrations/20261208144500_chat_previews.sql](../supabase/migrations/20261208144500_chat_previews.sql) and [supabase/migrations/20261208144700_chat_file_cleanup.sql](../supabase/migrations/20261208144700_chat_file_cleanup.sql) **before** deploying the frontend, and deploy the clean-up with `supabase functions deploy clean-chat-files --no-verify-jwt`. It uses the notifications' `NOTIFY_SECRET` and Vault secrets, so there's nothing new to set. The first also creates the `chat-files` bucket. [supabase/scripts/test_chat_files.sql](../supabase/scripts/test_chat_files.sql) and [supabase/scripts/test_chat_previews.sql](../supabase/scripts/test_chat_previews.sql) and [supabase/scripts/test_chat_file_cleanup.sql](../supabase/scripts/test_chat_file_cleanup.sql) check them.

The second names GIFs and files where a message's text used to be the only thing shown: the chat list says "GIF" or "📎 notes.pdf" (`study_message_preview(body, gif_id, file_name)` in `my_study_conversations`), and a report's copy of the chat keeps each message's `gif_id`, `file_name` and `file_path`, so the team can see the GIF or open the file that was reported. Its copies of `my_study_conversations`, `report_study_buddy` and `report_study_group_message` are now the newest ones; change those, not the ones in the group chat migrations. The Privacy Policy mentions files, so the legal version is now 2026-12-05e.

### Chat: code blocks
In pair chats and study groups, text between ``` fences becomes a code block with a Copy button, and `single backticks` become inline code. The language is guessed with highlight.js ([frontend/src/lib/messageText.ts](../frontend/src/lib/messageText.ts)), which loads only when a message has a code block. In the composer, Enter inside an unfinished ``` block starts a new line instead of sending. Messages can now be up to 4000 characters, so pasted code fits.

To set it up, run [supabase/migrations/20261208145000_chat_code_blocks.sql](../supabase/migrations/20261208145000_chat_code_blocks.sql) **before** deploying the frontend. Until it runs, messages over 2000 characters are refused. [supabase/scripts/test_chat_code_blocks.sql](../supabase/scripts/test_chat_code_blocks.sql) checks it.

### Profile pictures
Pressing your picture at the top of Manage account opens a picker: your first letter on grey or one of the 12 course colors, an emoji on a color, or a photo. Your study buddies see it in the inbox, the chat and the profile popup, and you see it on your account button. Only people you have an active pair match with see your picture, through `study_buddy_avatars`, and it's saved only through `save_avatar`. In a study group, members see your picture only if they also have an active match with you; everyone else sees your grey letter. Reporting a pair chat saves a copy of the reported person's photo; reporting a group message doesn't. A photo is cut to a 192px square in the browser (`photoFromFile` in [frontend/src/lib/avatar.ts](../frontend/src/lib/avatar.ts)), about 15 KB, and stored in the `profiles` row rather than Supabase Storage, so it's deleted with the account and there's no bucket to set up. All of this is in [supabase/migrations/20261208146000_profile_avatars.sql](../supabase/migrations/20261208146000_profile_avatars.sql). The color CHECK (0 to 11) must match `PALETTE`'s length, like `course_colors`. The database only takes the 40 emoji the picker offers (`is_avatar_emoji`), so a new one goes in both `AVATAR_EMOJIS` and that function.

To set it up, run that migration after the chat migrations above, since it replaces `report_study_buddy` from `20261208144500_chat_previews.sql` (keeping its GIFs and files) and adds the photo. It can run before or after the frontend deploys: until it runs, everyone shows as their grey letter and Save on the picker shows an error. [supabase/scripts/test_profile_avatars.sql](../supabase/scripts/test_profile_avatars.sql) checks it.

The Privacy Policy and Terms now mention pictures.

### Friends and invite links
The Classmates page (called Study buddy until Dec 2026) has a **Friends** section under the courses. It holds two kinds of chat, and nobody is matched there:
- **Friends from an invite link.** "Add a friend" shows your QR code and your link (`mycohort.ca/i/<code>`), with Copy and, on phones, Send my link, plus "Scan a friend's code", which opens the camera. Opening a link (or scanning a code) shows the inviter's first name and picture and a Connect button ([frontend/src/pages/Invite.tsx](../frontend/src/pages/Invite.tsx)). Someone who isn't logged in sees the login page with "A friend invited you", and the link opens once they're in, after sign-up and the Terms too. Only @ualberta.ca accounts can sign up, so invites stay on campus.
- **Chats from courses that are over.** A course with no upcoming deadlines (that you're not searching in) moves out of "Your courses", and its chats and group invitations move here, tagged with the course. They stay open, as before.

A friend chat is a pair chat with no course: `study_matches.course IS NULL`, the same marker as personal deadlines. So messages, replies, reactions, files, pictures, bios, the badge, pushes, block and report all work without a second copy, and anything keyed on a course (matching, its 5-per-course and 3-a-day limits, study groups) skips friends on its own. "Remove friend" is Unmatch (`end_study_match`). Friends don't count toward the 5 buddies per course, and course buddies don't count toward the friend limit.

The rules, all in [supabase/migrations/20261211100000_friends.sql](../supabase/migrations/20261211100000_friends.sql):
- **One link per person**, kept until "Make a new link", which turns the old link and QR code off. No expiry and no limit on how many people use it (the team's call for now). A code is 10 characters with no 0/O or 1/I (50 bits), so guessing one isn't practical.
- **Up to 50 friends at once** each: `public.max_friends()` and `MAX_FRIENDS` in [frontend/src/lib/friends.ts](../frontend/src/lib/friends.ts). Change both together.
- If you already have a chat with them (friend or course buddy), the link opens it instead of making a second one.
- After a friend chat ends, the same link can't start it again; one of you sends a new link.
- A block either way makes the link say it doesn't work, without saying why, and blocking ends friend chats like any other.
- The picture on the invite page is the one exception to "only active matches see your picture": the inviter chose to hand out the link. It's only shown to logged-in accounts, and not once the link is off or there's a block.

The inviter gets a push when someone joins ("Ben joined from your invite link"), as part of the study buddy alerts; friend message pushes say who, never a course or the message. `/admin` counts friends added apart from study buddy matches.

To set it up:
1. Run [20261211100000_friends.sql](../supabase/migrations/20261211100000_friends.sql) **before** deploying the frontend (until it runs, Add a friend shows an error). It also replaces `admin_metrics`.
2. Redeploy the `send-notifications` Edge Function, so a friend push doesn't say "in null".
3. Deploy the frontend. [frontend/vercel.json](../frontend/vercel.json) now allows the camera on our own pages (`camera=(self)` in `Permissions-Policy`); without it the scanner can't start.

[supabase/scripts/test_friends.sql](../supabase/scripts/test_friends.sql) checks it. The Privacy Policy and Terms now mention friends and the scanner.

### Add as friend from a study buddy chat
A course study buddy chat has **Add as friend** (in the chat's options on phones, beside Unmatch on a computer). Both people have to ask: the first one sees a confirm that explains what changes, and the other sees "Ada wants to add you as a friend" at the top of the chat and in the chat list, with Add friend and Not now. When the second one says yes, the same chat (messages, reads, pins) gets `course` NULL, so it becomes a friend chat for both: it moves to Friends and stays open after the course ends, it frees one of the 5 buddy slots in that course, and, like every friend, it no longer counts for that course's study groups. Groups they're already in together aren't touched. It counts toward the 50 friends, checked when the second person says yes. If they're already friends from an invite link, it opens that chat instead. The other person also gets a push, "Ada, your CMPUT 174 study buddy, wants to add you as a friend.", which opens the chat. It's one of the study buddy alerts (same switch and quiet hours), and it's sent once per person per chat: asking, cancelling and asking again doesn't push again (`study_friend_request_alerts`, in [supabase/migrations/20261214130000_friend_request_notifications.sql](../supabase/migrations/20261214130000_friend_request_notifications.sql), which now has the newest `claim_due_notifications`). The team chose moving the chat over keeping them in both places (2026-12-07), which would have needed a second friend marker besides `course IS NULL`.

The rules are in [supabase/migrations/20261214110000_befriend_study_buddy.sql](../supabase/migrations/20261214110000_befriend_study_buddy.sql) (`befriend_study_buddy`, `cancel_study_friend_request`, `my_study_friend_requests`).

**One chat per person.** Study buddy matching skips anyone you already have an active chat with, as a buddy in another course or as a friend, so it never opens a second chat with the same person; a friend link already opened the existing chat instead. Someone you unmatched or unfriended counts again once that chat has ended (the 1-day wait after an unmatch still applies in the same course). The cost: two buddies in CMPUT 174 who also share MATH 100 can't invite each other to a MATH 100 study group, since an invitation needs a buddy match in that course. It's in `find_study_buddy_in_course()`, newest copy in [supabase/migrations/20261214120000_one_chat_per_person.sql](../supabase/migrations/20261214120000_one_chat_per_person.sql). Chats that already existed twice are left alone.

### Pinned chats
The pin in a chat's header (pair chats, friends and groups) keeps that chat in a **Pinned** list at the top of the Classmates page, out of its course or Friends list, until it's unpinned. Pins are your own; nobody else, including the people in the chat, can see them. They're in `study_chat_pins`, saved only through `pin_study_conversation`, which only pins a chat you're in ([supabase/migrations/20261214100000_chat_pins.sql](../supabase/migrations/20261214100000_chat_pins.sql)).

To set up pins, Add as friend, its push and one chat per person:
1. Redeploy the `send-notifications` Edge Function (`supabase functions deploy send-notifications --no-verify-jwt`), so it knows how to word a friend request. It has to go before step 2: an older copy would word one as a chat message.
2. Run, in order: `20261214100000_chat_pins.sql`, `20261214110000_befriend_study_buddy.sql`, `20261214120000_one_chat_per_person.sql`, `20261214130000_friend_request_notifications.sql`.

The migrations can go before or after the frontend deploys: until they run, the pin and Add as friend show an error and everything else works. [test_chat_pins.sql](../supabase/scripts/test_chat_pins.sql), [test_befriend_study_buddy.sql](../supabase/scripts/test_befriend_study_buddy.sql), [test_one_chat_per_person.sql](../supabase/scripts/test_one_chat_per_person.sql) and [test_friend_request_notifications.sql](../supabase/scripts/test_friend_request_notifications.sql) in `supabase/scripts/` check them.

### Live updates (chats, the badge, reactions)
Each open tab holds **one** Realtime connection, a private channel `user:<id>` that only that person can join ([lib/live.ts](../frontend/src/lib/live.ts)). The database sends it a small ping whenever something of theirs changes: `refresh` (reload the chat list), `message`, `message_changed` and `reaction`, each with only the chat and message ids. The app then loads the change through the normal tables, so the read policies still decide what anyone sees, and a ping never carries what a message says. Message and reaction pings only go to people who can read that message (`study_message_audience()`), so someone who joined a group later doesn't even learn a message id from before they joined. The triggers and the channel policy are in [20261221100000_live_pings.sql](../supabase/migrations/20261221100000_live_pings.sql).

"Ada is typing…" is the one thing that doesn't come from the database. While a chat is open on screen, the app joins a second private channel for it, `chat:<conversation id>`, and tells the others it's typing at most every 3 seconds; after 6.5 seconds without hearing it, the others stop showing it ([lib/typing.ts](../frontend/src/lib/typing.ts)). Realtime Broadcast passes these between people directly, so typing costs no database writes; the database is only asked when the channel is joined. Only members can join it, and only people who can send in the chat can send on it ([20261227100000_chat_typing_unread_line.sql](../supabase/migrations/20261227100000_chat_typing_unread_line.sql)). It carries the sender's user id, never what they're typing.

A tab that's been hidden for a minute lets go of its connection and catches up when it's opened again. Pushes cover the time in between. Supabase limits (and on Pro, bills) Realtime by the most connections open at once, so this keeps that number close to the people actually looking at Cohort. If a tab can't connect (the limit is full, or Realtime is down), it catches up every 20 seconds while it's on screen instead, so chats get slower rather than stuck.

Before this, the app listened to Postgres Changes on whole tables (`study_messages`, `study_matches`, `study_message_reactions`, `study_conversation_refresh`). Supabase checks each change against every listener, one change at a time, so every chat message cost a database read for everyone online, and a bigger database doesn't help. **Don't add Postgres Changes listeners**: send a ping from a trigger with `live_ping()` instead, and add a case to [test_live_pings.sql](../supabase/scripts/test_live_pings.sql).

To set it up (project lead):
1. Run [20261221100000_live_pings.sql](../supabase/migrations/20261221100000_live_pings.sql) **before** deploying the frontend. Until it runs, the new frontend can't join its channel: chats still load and send, but nothing updates live until the page is refreshed. Copies of the app from before keep working, because the old table feeds stay on.
2. Deploy the frontend.
3. Once the new frontend is live, run [20261221110000_stop_table_feeds.sql](../supabase/migrations/20261221110000_stop_table_feeds.sql). It takes those tables out of Realtime, so nobody can listen to them any more. Not before: the old frontend only updates live through them. Tabs opened before the deploy stop updating live until they're refreshed.

How many can be connected at once depends on the plan: Free is 200 and can't be raised; Pro is 500 with the spend cap on, and up to 10,000 with it off, at $10 for each 1,000 over 500 at the month's busiest moment. Check Reports → Realtime for the peak. When it gets near the limit, move to Pro (and turn the spend cap off) before it's reached; past it, new tabs fall back to catching up every 20 seconds.

To check it: open the same chat as two people in two browsers. A message, an edit, a delete and a reaction show up in the other window right away; the badge changes on other pages. Hide one tab for more than a minute (Realtime → Inspector shows its connection drop), send something from the other, then come back to it: the message is there within a second.

## Cohort 2: planner, stickers, chat cards, rewards and the new look
Added together in December 2026. Each part keeps its rules in one migration and one `lib/` file.

- **Look.** Geist for all text, bigger headings with tight tracking, rounder panels, pill buttons, a floating nav and (on phones) a floating tab bar. Only colors and shapes changed: every token name is the same, so components picked it up from [index.css](../frontend/src/index.css) (the "Cohort 2" sections near the end). The phone rules there aren't in a CSS layer, because the older phone rules they refine aren't either.
- **Planner** ([lib/todos.ts](../frontend/src/lib/todos.ts), [PlannerPanel.tsx](../frontend/src/components/PlannerPanel.tsx), [20261216100000_planner.sql](../supabase/migrations/20261216100000_planner.sql)). Today and Later lists next to the calendar on a computer, the **Plan** view on phones. "Today +" on a deadline adds "Work on Lab 4" (`deadline_id`); ticking it never ticks the deadline. Suggestions come from your own calendar: school deadlines due within 3 days, exams within a week, or 15%+ within a week, never personal items. Ticked to-dos are deleted after that Edmonton day. Built on the shelved #126 branch.
- **Stickers** ([lib/stickers.ts](../frontend/src/lib/stickers.ts), [lib/stickerMaker.ts](../frontend/src/lib/stickerMaker.ts), [20261216110000_stickers.sql](../supabase/migrations/20261216110000_stickers.sql)). Made in the browser from a photo: shape (cut-out, square, circle, heart, star, burst), background erase (a flood fill from the edges, best on a plain background), a white or black die-cut edge and a caption. A pasted cut-out PNG, like the iPhone's "Copy subject", keeps its own outline. Saved as a 512px WebP (PNG on Safari) under 1 MB in the private `stickers` bucket under its own id. Send one from the sticker button, react with one, tap one to Save or Report. Nobody is shown who made a sticker (the app can't read `stickers.owner`). Reporting hides it for the reporter; the team takes one away from everyone by setting `stickers.blocked_at` in the dashboard. Limits: 60 in your tray, 20 new a day, 150 saved.
- **Chat cards** ([20261216120000_chat_cards.sql](../supabase/migrations/20261216120000_chat_cards.sql)). A message can be a sticker, a shared deadline (a copy of yours; the other person can add it to their own calendar, saved with `source_text` "Shared in a Cohort chat" so it never counts as a typed-in date) or a study session (Going / Can't, cancel by whoever planned it, on the calendar of everyone going). The database writes a plain line into each card's `body`, so chat previews, reports and older app copies still show something sensible. The **Up next** strip under a course chat's header lists your next deadlines in that course, with Share and Plan buttons. Nothing reads anyone else's calendar.
- **Session reminders** ([20261216140000_session_reminders.sql](../supabase/migrations/20261216140000_session_reminders.sql)). Everyone going gets "Your CMPUT 174 study session starts at 7:00 PM." an hour before: the course and the time, never the place or topic. One of the study buddy alerts (same switch and quiet hours), once per person per session. That migration has the newest `claim_due_notifications`.
- **Coins, quests, badges and the shop** ([lib/coins.ts](../frontend/src/lib/coins.ts), [lib/shop.ts](../frontend/src/lib/shop.ts), [pages/Rewards.tsx](../frontend/src/pages/Rewards.tsx), [20261216130000_coins_quests_badges.sql](../supabase/migrations/20261216130000_coins_quests_badges.sql)). Every coin is decided by the database (`coin_ledger`, which the app can only read). A school deadline ticked on time pays 10 (25 for a midterm or final, +5 when 3+ days early), only if it was saved before its due day and before the day it's ticked, at most 12 a day, and unticking it (or deleting it within 14 days of ticking) takes it back (in someone's first 3 days on Cohort, a deadline added the same day it's ticked pays too); a cleared Today list of 3+ pays 15 once a day; streak milestones, quests and badges pay too. Three quests a week (one school, one planning, one classmates), the same for everyone. 16 badges, earned once; pin up to 3. The Rewards tab is now called the **Locker** (`/locker`; `/rewards` still redirects there, and the page file is still `pages/Rewards.tsx`). The shop sells themes and app fonts (only you see them; an app font replaces Geist for the whole app, and only easy-to-read fonts are sold as one), including Floral, silver filigree drawn by `frontend/scripts/make-floral.py` into `public/skins/floral-*.svg` (files, so only people wearing it download them), and frames, name colors and titles (the people you share an active chat with see them, through `conversation_flair()`). Name fonts and confetti were sold at first and taken out in `20270103110000_price_by_rarity_trim_shop.sql`. Prices follow rarity (`rarity_price()`). Coins can't be bought with money. Earning, owning and buying each have their own place. The **coin pill** in the top bar opens the **Coins sheet** ([components/CoinsSheet.tsx](../frontend/src/components/CoinsSheet.tsx)): your balance, the starter quests while you have some, this week's quests with Claim, How to earn, your coin history, and "Spend in the shop". The pill gets a gold dot while a quest is ready to claim, and `?coins=quests` or `?coins=history` on any address opens it. The **Locker** tab is your inventory: what you own, by kind, to wear (filtered with All, Themes, App fonts... in `?kind=`), and your badges (**Items · Badges**, `?tab=`). The **Shop** is its own page, `/shop` (`?kind=` picks the shelf), with no tab of its own; the Locker tab stays lit while it's open. The way in from the Locker is the wide banner at its top, which fans out the three newest themes' cards (the last ones in `ITEMS`, so a new theme shows there by itself), says what's new and shows your coins. Each shelf is in a section per rarity, Common at the top up to Mythical, except the Limited shelf, which is one row since a drop is only a few items. Old Locker links still land in the right place. Manage account has a **Your profile** card: how classmates see you, and Pin badges, linking to the Locker. Manage account also starts with a link back to the tab you came from ([lib/lastTab.ts](../frontend/src/lib/lastTab.ts)). A theme is `<html data-skin>`, colors only, with a light and a dark version that keep text at 4.5:1. Each theme is its own stylesheet, `frontend/public/skins/<name>.css`, fetched only by people wearing it or trying it on (the saved one by `index.html`'s first script before the first paint, others by `applySkin()` in `lib/shop.ts`, which waits for the file before switching); its shop card is in `pages/shop-looks.css`, loaded with the Locker, with a small preview picture (`frontend/scripts/make-card-previews.py`). So adding a theme makes the app no heavier for anyone else. Stardust (black frosted glitter) is dark only and Chrome (liquid silver, art from `frontend/scripts/make-chrome.py` in `public/skins/chrome-*.webp`) light only: the app stays in that mode while one is worn, whatever the account menu says (`PINNED` in [lib/theme.ts](../frontend/src/lib/theme.ts)), and its flecks glint as the page moves ([components/StardustShine.tsx](../frontend/src/components/StardustShine.tsx); art from `frontend/scripts/make-stardust.py` in `public/skins/stardust-*.svg`). Storm (a night thunderstorm) is dark only too, and its lightning strikes every few seconds and onto big ticks ([components/StormSky.tsx](../frontend/src/components/StormSky.tsx); art from `frontend/scripts/make-storm.py` in `public/skins/storm-*.webp`).

**Setup** (project lead, in this order):
1. Run [20261215100000_tick_late_on_time.sql](../supabase/migrations/20261215100000_tick_late_on_time.sql) if it hasn't been yet.
2. Redeploy the `send-notifications` Edge Function (`supabase functions deploy send-notifications --no-verify-jwt`), so it knows the "session" push. It has to go before step 3's last file.
3. Run, in order: `20261216100000_planner.sql`, `20261216110000_stickers.sql`, `20261216120000_chat_cards.sql`, `20261216130000_coins_quests_badges.sql`, `20261216140000_session_reminders.sql`.

No new secrets or env vars, and no backend change. The frontend can deploy before the migrations: chats keep working (the sticker button, + menu and cards stay hidden until `chat_cards` has run), Rewards says it isn't switched on yet, and the planner shows an error. [test_cohort_2.sql](../supabase/scripts/test_cohort_2.sql) checks all five migrations.

**App fonts and Floral:** run [20261217100000_app_fonts_floral.sql](../supabase/migrations/20261217100000_app_fonts_floral.sql) after those. Until it runs, the new items show in the shop but can't be bought, and everything else works. [test_app_fonts.sql](../supabase/scripts/test_app_fonts.sql) checks it.

**Rarity, drops, earned-only items and display names:** run [20261218100000_rarity_drops_display_names.sql](../supabase/migrations/20261218100000_rarity_drops_display_names.sql) after that. Until it runs, the shop shows everything as Common with no drops or earned-only items, and the name editor's Save fails, so run it before the frontend goes live. [test_rarity_drops_names.sql](../supabase/scripts/test_rarity_drops_names.sql) checks it.

- **A new drop:** add its items to `shop_items` in a new migration with `sold_from`/`sold_until` (written as Edmonton times, like `'2027-01-01 00:00:00 America/Edmonton'`), add the items to `ITEMS` with `drop: "<id>"`, the drop to `DROPS` in `lib/shop.ts`, and a `.drop-<id>` banner in `index.css`. After the window, owners keep their items and nobody else can buy them.
- **An earned-only item:** a `shop_items` row with `earned_only = true` and the badge in `needs_badge`. Everyone with that badge gets it the next time Rewards opens, including people who earned the badge before.
- **A refused display name:** the word list is in `display_name_ok()`. Add to it in a new migration with `CREATE OR REPLACE`.

**Starter quests:** run [20261219100000_starter_quests.sql](../supabase/migrations/20261219100000_starter_quests.sql) after that. Six one-time quests (add a course, finish a deadline on time, plan your day, pick a picture, find a study buddy, say hi) show above the weekly ones on the Quests tab until they're all claimed, each paying once (`coin_ledger` reason `starter`). People who already did them can claim them too. Until it runs the section stays hidden and everything else works. [test_starter_quests.sql](../supabase/scripts/test_starter_quests.sql) checks it. Keys, goals and rewards are `starter_quest_pool()` there and `STARTER_QUESTS` in `lib/coins.ts`; change them together.

**Fairer coins and quests:** run [20261220100000_fair_quests_solid_rare.sql](../supabase/migrations/20261220100000_fair_quests_solid_rare.sql) after that. It stops coin farming with made-up items: a tick only pays (and only counts for the school quests) when the deadline was on the calendar before the day it's ticked (`counts_for_rewards()`); deleting a deadline ticked in the last 14 days takes its coins back; and the planner quests count from `planner_activity`, a log that survives the app clearing ticked to-dos. (It also took a claimed quest back when what it counted was undone, and counted at most 3 planner ticks a day; the next migration drops both.) It also makes every solid-color theme Rare. [test_fair_quests.sql](../supabase/scripts/test_fair_quests.sql) checks it. Until it runs, the old rules apply and everything works.

**Gentler quest rules:** run [20261222100000_quest_first_days.sql](../supabase/migrations/20261222100000_quest_first_days.sql) after that. In someone's first 3 days on Cohort (the day they signed up and the 2 after), a tick pays and counts for the school quests even if the deadline was added that day, so a new person ticking off work they've already done gets coins for it. A claimed quest stays claimed: undoing something it counted no longer takes it back (`recheck_quests()` and its triggers are gone). "Tick off 5 things" counts every tick again. [test_fair_quests.sql](../supabase/scripts/test_fair_quests.sql) checks it.

**What a tick pays, and why not:** run [20261223100000_tick_payout_badges.sql](../supabase/migrations/20261223100000_tick_payout_badges.sql) after that. `tick_payout()` is now the one place that decides a tick's coins: the rules above, plus at most 20 paid ticks a week (as well as 12 a day), and a midterm or final pays as an exam (25) only if it was on the calendar a week before its date. When a school tick pays nothing, the line after it says why ("added today", the day's or week's limit), from `my_tick_payout()`. The deadline badges (On it, Locked in, Unstoppable, Early bird, Exam survivor) count the same way, so made-up deadlines can't race to them; badges already earned stay. "Plan study time for an exam" needs the exam on the calendar 3 days before it's planned. [test_tick_payout.sql](../supabase/scripts/test_tick_payout.sql) checks it.

**New app fonts and a cursive name font:** run [20261224100000_app_font_refresh.sql](../supabase/migrations/20261224100000_app_font_refresh.sql) after that. Inter and IBM Plex Sans looked too much like Geist, so they stop being sold (people who bought one keep it and can still wear it). Nunito (rounded) and Playpen Sans (handwriting) take their place as app fonts, and Script (Dancing Script) is a new name font. Until it runs, the new fonts don't show in the shop. [test_app_font_refresh.sql](../supabase/scripts/test_app_font_refresh.sql) checks it.

**Bug reports:** run [20261225100000_bug_reports.sql](../supabase/migrations/20261225100000_bug_reports.sql) after that. Everyone gets Report a bug, now a link at the bottom of every page next to Terms and Privacy that opens its own page (5 reports a day). Reports show at the top of `/admin` for people in `metrics_admins`, without who sent them (only how many reports that person has sent and how many were paid). Pay one with any amount from 1 to 1000 coins by how big it was, or close it with no coins; a note is optional and the reporter sees it under their reports. Each report pays once. Until it runs, sending a report shows an error. [test_bug_reports.sql](../supabase/scripts/test_bug_reports.sql) checks it.

**Stickers stuck on messages:** run [20261226100000_stuck_stickers.sql](../supabase/migrations/20261226100000_stuck_stickers.sql) after that. Reacting with a sticker now sticks it on the message, iMessage style: drag it anywhere on the message, pinch (or use the Size and Turn sliders) to resize from 0.6 to 1.6 times and turn up to 45 degrees either way, then Stick. Tapping your own stuck sticker picks it up again to move or remove it. It's still that person's one reaction to the message, with the same rules. Until the migration runs, a sticker reaction shows as a chip under the message, as before. [test_stuck_stickers.sql](../supabase/scripts/test_stuck_stickers.sql) checks it.

**Tangerine app font:** run [20261228100000_tangerine_app_font.sql](../supabase/migrations/20261228100000_tangerine_app_font.sql) after that. Tangerine, a calligraphy script, is sold as an app font (300 coins), the one app font that isn't chosen for easy reading. The app sizes it up with `font-size-adjust` so text isn't tiny. Until it runs, Tangerine doesn't show in the shop. [test_app_font_refresh.sql](../supabase/scripts/test_app_font_refresh.sql) checks it.

**Reviewing your own bug reports:** run [20261228110000_review_own_bug_reports.sql](../supabase/migrations/20261228110000_review_own_bug_reports.sql) after that. People on the team can pay or close reports they sent themselves, and `/admin` marks those "You sent this" (still nothing about who sent anyone else's). [test_bug_reports.sql](../supabase/scripts/test_bug_reports.sql) checks it.

**Chrome theme:** run [20261229100000_chrome_theme.sql](../supabase/migrations/20261229100000_chrome_theme.sql) after that. Chrome (800 coins, Legendary) is liquid silver: a rendered chrome picture behind the page ([make-chrome.py](../frontend/scripts/make-chrome.py) draws `public/skins/chrome-*.webp`), black-chrome buttons and chrome page titles. It's light only, like Stardust is dark only: `PINNED` in `lib/theme.ts` keeps the page in light mode under it, whatever the account menu says. Until the migration runs, Chrome shows in the shop but can't be bought.

**Stardust theme:** run [20261229120000_stardust_theme.sql](../supabase/migrations/20261229120000_stardust_theme.sql) after that. It puts Stardust in the shop (700 coins, legendary). Until it runs, Stardust doesn't show in the shop, and everything else works. Nothing else to set up. [test_stardust_theme.sql](../supabase/scripts/test_stardust_theme.sql) checks it.

**Classmates redesign (typing and the New messages line):** run [20261227100000_chat_typing_unread_line.sql](../supabase/migrations/20261227100000_chat_typing_unread_line.sql) (it sits before the Tangerine one by timestamp; order between the two doesn't matter). It lets chat members join each chat's private typing channel, and adds `my_first_unread_position()` for where the red "New messages" line goes when a chat opens (the same rule as the unread dot, so Mark unread moves it too). Until it runs, the app is fine but shows no one typing and no New messages line, and each open chat's typing channel keeps retrying its join every few seconds, so run it soon after the frontend deploys. Nothing else to set up: no new secrets, env vars or Realtime settings. [test_chat_typing_unread_line.sql](../supabase/scripts/test_chat_typing_unread_line.sql) checks it.

**Mono leaves the shop:** run [20261230140000_remove_mono_theme.sql](../supabase/migrations/20261230140000_remove_mono_theme.sql) after the Stardust one. Everyone who bought Mono gets back what they paid (a "Refund: an item left the shop" line in their coin history), and anyone wearing it goes back to the default look. From now on, new themes are one look (light only or dark only, `PINNED` in `lib/theme.ts`, like Chrome and Stardust); the themes that already have both keep them.

**Member numbers, First 100 / First 500 and the secret badge:** run [20261230150000_member_numbers_secret_badge.sql](../supabase/migrations/20261230150000_member_numbers_secret_badge.sql) after that. Everyone who already agreed to the Terms is numbered by signup date; new accounts get the next number when they agree. #1 to #100 get the First 100 badge, #101 to #500 First 500 (not both). The welcome tour never says anyone's number. The secret badge ("???" until it's found) is earned by breaking into the vault (below), and comes with Aura, a glitching name (`name-glitch`, a name color, so chat partners see it), which the shop never lists to anyone who doesn't have it. Even once it's earned, the badge itself is just a black, flickering "?" named "???"; hovering or tapping it says "Found the secret". **Set the code** (the vault's answer) in the SQL Editor, and never write it in plain text in the repo (it's public):

```sql
SELECT public.set_secret_code('your code here');
```

Case, spaces and punctuation don't matter. Until it's set, nobody can earn the badge. Running it again changes the code; anyone who found the old one keeps the badge. Wrong guesses are capped at 20 a day per person.

**The vault** (the only way to the secret badge): the 404 page has a faint crack in its corner; pressing it three times breaks the page open into a terminal at `/vault` (`pages/Vault.tsx`; opened any other way, `/vault` is just the 404 page). Inside is a puzzle in `lib/vault.ts` (files, commands and a `hint` command that nudges based on progress). Its last step gives a word, and `unlock <word>` checks it against the code above. The puzzle runs in the browser, but only the database knows the answer. To run a new hunt next term, change the clues in `lib/vault.ts` and set the new answer with `set_secret_code()`, together.

**Six rarities, and Gilded leaves the shop:** run [20270103100000_shop_rarity_tiers.sql](../supabase/migrations/20270103100000_shop_rarity_tiers.sql) after the West Lake one just below. The shop is now laid out in a section for each rarity, rarest first, and there are two new ones, Uncommon and Mythical. The themes are placed by hand: the solid colors are Uncommon, Floral and West Lake Rare, Chrome and Heavenly Epic, Stardust Legendary, and Storm, First Love and Bat Flock Mythical. Prices don't change, and rarity is still only a label. Gilded is taken out the way Mono was: anyone who bought it gets back what they paid, and anyone wearing it goes back to the default look. Until the migration runs, the themes show under their old rarity and Gilded just doesn't appear, and everything else works. If you run an older theme migration again, run this one again after it, since those put their theme's old label back. [test_shop_rarity_tiers.sql](../supabase/scripts/test_shop_rarity_tiers.sql) checks it.

**Prices follow rarity, and a smaller shop:** run [20270103110000_price_by_rarity_trim_shop.sql](../supabase/migrations/20270103110000_price_by_rarity_trim_shop.sql) right after that one. Every item now costs its rarity's price (Common 100, Uncommon 200, Rare 400, Epic 600, Legendary 900, Mythical 1200; earned-only items stay free), and a trigger keeps it that way, so a new item only needs a rarity. A few items that aren't themes move tier so the ladder makes sense (every app font is Uncommon, for example). Anyone who paid more for something than it costs now gets the difference back ("Refund: an item got cheaper" in their coin history). Name fonts, confetti and the Ring, Stitched and Double frames leave the shop, refunded in full like Mono and Gilded. The Questor badge comes with a new title, "Side quest enjoyer", in place of its Sparkles confetti. Big ticks still throw the app's own confetti. Run it before the frontend goes live, or the shop shows the old prices next to the new layout. [test_price_by_rarity.sql](../supabase/scripts/test_price_by_rarity.sql) checks it.

Shop themes are worn from the Locker, which has a filter (All, Themes, App fonts, Frames, Name colors, Titles; `?kind=`). The account menu only has light and dark.

**New accounts can agree to the Terms again:** run [20270104100000_member_number_safeupdate.sql](../supabase/migrations/20270104100000_member_number_safeupdate.sql) after that one, as soon as possible. Since the member numbers migration, every new account got "Couldn't save that" on "Before you start", because the API refuses an `UPDATE` with no `WHERE` (Supabase's safeupdate) and `give_member_number()` had one. The SQL Editor doesn't load safeupdate, so this never shows up there or in CI. [test_no_bare_updates.sql](../supabase/scripts/test_no_bare_updates.sql) now fails on any function in `public` with an `UPDATE` or `DELETE` that has no `WHERE`, so give a one-row table one too (`WHERE only_one`).

**Study session cards load again:** run [20270105100000_see_planned_sessions.sql](../supabase/migrations/20270105100000_see_planned_sessions.sql) after that one. Since chat cards shipped, every planned study session's card said "Loading session…" forever, because the read policy on `study_sessions` compared a message's `session_id` with the message's own id instead of the session's, so nobody could read any session (or who's going). [test_cohort_2.sql](../supabase/scripts/test_cohort_2.sql) now checks the other person in the chat can see it.

**Group owners can remove a member:** run [20270106100000_remove_group_member.sql](../supabase/migrations/20270106100000_remove_group_member.sql) after the study session one above. It adds `remove_study_group_member()`, behind the new Remove button in Group details. Until it runs, pressing Remove says it couldn't, and everything else works. [test_remove_group_member.sql](../supabase/scripts/test_remove_group_member.sql) checks it.

**Arcane theme:** run [20270107100000_arcane_theme.sql](../supabase/migrations/20270107100000_arcane_theme.sql) after the group member one above. It puts Arcane in the shop (Legendary, 900 coins). Arcane is the darkest navy, marbled with cracked veins of arcane blue like a piece of enchanted gear, with light pulsing through them behind the page all the time ([ArcaneSky.tsx](../frontend/src/components/ArcaneSky.tsx), shader in [arcaneShaders.ts](../frontend/src/components/arcaneShaders.ts), loaded only while it's on). Every 8 to 16 seconds a surge of light runs out across the stone and lights the nav's rim, and a big tick sends one out from the checkmark (the confetti's `cohort:burst` event). The interface is lit like the gear's glowing parts: the main button is a bar of pale lavender light with a heavy electric-blue glow, the current tab is a ring of the same light, Today and page titles glow, and panels are smoked navy glass with a lit strip along their top. There's no pure black or white in it. It's dark only (`PINNED` in `lib/theme.ts`). Like First Love it's one graphics-card pass at about half a million pixels and 30 frames a second, steps down on a slow device, stops in a hidden tab, and shows one still frame under Reduce motion. Where text sits (the page's column, measured from the page), the shader holds the stone dark enough for every text color to keep 4.5:1, so the veins there are as bright an arcane blue as that allows; in the margins beside the page on a wide screen they burn lavender. The shop card is a frame of the same stone ([make-arcane-card.py](../frontend/scripts/make-arcane-card.py); run it after changing the shader). Until the migration runs, Arcane doesn't show in the shop, and everything else works. Nothing else to set up. [test_arcane_theme.sql](../supabase/scripts/test_arcane_theme.sql) checks it.

**Reading Room, Darkroom and Aurora themes:** run [20270108100000_readingroom_darkroom_aurora_themes.sql](../supabase/migrations/20270108100000_readingroom_darkroom_aurora_themes.sql) after the price-by-rarity one ([20270103110000_price_by_rarity_trim_shop.sql](../supabase/migrations/20270103110000_price_by_rarity_trim_shop.sql)). It puts three dark-only themes in the shop (`PINNED` in `lib/theme.ts`):
- **Reading Room** (Rare, 400): a library after dark, shelves of old books under one green glass lamp, drawn by [make-readingroom.py](../frontend/scripts/make-readingroom.py) into `public/skins/readingroom-*.webp`. Still.
- **Darkroom** (Epic, 600): a darkroom under the red safelight, prints drying on a line, a contact sheet and a developing tray, drawn by [make-darkroom.py](../frontend/scripts/make-darkroom.py) into `public/skins/darkroom-*.webp`. A ticked deadline "develops": a red wash over its row fades out over a second (`darkroom.css`).
- **Aurora** (Legendary, 900): northern lights over a snowy mountain and a frozen lake, an orange glow low on the horizon, drawn live by the graphics card as curtains hanging in the sky at different distances ([components/AuroraSky.tsx](../frontend/src/components/AuroraSky.tsx), shader in `auroraShaders.ts`, loaded only while Aurora is on). Still until you scroll (the lights sway) or tick something (a wave of light runs along them; a big tick flares the whole sky), then it settles and stops drawing. Its shop card is one frame of the same shader ([make-aurora-card.py](../frontend/scripts/make-aurora-card.py)).

Until the migration runs, the three don't show in the shop, and everything else works. Nothing else to set up. [test_readingroom_darkroom_aurora_themes.sql](../supabase/scripts/test_readingroom_darkroom_aurora_themes.sql) checks it.

**Moonstone theme:** run [20270109100000_moonstone_theme.sql](../supabase/migrations/20270109100000_moonstone_theme.sql) after the price-by-rarity one ([20270103110000_price_by_rarity_trim_shop.sql](../supabase/migrations/20270103110000_price_by_rarity_trim_shop.sql)). It puts Moonstone in the shop (Legendary, 900 coins). Moonstone is slabs of faceted moonstone crystal set in black, lit by a moon hanging above them, drawn live by the graphics card ([MoonstoneSky.tsx](../frontend/src/components/MoonstoneSky.tsx), shader in [moonstoneShaders.ts](../frontend/src/components/moonstoneShaders.ts), loaded only while it's on). It turns like a gem in your hand: scrolling rocks the stone, so its faces light up and go dark in turn, the ones that catch the moon flash white, and a blue sheen glides through the crystal, deeper than its surface, like the glow in a real moonstone; when the page stops it settles back. A mouse leans the moon toward it. A tick on a calendar row sends a glint wave out from the checkmark, and a big tick (`cohort:burst`) sends a bigger one and flares the nav's rim. Left alone it's still and draws nothing. When it goes on, the moon swings in once, so trying it on shows what it does. The interface is lit like white neon on moon-lit gear: the main button is a bar of icy white light with a cool blue bloom, the current tab is a ring of the same light, Today and page titles glow, panel edges are bevelled (the side facing the moon lit), and a line of moonlight slides along the nav's rim with the moon. There's no pure black or white in it. It's dark only (`PINNED` in `lib/theme.ts`). While it moves it's one pass at about half a million pixels and 30 frames a second and steps down on a slow device; once it settles it draws one sharper still frame. It stops in a hidden tab and shows one still frame under Reduce motion. Where text sits (the page's column, measured from the page), the shader holds the stone dark enough for every text color to keep 4.5:1, and the sheen keeps that brightness while turning blue; beside the page on a wide screen the crystal shows at full brightness. The shop card is a frame of the same stone ([make-moonstone-card.py](../frontend/scripts/make-moonstone-card.py); run it after changing the shader). Until the migration runs, Moonstone doesn't show in the shop, and everything else works. Nothing else to set up. [test_moonstone_theme.sql](../supabase/scripts/test_moonstone_theme.sql) checks it.

**Shirayuki theme:** run [20270110100000_shirayuki_theme.sql](../supabase/migrations/20270110100000_shirayuki_theme.sql) after the price-by-rarity one ([20270103110000_price_by_rarity_trim_shop.sql](../supabase/migrations/20270103110000_price_by_rarity_trim_shop.sql)). It puts Shirayuki in the shop (Legendary, 900 coins). Shirayuki ("white snow") is a winter night: ribbons of icy silk sweeping over a frozen lake, with snow hanging in the air, drawn live by the graphics card ([ShirayukiSky.tsx](../frontend/src/components/ShirayukiSky.tsx), shader in [shirayukiShaders.ts](../frontend/src/components/shirayukiShaders.ts), loaded only while it's on). The ribbons twist as they go, narrowing to a thread of light where they turn edge-on and widening into pale translucent silk where they face you. It's a moment held still: scrolling slides the snow past at different depths and sets it falling and the ribbons rippling, and when the page stops everything slows and stops where it is. A tick on a calendar row sends a frost bloom out from the checkmark, a ring of ice crystals glinting out of the air; a big tick (`cohort:burst`) sends a bigger one, lights the ribbons up and flares the nav's frosted rim. When it goes on, the snow falls for a few seconds first, so trying it on shows what it does. The interface is frosted navy ice with silk-white light: the main button is a band of pale silk, the current tab a pane of lit ice, page titles are snow-white, panels catch a cold light in their top corner, and a thread of silk runs along the nav's edge. There's no pure black or white in it. It's dark only (`PINNED` in `lib/theme.ts`). While it moves it's one pass at about half a million pixels and 30 frames a second and steps down on a slow device; once it settles it draws one sharper still frame. It stops in a hidden tab and shows one still frame under Reduce motion. Where text sits (the page's column, measured from the page), the shader rolls the light off so it never passes what every text color needs for 4.5:1, and what it dims most turns sapphire at the same brightness, so the ribbons still glow there; beside the page on a wide screen the night shows at full brightness. The shop card is a frame of the same night ([make-shirayuki-card.py](../frontend/scripts/make-shirayuki-card.py); run it after changing the shader). Until the migration runs, Shirayuki doesn't show in the shop, and everything else works. Nothing else to set up. [test_shirayuki_theme.sql](../supabase/scripts/test_shirayuki_theme.sql) checks it.

**West Lake theme:** run [20270102150000_westlake_theme.sql](../supabase/migrations/20270102150000_westlake_theme.sql) after the First Love one just below. It puts West Lake in the shop (800 coins, legendary). West Lake is a misty lake in the rain painted like a Chinese ink landscape (peaks fading into mist, a pagoda, a pavilion with a lantern lit inside, lotus and willow), drawn by [make-westlake.py](../frontend/scripts/make-westlake.py) into `public/skins/westlake-*.webp`. It's light only (`PINNED` in `lib/theme.ts`) and still: nothing moves. Until the migration runs, West Lake doesn't show in the shop, and everything else works. Nothing else to set up. [test_westlake_theme.sql](../supabase/scripts/test_westlake_theme.sql) checks it.

**First Love theme:** run [20270102143000_first_love_theme.sql](../supabase/migrations/20270102143000_first_love_theme.sql) after the Bat Flock one below. It puts First Love in the shop (800 coins, legendary): the sea at the last light, always moving behind the page. The low sun breaks into gold across the water, the shoreline washes in and out, and the far water sits in a soft lens blur ([FirstLoveSky.tsx](../frontend/src/components/FirstLoveSky.tsx), shaders in [firstLoveShaders.ts](../frontend/src/components/firstLoveShaders.ts), loaded only while it's on). It follows the light/dark switch: golden hour in light mode, dusk in dark mode, and flipping the switch glides the water from one into the other. The graphics card draws it at about half a million pixels and 30 frames a second whatever the screen. It steps down on a slow device, stops in a hidden tab, and shows one still frame under Reduce motion. A mist covers the water where text sits, and the shader holds the light there so text keeps 4.5:1. The shop card is frames of the same water ([make-first-love-cards.py](../frontend/scripts/make-first-love-cards.py); run it after changing the shaders). Until the migration runs, First Love doesn't show in the shop, and everything else works. Nothing else to set up. [test_first_love_theme.sql](../supabase/scripts/test_first_love_theme.sql) checks it.

**Plan your day stays done:** run [20261231170000_starter_plan_today.sql](../supabase/migrations/20261231170000_starter_plan_today.sql) after the Storm one just below. The "Plan your day" starter quest used to count only the to-dos on Today right now, so once the app cleared a finished day's ticked to-dos it went back to undone before people claimed it. It now counts the planner log (`planner_activity`), like the weekly planner quests, so anyone it happened to can claim it. Nothing else to set up. [test_starter_plan_today.sql](../supabase/scripts/test_starter_plan_today.sql) checks it.

**Bat Flock theme:** run [20270101100000_batflock_theme.sql](../supabase/migrations/20270101100000_batflock_theme.sql) after the Storm one just below. It puts Bat Flock in the shop (750 coins, legendary). Until it runs, Bat Flock doesn't show in the shop, and everything else works. Nothing else to set up. It's a violet night, dark only (`PINNED` in `lib/theme.ts`), and soon after it goes on, then every 30 to 60 seconds, a flock of bats flies across behind the page ([BatFlockSky.tsx](../frontend/src/components/BatFlockSky.tsx)): violet light washes in, the nav's rim lights up, and the bats show through the cards, which are smoked glass under this theme. Nothing runs between flocks, a hidden tab never starts one, and Reduce motion turns them off. [test_batflock_theme.sql](../supabase/scripts/test_batflock_theme.sql) checks it.

**Storm theme:** run [20261231150000_storm_theme.sql](../supabase/migrations/20261231150000_storm_theme.sql) after the Heavenly one just below. It puts Storm in the shop (800 coins, legendary). Storm is a night thunderstorm in gunmetal teal, dark only (`PINNED` in `lib/theme.ts`): rendered thunderclouds behind the page ([make-storm.py](../frontend/scripts/make-storm.py) draws `public/skins/storm-*.webp`), and lightning every 6 to 15 seconds, a new bolt each time, with the clouds lighting up behind it ([components/StormSky.tsx](../frontend/src/components/StormSky.tsx), loaded only while Storm is on). A big tick calls a bolt down onto the checkmark (the confetti sends a `cohort:burst` event). Strikes only animate opacity, flicker at most three times a second, skip hidden tabs and stop entirely under Reduce motion. Until the migration runs, Storm doesn't show in the shop, and everything else works. Nothing else to set up. [test_storm_theme.sql](../supabase/scripts/test_storm_theme.sql) checks it.

**Heavenly theme:** run [20261231120000_heavenly_theme.sql](../supabase/migrations/20261231120000_heavenly_theme.sql) after the glitch name one just below. Heavenly (800 coins, Legendary) is a painted dawn sky: pink and cream clouds, a crescent moon, soft rays and a still lake ([make-heavenly.py](../frontend/scripts/make-heavenly.py) draws `public/skins/heavenly-*.webp`), with twilight-violet buttons and rose-lettered page titles. It's light only, like Chrome (`PINNED` in `lib/theme.ts`). Until the migration runs, Heavenly shows in the shop but can't be bought. [test_heavenly_theme.sql](../supabase/scripts/test_heavenly_theme.sql) checks it.

**Glitch name for the secret badge:** run [20261231110000_secret_glitch_name.sql](../supabase/migrations/20261231110000_secret_glitch_name.sql) after the First 100 one just below. It replaces the Aura frame with the Aura glitch name (anyone who had the frame gets the name). [test_member_numbers_secret_badge.sql](../supabase/scripts/test_member_numbers_secret_badge.sql) checks it.

**First 100 shows its number:** run [20261231100000_flair_founder_number.sql](../supabase/migrations/20261231100000_flair_founder_number.sql) after the invite contest one. The First 100 badge's mark is the number someone joined as (#1 shows "1"): in the Locker and on Your profile for yourself, and in chats and profile popups for people who pinned it (`conversation_flair()` returns `founder_number` only while First 100 is pinned). Pointing at or tapping a pinned badge shows its name and what it's for. Until it runs, other people's First 100 shows "#". [test_flair_founder_number.sql](../supabase/scripts/test_flair_founder_number.sql) checks it.

[test_member_numbers_secret_badge.sql](../supabase/scripts/test_member_numbers_secret_badge.sql) checks it (it rolls back, so it doesn't use up numbers or change the code).

**Invite contest:** run [20261230160000_invite_contest.sql](../supabase/migrations/20261230160000_invite_contest.sql) after that, before January 4, 2027. From then on, accepting an invite link records who brought whom. The contest runs January 4 to February 3, 2027 (Edmonton): the **Win** tab and a banner on the calendar show up on the 4th, the tab stays a week after the end with the final board, then goes away (`CONTEST` in `lib/inviteContest.ts` and `invite_contest()` in the migration; change both together). A friend counts when they make a new account during the contest, connect through your link and add their first course. Team accounts (`metrics_admins`) are left off the board. To look at the page before January 4 on a Vercel preview or locally, open `/contest?preview=1` (made-up names; never on mycohort.ca). [test_invite_contest.sql](../supabase/scripts/test_invite_contest.sql) checks it.

To contact the winner after the contest, in the SQL Editor:

```sql
SELECT c.invites, u.email, c.counted_at
FROM public.contest_invites((SELECT starts_at FROM public.invite_contest()), (SELECT ends_at FROM public.invite_contest())) c
JOIN auth.users u ON u.id = c.inviter
ORDER BY c.invites DESC, c.counted_at
LIMIT 10;
```

**Welcome tour:** accounts made in the last 14 days see a hello card the first time they open the app (`components/Welcome.tsx`), with the First 100 / First 500 badge if they got one but never their member number. "Show me around" starts the guided tour (`components/Tour.tsx`): it goes to each page itself, dims it, and lights up one thing, with a short card at the top or bottom of the screen: the calendar, the upload box, the course library (skipped if nobody has shared a syllabus yet), finding a study buddy (or the chats column, for someone who already has chats), the shop, and the coin pill, where quests are. The last card's "Add my first course" opens Upload and "See my quests" opens the Coins sheet; the starter quests teach the rest by doing. The card shows the moment a step starts and the light lands as soon as its target is on the page, and the pages' code is loaded when the tour starts, so steps don't wait. Skip, Escape or the last card ends it, and that's remembered in the account (`user_metadata.welcomed_at`). It waits while an invite link's page is open and never asks for notifications. The steps are `TOUR` in [lib/tour.ts](../frontend/src/lib/tour.ts), each pointing at a `data-tour="..."` marker: **when you move or rename something a step points at, keep its marker** (a missing one only skips that step). There's no way to run it again, on purpose: it's for a first visit. Nothing to set up.

**Trying things on in the shop:** every item has **Try** next to Buy. Wearing or taking off something of the same kind ends the try, so what you wear is what you see. A theme or app font changes the whole app until you leave the Shop tab (nothing is saved, `tryOn()` in `lib/shop.ts`); a frame, name color or title shows in "How classmates see you" and the bar along the bottom. Nothing to set up.

**Names for email signups:** Google gives a name; an email signup only has an email (a U of A one starts with the CCID, which is never shown), so classmates see "Classmate" until they add one. Create account doesn't ask, to keep signing up to email and password. The guided tour's Classmates card asks "What should classmates call you?" instead, optional, and saves it as the account's `full_name`, where Google puts its name (not a display name, so it doesn't start the once-a-week limit). Anyone still without one gets an "Add your name" note on the Classmates tab. Nothing to set up.

## Terms and Privacy
The Terms of Service and Privacy Policy are [frontend/src/pages/Terms.tsx](../frontend/src/pages/Terms.tsx) and [frontend/src/pages/Privacy.tsx](../frontend/src/pages/Privacy.tsx). They open logged out too, so people can read them before signing up. After login, anyone who hasn't agreed to the current version gets one screen asking them to, before the app opens. That covers new accounts (Google or email) and older ones. It only asks once: later changes to the wording go live on the pages without asking anyone again. Agreements are saved in `terms_acceptances` by the `accept_terms()` function, with the database's time, and users can't change them.

To set it up, run [supabase/migrations/20261127130000_terms_acceptances.sql](../supabase/migrations/20261127130000_terms_acceptances.sql) **before** deploying the frontend. Without it, every logged in user is stuck on the agree screen. [supabase/scripts/test_terms_acceptances.sql](../supabase/scripts/test_terms_acceptances.sql) checks it.

When the wording changes, change `TERMS_VERSION` and `LEGAL_UPDATED` (the "Last updated" date) in [frontend/src/lib/legal.ts](../frontend/src/lib/legal.ts). `TERMS_VERSION` is only a record of which text each person agreed to; nobody is asked to agree again. While the version starts with `draft`, the pages show a "Draft, not final" banner.

## Launch metrics
`/admin` shows the team the numbers that say whether launch is working. It isn't in the nav, and only accounts in `metrics_admins` can load it. Everything on it is a total from `admin_metrics()`, with the team's own accounts left out. It never shows names, emails or anyone's own data, as the Privacy Policy promises.

Most numbers come from tables we already have. The rest come from small events the app logs through `log_event()` into `usage_events` ([frontend/src/lib/metrics.ts](../frontend/src/lib/metrics.ts)): one app open per day, whether an upload or Canvas import worked, and how many dates people removed or fixed in the review popup. Events only hold counts. Never add syllabus text, deadlines, course names or messages to one, and update the Privacy Policy if you add a new kind.

What to watch, most important first:
- **Activated in 24h:** new accounts that saved a school deadline within a day. Signups that never get a calendar don't count.
- **Courses per student:** 4 or 5 means they rely on Cohort for the term. 1 means they tried it.
- **Uploads:** how many reads fail, and how many dates people remove before saving. That's how accurate the parser really is.
- **Biggest courses:** the library and study buddy only work once a course has enough students.
- **Active this week, week 1 and week 4 retention, notifications on, study buddy chats where both people wrote.**

The Messages total includes both pair and group messages in the last 30 days. The Matches and both-people-wrote totals still count pairs. Team accounts are excluded by default.

To see where signups come from, put `?utm_source=` on every link you share, for example `https://<app>/?utm_source=reddit`, `discord`, `instagram` or `poster` (use a QR code for posters). The app keeps the first source a new account arrived with.

To set it up, run [supabase/migrations/20261127140000_usage_events.sql](../supabase/migrations/20261127140000_usage_events.sql), after the Terms and Privacy one, then deploy the frontend. If the frontend goes first nothing breaks, but events are lost until the migration runs. Then add each team member who should see the page, in the SQL Editor:

```sql
INSERT INTO public.metrics_admins (user_id)
SELECT id FROM auth.users WHERE email = 'you@ualberta.ca' ON CONFLICT DO NOTHING;
```

Then run [supabase/migrations/20261127150000_admin_metrics_since.sql](../supabase/migrations/20261127150000_admin_metrics_since.sql) **before** deploying the frontend that goes with it, or `/admin` shows an error until it runs. It makes the page say when counting started: active students, uploads and retention only exist from then, so earlier days show as "not recorded" instead of 0. It also adds the "Include team accounts" switch, so you can check your own activity is being recorded. [supabase/scripts/test_usage_events.sql](../supabase/scripts/test_usage_events.sql) checks both.

## Notifications
Cohort sends push notifications. All times are Edmonton time, and nothing is sent from 11pm to 8am.

| What | When |
|---|---|
| Deadline reminder | With a time: exactly 24 hours before. With no time, or when 24 hours before is in quiet hours (an 11:59 PM deadline): 7pm the evening before. Personal dates too. |
| 3-day heads-up | 7pm, three days before exams and anything worth 15% or more. Never for personal dates. |
| Due today | 9am: one list of what's still to do today. Skipped on quiet days, and on Sundays for people who get the week summary. Has its own switch. |
| Your week | Sunday at 10am: how many things are left Sunday to Saturday, what's due today and the biggest thing coming. Skipped when the week is empty. |
| Hell week warning | A line in the Sunday summary one week before the heaviest week, and again the Sunday it starts. Not a notification of its own. |
| How cooked are you? | The evening of a midterm or final: 5pm, or 3 hours after it starts if that's later. See [below](#how-cooked-are-you). |
| Term wrapped | Once a term, the morning after your last deadline. With no final exam on the calendar it waits for the 25th of April, August or December, so it never arrives before finals that just weren't added. See [below](#term-wrapped). |
| New term | Once, in the first week of Fall and Winter (the first weekday on or after the 3rd, at 10am), to people who were here last term and haven't added a course for this one. It opens the Upload page. Not sent for Spring/Summer. |
| Classmates changed a date | When a date suggestion first appears for you (see [Classmate date changes](#classmate-date-changes)). Once per suggestion, several together as one, checked every 15 minutes. |
| Study buddy | A new match or new messages, one per chat until you open it. |

There are three switches: "Deadline reminders" (everything in the table except the next two), "Due today" and "Study buddy". The installed app's icon also shows how many study buddy chats are unread.

Cohort asks people to turn notifications on exactly twice, and only while they're off: once in the popup after their first upload is saved, and once after their first study buddy search. Whatever they answer, it never asks again in that place (`wasAsked()` in [frontend/src/lib/notifications.ts](../frontend/src/lib/notifications.ts)). Notifications on the Manage account page is where to change it later.

The hell week rule lives in two places that must agree: `makeForecast()` in [frontend/src/lib/planner.ts](../frontend/src/lib/planner.ts) draws the calendar's label, and `hell_week_for()` in the migration below decides the notification. Change one, change the other. Both count every course, even ones hidden with the calendar's Courses button: those are saved only in the browser, so the notification can't see them.

How it fits together:
- [frontend/public/sw.js](../frontend/public/sw.js) shows the notifications. [frontend/src/lib/notifications.ts](../frontend/src/lib/notifications.ts) turns them on and off.
- [supabase/migrations/20261121120000_notifications.sql](../supabase/migrations/20261121120000_notifications.sql) set it up, and [20261203150000_more_notifications.sql](../supabase/migrations/20261203150000_more_notifications.sql) has the newest rules for what's due. A `pg_cron` job checks every minute.
- [supabase/functions/send-notifications](../supabase/functions/send-notifications) sends the pushes.
- Browsers sometimes replace a device's push subscription on their own. `sw.js` then moves it to the new address itself, so reminders keep coming without opening the app (#51). It has no login, so `renew_push_subscription` in [20261209100000_renew_push_subscription.sql](../supabase/migrations/20261209100000_renew_push_subscription.sql) takes the old subscription's secret as proof. Run that migration **before** deploying the frontend that goes with it; until then the worker's request fails and the app catches up on its next visit, as before. [supabase/scripts/test_renew_push_subscription.sql](../supabase/scripts/test_renew_push_subscription.sql) checks it.

Working on something else? You can skip all of this. Without `VITE_VAPID_PUBLIC_KEY`, the Notifications panel just says it isn't set up.

### Testing notifications locally
1. Ask the project lead for `VITE_VAPID_PUBLIC_KEY` and add it to `frontend/.env`.
2. Open http://localhost:5173 in Chrome or Edge (iPhones only get notifications from the Home Screen app, so use the live site for those).
3. Turn them on from the bell in the top bar.

### Setting it up on a Supabase project (project lead, once)
1. Run the migration. It turns on `pg_cron` and `pg_net` and schedules the job.
2. Make the keys. This prints a private `VAPID_KEYS` and a public `VITE_VAPID_PUBLIC_KEY`:
   ```bash
   node supabase/scripts/generate-vapid-keys.mjs
   ```
3. Deploy the function and give it its secrets. Pick any long random string for `NOTIFY_SECRET` (e.g. `openssl rand -hex 32`):
   ```bash
   supabase functions deploy send-notifications --no-verify-jwt
   supabase secrets set VAPID_KEYS='<from step 2>' NOTIFY_SECRET='<random string>' VAPID_CONTACT='mailto:<a team email>'
   ```
4. Tell the database where the function is. Run this in the Supabase SQL editor, using the same `NOTIFY_SECRET`:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'cohort_functions_url');
   select vault.create_secret('<random string>', 'cohort_notify_secret');
   ```
5. Add `VITE_VAPID_PUBLIC_KEY` to Vercel's environment variables and redeploy the frontend.

Already set up before due times were added? Run [20261124120000_due_times.sql](../supabase/migrations/20261124120000_due_times.sql), then redeploy the function (`supabase functions deploy send-notifications --no-verify-jwt`) so reminders say the time. [supabase/scripts/test_due_times.sql](../supabase/scripts/test_due_times.sql) checks the migration.

Check it's working: Supabase dashboard → Edge Functions → send-notifications → Logs. Each run logs how many notifications it sent. If you make new VAPID keys later, everyone has to turn notifications on again.

Already set up before the week summary was added? Run these three in order, then redeploy the function (`supabase functions deploy send-notifications --no-verify-jwt`), then deploy the frontend:
1. [20261203130000_done_at.sql](../supabase/migrations/20261203130000_done_at.sql)
2. [20261203140000_cooked_poll.sql](../supabase/migrations/20261203140000_cooked_poll.sql)
3. [20261203150000_more_notifications.sql](../supabase/migrations/20261203150000_more_notifications.sql)

4. [20261203160000_ready_poll.sql](../supabase/migrations/20261203160000_ready_poll.sql)
5. [20261203170000_due_today.sql](../supabase/migrations/20261203170000_due_today.sql)
6. [20261203180000_new_term.sql](../supabase/migrations/20261203180000_new_term.sql)
7. [20261203190000_date_changes.sql](../supabase/migrations/20261203190000_date_changes.sql)
8. [20261203200000_date_change_notifications.sql](../supabase/migrations/20261203200000_date_change_notifications.sql)
9. [20261204100000_review_fixes.sql](../supabase/migrations/20261204100000_review_fixes.sql)
10. [20261204110000_library_privacy.sql](../supabase/migrations/20261204110000_library_privacy.sql), **after** the frontend that goes with it is deployed: the older frontend reads the two columns it hides
11. [20261204120000_weight_range.sql](../supabase/migrations/20261204120000_weight_range.sql), **after** the frontend that goes with it is deployed: it refuses a weight outside 0 to 100, which one account could otherwise use to stop everyone's Sunday notifications, and the new frontend saves such a weight from a parse or a library entry as unknown instead of failing the upload. [supabase/scripts/test_weight_range.sql](../supabase/scripts/test_weight_range.sql) checks it.

Redeploy the function right after the third, the fifth, the sixth, the eighth and the ninth: it writes the words for the new kinds of notification. Run the fourth, fifth and seventh **before** deploying the frontend that goes with them: until then the poll cards don't show and the Notifications settings can't load. [supabase/scripts/test_more_notifications.sql](../supabase/scripts/test_more_notifications.sql), [test_cooked_poll.sql](../supabase/scripts/test_cooked_poll.sql), [test_due_today.sql](../supabase/scripts/test_due_today.sql) and [test_new_term.sql](../supabase/scripts/test_new_term.sql) check them.

## After an upload, and installing on phones
Saving an upload goes to the calendar and opens a popup ([frontend/src/components/SavedPopup.tsx](../frontend/src/components/SavedPopup.tsx)): which course was added, how many deadlines were new, and "Add your next course". A calendar with one course isn't worth coming back to, so this is the nudge to add the rest while the student is at it. The first time, the popup also asks about reminders.

On phones the login page shows "Get Cohort as an app first" above the sign-in card ([frontend/src/components/InstallCard.tsx](../frontend/src/components/InstallCard.tsx)). It's asked before signing in on purpose: an iPhone's Home Screen app has its own login, so installing first means signing in once. On iPhone, notifications only work from the Home Screen app, so this matters. Android gets the browser's own install dialog. iPhone gets steps written for the browser in use (Safari before and after version 26, Chrome, or an app's built-in browser like Instagram's, which can't install at all), from `installGuide()` in [frontend/src/lib/install.ts](../frontend/src/lib/install.ts). **Check the steps on a real iPhone when Apple moves the Share button again.**

## How cooked are you?
Two questions around an exam, each a card at the top of the calendar. You drag a slider through the five answers and press Confirm:
- **How ready are you?** The day before, and on the day until the exam starts: "NOT AT ALL" to "READY" (dragging right means more ready). Someone who answers "Not really" or worse gets a link to study buddy.
- **How cooked are you?** Once it's over: "LOCKED IN" to "IT'S GENUINELY WRAPS". Answering ticks the exam done.

After answering you see how everyone else feels. It gives people a reason to open Cohort around an exam, not only when a reminder arrives.

**"How cooked are you?" is off for now** (decided 2026-12-05), so the team can try it on one course first. Both the card and the 5pm push only happen for exams in a course listed in the `cooked_poll_courses` table, and the list starts empty. "How ready are you?" isn't affected. Set up: run [20261210100000_cooked_poll_courses.sql](../supabase/migrations/20261210100000_cooked_poll_courses.sql), then deploy the frontend that goes with it. Nothing to redeploy on Supabase. To try it on a course (the biggest ones are on `/admin` under "Biggest courses this term"), in the SQL Editor:

```sql
INSERT INTO public.cooked_poll_courses (course) VALUES (public.normalize_course('CMPUT 174')) ON CONFLICT DO NOTHING;
-- and to turn it off again:
DELETE FROM public.cooked_poll_courses WHERE course = 'CMPUT 174';
```

The card shows up the next time the calendar loads. Once it's ready for everyone, a migration should drop the check rather than list every course.

- **Which exams:** midterms and finals, and quizzes only when they look like one you sit: in a course with 5 or fewer quizzes, not named like a routine one ("Pre-class quiz 7.5 due", "Weekly quiz", "Practice quiz") and not due at 10pm or later, which means it's handed in online. Weekly and pre-class quizzes are never asked about (`isSatQuiz()` and `QUIZ_POLL_MAX` in [frontend/src/lib/examPoll.ts](../frontend/src/lib/examPoll.ts)).
- **"Your class"** is everyone who answered for the same course, kind of exam and date. The two questions are counted separately.
- **At least 5.** Results only show from 5 answers. Under that, you see everyone at the U of A who wrote something that week, also only from 5. You only see results for exams you answered about, and nobody sees what you picked.
- **When.** In a listed course (see above), "cooked" appears at 5pm on the exam's day (or 3 hours after it starts) and stays 3 days. Midterms and finals also get one notification then.
- **Closing a card.** Skipped or closed cards stay closed, with one exception: answer, close it while it still says "results show once 5 have", and it comes back by itself when there are results. The results are also in the exam's own popup (click it on the calendar) for a week after the exam.

The rules are in [20261203140000_cooked_poll.sql](../supabase/migrations/20261203140000_cooked_poll.sql), [20261203160000_ready_poll.sql](../supabase/migrations/20261203160000_ready_poll.sql) and [frontend/src/lib/examPoll.ts](../frontend/src/lib/examPoll.ts).

## Term wrapped
Near the end of term, the day after the last deadline on your calendar, `/wrapped` opens: deadlines survived, exams written, your hell week, your busiest day, how many times you said you were cooked, and how you get things done (last minute or early). A card on the calendar and a notification say it's ready. It's one loud poster covering the whole screen ([frontend/src/components/WrappedCard.tsx](../frontend/src/components/WrappedCard.tsx)), made from the app's own pieces so a posted card still looks like Cohort: the big number in the app's font at its heaviest with a hard shadow, a tilted sticker that's a ticked deadline, and behind the number one of five patterns from the app (the logo's squares, a page of your own busiest month, tick boxes, course-color confetti, course-color stripes) on one of the app's colors. It's the story layout on phones, and the pattern on the left with the numbers on the right on computers. The shuffle button steps through the five looks. "Share" makes the same card at Instagram story size into a picture, on the person's device. It lists the person's own course codes with their calendar colors (two lines of them, then "+2"), nothing about anyone else, and nothing is posted for them. The card's font (Figtree, the app's own, in its heavy weights) is loaded only when wrapped opens.

- It needs 5 school deadlines in the term, and stays open through the first week of the next term.
- Terms are Winter (January to April), Spring/Summer (May to August) and Fall (September to December).
- "In a row, on time" is your longest on-time streak this term (see [Ticking things done](#ticking-things-done)), shown from 3.
- "How you get things done" needs the time each deadline was ticked, which is only recorded from when [20261203130000_done_at.sql](../supabase/migrations/20261203130000_done_at.sql) was run. Earlier ticks are left out.
- To see it before a term ends, open `/wrapped?preview`: it sums up the current term so far.

The numbers are worked out in the browser by [frontend/src/lib/wrapped.ts](../frontend/src/lib/wrapped.ts), and the picture by [frontend/src/lib/wrappedImage.ts](../frontend/src/lib/wrappedImage.ts). The term rule is also in the database (`term_of()` and `pending_wrapped()`), for the notification. Keep them the same.

## Ticking things done
Ticking a deadline done is meant to feel like a small win, so people come back to tick the next one. The rules are in [frontend/src/lib/rewards.ts](../frontend/src/lib/rewards.ts); [Calendar.tsx](../frontend/src/pages/Calendar.tsx) decides when, and [index.css](../frontend/src/index.css) (`.is-popping`) draws it.

- **The tick:** the box fills with a bounce, the check draws itself, a few sparks fly and a line sweeps through the title. In the sidebar the row stays crossed out for about a second, then slides away; clicking it before then unticks it. With Hide done on, it still gets that moment before it goes. On phones done rows stay in the list, crossed out.
- **The term bar:** one bar per school deadline this term, filled in its course color once ticked. Hidden under 5 school deadlines this term.
- **The on-time streak:** school deadlines in a row, in due order, ticked on or before their due day. Shown from 2. The same "on time" rule is in the database (`on_time()`), for the Sunday summary.
- **The line that pops up:** the whole term done, week cleared, an exam done, a streak milestone (5, 10, 25, 50, 100), a new best, or a plain count. Big ones get confetti. "New best" only comes after a comeback, when you pass a streak that ended; someone who never misses is always at their best, and hearing it on every tick would make it mean nothing.
- **Classmates who finished it too:** "14 classmates in CMPUT 274 finished it too" joins the line when 5 or more people have ticked the same deadline (same course, day and title). `classmates_done()` decides and returns 0 under 5, so the app never sees a small number or anyone's name.
- **The Sunday summary** starts with "Last week: all 6 on time." (or "4 of 6") when at least half of last week's school deadlines were on time, and says nothing otherwise.
- **Term wrapped** shows your longest on-time streak (from 3).
- **Reminders** (the night before, and the 9am "due today" list) end with "Keep your 9 in a row going." when the streak is 3 or more and what's due includes schoolwork. The Edge Function claims what's due as before, then asks `streaks_for()` for those people; if that fails, the pushes go out without the line.
- **"You're clear today":** ticking the last thing due today (personal ones too) says so in the line, and the sidebar's Today (and the phone list's Today) changes to "You're clear today" with a check.
- **Last week, in the app:** the first time someone opens Cohort in a week, a card says "Last week: all 6 on time" (or "5 of 6") with its bars filling, when at least half were on time. Most people never get the Sunday push, since an iPhone only shows pushes once Cohort is on the Home Screen. It's shown once a week per device (`cohort:last-week-seen` in localStorage).
- **After an upload,** the new deadlines drop onto the calendar one at a time (earliest first, the first 20), then the "added" popup opens with the number counting up: "23 deadlines are on your calendar. That's 23 you won't miss."
- **Catching up after joining late:** the late list ("N late" in the sidebar, "Show late" on phones) has **Tick all as done**, which asks once and then ticks everything late this term. A deadline added to Cohort after its due day is ticked with no done time, so it counts as on time: someone who joins in week 6 can tick off weeks 1 to 5 without breaking their streak or being called late in term wrapped. One that was on the calendar in time and ticked late still counts as late. The rule is `stamp_done_at()` in [20261215100000_tick_late_on_time.sql](../supabase/migrations/20261215100000_tick_late_on_time.sql) and `addedAfterDue()` in `lib/rewards.ts`; [test_tick_late_on_time.sql](../supabase/scripts/test_tick_late_on_time.sql) checks it. **Setup:** run that migration; until it runs, Tick all still works but counts them as late.
- **Exam polls:** after answering, a line above the bars says where you stand: "You're less cooked than 70% of your class" when at least half said worse, otherwise "You're not alone: 40% said the same or worse". It only uses the totals the card already shows, which exist from 5 answers.

**Setup for the streak in reminders:** run [20261208100000_streak_reminders.sql](../supabase/migrations/20261208100000_streak_reminders.sql), then redeploy the function (`supabase functions deploy send-notifications --no-verify-jwt`).

**Setup:** run [20261207100000_rewards.sql](../supabase/migrations/20261207100000_rewards.sql) in the SQL Editor, then redeploy the `send-notifications` function (`supabase functions deploy send-notifications --no-verify-jwt`) so the Sunday summary uses the new line. Until the migration runs, the classmates line just doesn't appear and the summary goes out as before.

## Smoothness
A few things that keep the app from pausing or popping (none needs setup):
- **Tabs remember their data** while Cohort is open ([frontend/src/lib/cache.ts](../frontend/src/lib/cache.ts)): coming back to Calendar or Classmates shows what was there at once and loads it again behind it. It's only in memory: gone on a reload, and cleared on logout or when another account logs in. An upload clears the calendar's copy, so its new dates arrive with their drop-in.
- **Popups close the way they opened** ([frontend/src/lib/useDialog.ts](../frontend/src/lib/useDialog.ts)): a copy of the closed popup slides back down (phones) or fades (computers) and removes itself, so no caller has to wait for an animation.
- **Sent messages show at once**, faded with "Sending…", until the chat loads the saved one. One that fails stays with "Not sent", Retry and Remove, so nothing typed is lost ([frontend/src/components/StudyChatThread.tsx](../frontend/src/components/StudyChatThread.tsx)).
- **Placeholders, not "Loading"** ([frontend/src/components/Skeleton.tsx](../frontend/src/components/Skeleton.tsx)): grey shapes where the calendar's sidebar or list, the Classmates inbox, a chat's messages or a downloading page will be, so nothing jumps when they arrive. They hold still under Reduce motion.

## Search and quick add
The search button in the top bar, or ⌘K (Ctrl+K on Windows), opens one box for finding things and adding them. The rules are in [frontend/src/lib/search.ts](../frontend/src/lib/search.ts) and the box is [SearchPalette.tsx](../frontend/src/components/SearchPalette.tsx). It needs no setup: it reads the same deadlines the calendar does.

- **Nothing typed:** the next 5 things due, and every page.
- **Searching:** every word typed has to match a deadline's title, course or category ("cmput174" finds "CMPUT 174", "exam" finds midterms and finals), a page, or Log out. Picking a deadline opens its popup on the calendar, from any page.
- **Quick add:** a line with a date or time in it, like "cmput 174 quiz 4 fri 2pm" or "dentist tomorrow 3:30", is offered first as "Add". It reads dates (today, tomorrow, fri, next fri, dec 12, 12th of january, in 2 weeks), times (2pm, 2:30, 14:00, noon, midnight as 11:59 PM), a course code, a weight (15%) and the kind of item (quiz, lab, midterm, final, assignment). Whatever's left is the title. With a course or a school word it's a school item; anything else is personal. A clock time with no am or pm from 1:00 to 7:59 is read as the afternoon.
- **Nothing is saved from the box.** Picking "Add" opens the usual Add popup filled in, so the student checks it and presses Add. A misread costs a correction, never a wrong date on the calendar.
- ⌘K does nothing while another popup is open, so what search opens never lands behind it.

## U of A dates, and moving a deadline
**U of A dates.** The university's own dates (classes start, add/drop, fees, the refund and withdrawal deadlines, reading week, the last day of classes, finals) show on everyone's calendar in grey with a dashed outline. Clicking one says what it means. Unticking "U of A dates" at the bottom of the calendar's Courses dropdown hides them. On phones they're listed under the month grid for the tapped day, and the list view names the ones in the next two weeks.

They aren't deadlines: they can't be ticked, moved or deleted, and nothing counts them (the sidebar, hell week, reminders, term wrapped). They're a list in [frontend/src/lib/campusDates.ts](../frontend/src/lib/campusDates.ts), so there's nothing to set up.

**Every term, before it starts:** add the new term's dates to that file, copied from the U of A Calendar's Academic Schedule and the Registrar's Registration Dates and Deadlines page, for standard 13-week classes. Have a person check each one against those pages. A wrong withdrawal deadline costs a student a W or a term's fees, so never guess one. Winter 2027 is in. Add the term to `LAST_DAY_OF_CLASSES` and `NO_CLASSES` in `backend/main.py` at the same time. Good Friday and Easter Monday aren't, because nobody has confirmed them yet.

**Moving a deadline.** On a computer, a deadline can be dragged to another day on the month grid. Only the day changes; its time stays. A line above the calendar says what moved and from where, with Undo, because a drag can be a slip. If saving fails (the same thing is already on that day), it goes back and the error shows above the calendar. Phones change the date in the deadline's popup: the bars are too small to grab there.

**Deleting a course.** Delete on a deadline asks "just this one, or all N dates?". "Delete all" then asks once more before anything is deleted, because the two buttons sit next to each other.

## Classmate date changes
A prof extends an assignment and says so in class. The students who were there fix their calendars; everyone else still has the old date. When several classmates move the same date the same way, Cohort asks the rest: "3 classmates moved this from Thu, Mar 12 to Thu, Mar 19. Move mine / Keep mine." The card sits at the top of the calendar until it's answered.

A wrong suggestion is worse than none: someone who trusts a fake extension misses the real deadline. So every rule errs toward saying nothing.

| Rule | What it is | Why |
|---|---|---|
| Who takes part | Only people who added the course from the same library entry with "Use". The person who shared the entry doesn't, and neither do uploads, Canvas imports or typed-in dates. | Their copies are known to be the same item. Matching "Assignment 3" across separately read syllabi isn't reliable. |
| A vote | Nobody votes. A copy that's on a different day than the library had counts as one vote for that day. | Nothing to press, so nothing to spam. One per person per date. |
| Setting up doesn't count | A move in the first 24 hours after adding the course is ignored. | That's someone fixing their own section's dates, not news. |
| Catching up doesn't count | A move only counts if both the old and the new day were still ahead when it was made. | Dragging something overdue to tomorrow isn't an extension. |
| Following doesn't count | Pressing "Move mine", or changing the date by hand after seeing the card, isn't a vote. | Otherwise three movers become thirty and nothing could ever cancel it. |
| How many | 2 for a move earlier, 3 for a move later. | Wrong and earlier: you finish early. Wrong and later: you miss it. |
| Keep mine | Each one cancels one mover, until that person moves theirs after all. | People who know better can stop a bad suggestion. |
| Split days | Nothing is suggested unless one day has at least 3 times the movers of every other day together. | Two sections of one prof have different days, and neither is "the" new date. |
| Who is asked | Only someone whose copy is still on the library's day and isn't done, never for labs, and only for a day that's today or later. | Labs are by section. Someone who moved theirs already knows their own date. |
| Never automatic | Nothing moves until "Move mine" is pressed. The card says to check eClass or the prof first. | It's a hint from classmates, not the syllabus. |

Nobody sees who moved anything, only how many.

**A final exam's date.** Most syllabi say the final is "TBA". Once classmates have typed it in, the ones with no final in that course are asked: "3 classmates added the final on Tue, Apr 20. Add it / No thanks", with a line telling them to check Bear Tracks. The rules are the same, with these differences:

| Rule | What it is | Why |
|---|---|---|
| A vote | A final in that course that the person typed in on the calendar. Not one from the library, their own upload, a Canvas import, or a date given to an undated item while reviewing an upload. | Only a typed-in date is someone saying "I looked it up". The rest are copies or guesses. |
| What's an exam | Category "final", unless the name says it's a final project, presentation, paper, lab exam or review (`is_final_exam()`). | Three people with "Final project" on April 10 must never become "the final is on April 10". |
| One final each | Someone with two final exams in the course doesn't count. | We can't tell which is which. |
| This term only | Someone takes part while they have a library date from the last 120 days or later. | The same entry can be shared again next term; last term's students aren't classmates. |
| How many | Always 3. | A wrong final date is the worst mistake this could make. |
| Who is asked | Only someone with no final exam at all in that course. | If they have one, wherever it came from, it's theirs to fix. |
| "Add it" | Adds "Final exam" on that day with no time. | The start time comes from Bear Tracks, which makes them look. |

**The notification.** When a suggestion of either kind first appears for someone with notifications on, they get one push ("CMPUT 174 Assignment 3 may have moved. 3 classmates moved it from Fri, Mar 12 to Fri, Mar 19. Check before you move yours."). It's sent once per suggestion, several at once arrive as one, and tapping it opens the calendar where the card is. It's under the "Deadline reminders" switch.

All of this is in two database functions, `date_suggestions_for()` and `final_suggestions_for()`, in [20261203190000_date_changes.sql](../supabase/migrations/20261203190000_date_changes.sql). The notification ([20261203200000_date_change_notifications.sql](../supabase/migrations/20261203200000_date_change_notifications.sql)) asks the same two functions, so it's never sent for something the calendar wouldn't show. The frontend ([frontend/src/lib/dateChanges.ts](../frontend/src/lib/dateChanges.ts), [DateChangeCard.tsx](../frontend/src/components/DateChangeCard.tsx)) only shows what it returns.

**Setup:** run both migrations **before** deploying the frontend that goes with them, then redeploy the `send-notifications` function. The first one also links the deadlines of people who already used a library entry, where their copy still matches the entry exactly. [supabase/scripts/test_date_changes.sql](../supabase/scripts/test_date_changes.sql) checks every rule above.

## Dates the parser works out in code
Gemini reads the syllabus; everything after that is plain code in [backend/main.py](../backend/main.py) (`finish_parse`), because a wrong date that a student trusts is the worst thing Cohort can do.

- **Which term.** A syllabus can name several ("Fall/Winter 2026-2027", or "adapted from the Fall 2025 outline"). The term is the one most of its dates are already in. A year that's part of a date ("posted December 15, 2026" above "Winter 2027") is not a term.
- **Wrong years.** A date outside the term is moved into it when only one year fits (#128), but never a date that's inside another term the syllabus names, and never into a term that ended more than a month ago.
- **No term and no years.** Gemini is told to use this year. If every date then comes back more than half a year in the past and the text never writes that year, they're next year's (a Winter schedule pasted in December). A date written more than a month away from every deadline, like "Last updated Nov 30, 2026" in a footer, doesn't count as writing the year.
- **Not a day.** "Nov 31" or "TBA" in a date goes to the undated list, where the review popup asks for it. It used to make the whole upload unsaveable.
- **An item Gemini wrote wrong.** One item with a missing date, a category not in the list or a broken repeating rule goes to the undated list without its date, and the rest of the syllabus is kept (`read_reply`). It used to fail the whole upload with a technical error. A reply that isn't readable at all, usually one cut off partway, is refused with "Couldn't read the deadlines this time", because what's before the cut would look like the whole syllabus.
- **Repeating rules.** With nothing to say where a rule stops, it's asked about instead of becoming one deadline with the whole weight. Dates in Reading Week are skipped unless the syllabus lists them (`NO_CLASSES`, updated each term next to `LAST_DAY_OF_CLASSES`).
- **Edmonton time.** Alberta stopped changing its clocks in 2026. The backend always uses the `tzdata` package pinned in `requirements.txt`, never the server's own files, which can be older and an hour off all winter.

`python eval/check_dates.py` (from `backend/`) checks all of this with made-up parser answers, no Gemini key needed. CI runs it. Add a case there whenever one of these rules changes.
