# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Cohort is a UAIS (University of Alberta) student project: upload a syllabus, an AI parses its deadlines onto a calendar, and students can share course syllabi and find study buddies. The repo is public and worked on by a student team; see CONTRIBUTING.md for their workflow.

## Commands

Frontend (React 19 + TypeScript + Vite + Tailwind 4), from `frontend/`:
```bash
npm run dev      # http://localhost:5173
npm run lint     # eslint
npm run build    # tsc -b && vite build; this is also the type check
```

Backend (FastAPI, Python 3.10+), from `backend/` with the venv active:
```bash
pip install -r requirements.txt
uvicorn main:app --reload        # http://127.0.0.1:8000
```

CI (`.github/workflows/ci.yml`) runs `npm run lint`, `npm run build`, `python -c "import main, models"` and `python eval/check_dates.py` (the parser's date rules, checked offline with made-up answers; add a case there when changing them). There is no other unit test runner. Database checks are plain SQL scripts in `supabase/scripts/` (for example `test_unique_deadlines.sql`) that run inside a transaction and roll back.

The app runs without any keys: with no Supabase keys, the frontend skips login in dev, and the backend skips the auth check locally (but refuses when `FRONTEND_URL` is set, which means deployed).

## Architecture

- **frontend/**: deployed on Vercel. Each page is its own file in `src/pages/` (Calendar, Upload, StudyBuddy, Login, and Wrapped, the end-of-term summary, which isn't a tab); `App.tsx` holds the routes and nav. On phones the pages are bottom tabs. Popups and sheets live in `src/components/`.
- **frontend/src/lib/**: all data access and rules, no UI. Pages call these; they don't call Supabase directly. There's one Supabase client, in `lib/supabase.ts`. `lib/planner.ts` holds the calendar sidebar's pure date logic.
- **backend/**: deployed on Render. Its only job is parsing: `POST /parse` and `POST /parse-pdf` send syllabus text to Gemini (`google-genai`) with `ParseResponse`'s JSON schema and validate the reply. It checks the caller's Supabase login token so only logged-in users use the Gemini quota. Everything else (saving, library, study buddy) goes from the frontend straight to Supabase.
- **supabase/migrations/**: the schema, row-level security and Postgres functions. Writes that involve other users (study buddy matching, block/report, the library use count, push subscriptions) go through `SECURITY DEFINER` RPCs instead of direct table access. Migrations are applied by hand in the Supabase SQL Editor, in filename order, so write new ones to be safe to run twice (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP ... IF EXISTS` before `CREATE TRIGGER`/`POLICY`). Each file starts with a comment explaining what it does and why.
- **supabase/functions/send-notifications/**: a Deno Edge Function. A `pg_cron` job (`kick_notifications()`, every minute) calls it with `NOTIFY_SECRET` when something is due. SQL decides what's due (`claim_due_notifications_json` calls `claim_due_notifications`, now defined in `20261206140000_study_conversation_notifications_metrics.sql`). `compose.ts` writes the push copy. There are eight kinds: day-before reminders, the 9am "due today" list (its own switch), the Sunday week summary, study buddy alerts (new matches, messages and group invitations), the exam poll nudge, "your wrapped is ready", the once-a-term "new term, add your courses" and "classmates changed a date". `frontend/public/sw.js` displays the pushes. The [Notifications](docs/how-it-works.md#notifications) section has the initial setup steps, and [Study groups](docs/how-it-works.md#setting-up-study-groups) gives the group deployment order.

## Rules that span files

- **Deadline shape:** `frontend/src/types.ts` and `backend/models.py` must match for parser fields. Change both in the same PR. Saved deadlines also allow `course: null`, `category: "personal"` and `source_text: null` (dates users add themselves), which the parser never returns, so these exist only on the frontend and in the database.
- **Study buddy matching** is `find_study_buddy_in_course()` (newest copy in `20261203120000_rematch_after_unmatch.sql`, renamed in `20261206130000_study_conversation_moderation.sql`). `find_study_buddy()` is only a wrapper that takes the lock blocks and groups use, then calls it. Change matching rules in `find_study_buddy_in_course()`; replacing `find_study_buddy()` with the old body would drop that lock.
- **Study group size** is 6 including the owner, so someone can invite all 5 of their buddies in a course: `study_group_seats()` in `20261206110000_study_group_lifecycle.sql` and `MAX_GROUP_MEMBERS` in `lib/studyBuddy.ts`. Change both together.
- **Personal items:** `course IS NULL` is the only marker of a personal item (`isPersonal()` in `lib/courses.ts`, and the generated `personal` column in SQL). Never store them under a made-up course name. Anything keyed on course must skip them: study buddy, the course library, Next up, "Did you finish?" and the sidebar's Overdue items, the sidebar's study buddy links, the crunch forecast (hell week), the 3-day reminder heads-up, the exam polls ("How ready are you?", "How cooked are you?") and term wrapped's numbers.
- **Hell week** is worked out twice: `makeForecast()` in `lib/planner.ts` for the calendar, and `public.hell_week_for()` in `20261203150000_more_notifications.sql` for the Sunday notification. The guessed weights, the 8 weeks, "twice the usual week" and the minimum of 25 must stay the same in both.
- **On time** (the streak, term wrapped's longest streak and the Sunday "Last week: all 6 on time") is `onTime()` in `lib/rewards.ts` and `public.on_time()` in `20261207100000_rewards.sql`: ticked on or before the due day in Edmonton, an exam you sit whenever it's ticked, and ticks from before `done_at` was recorded count. Change both together.
- **Terms** (Winter January to April, Spring/Summer May to August, Fall September to December) and when term wrapped opens are `termOf()` and `wrappedTerm()` in `lib/wrapped.ts`, and `public.term_of()` and `pending_wrapped()` in the same migration. Likewise `cookedOpensAt()` in `lib/examPoll.ts` and `pending_cooked_asks()` (newest copy in `20261204100000_review_fixes.sql`) decide when an exam's "cooked" poll opens. Change each pair together. `pending_wrapped()`'s newest copy is in that file too.
- **An exam you sit** (it "starts", gets the cooked poll) versus coursework saved as a midterm or final ("Final project", a take-home due at 11:59 PM): one rule in three places, `isSatExam()` in `lib/planner.ts`, `public.is_sat_exam()` in `20261204100000_review_fixes.sql` and `isExam()` in the Edge Function's `compose.ts`. Change all three together.
- **Exam polls** are for midterms, finals, and quizzes only when the quiz looks like one you sit (`isSatQuiz()`: not named "pre-class", "weekly", "practice" and so on, and not due at 10 PM or later) in a course with 5 or fewer quizzes (`QUIZ_POLL_MAX`), so weekly and pre-class quizzes are never asked about. That rule is only in `lib/examPoll.ts`; the database takes an answer for any quiz or exam.
- **U of A dates** (add/drop, reading week, the withdrawal deadline, finals) are a list in `lib/campusDates.ts`, not deadlines: they can't be ticked, moved or deleted and nothing counts them. Add each term's dates before it starts, copied from the U of A Calendar and checked by a person. Never guess one.
- **Classmate date changes** ("3 classmates moved this, move mine?"): every rule is in `date_suggestions_for()` (dates classmates moved) and `final_suggestions_for()` (a final exam date classmates typed in) (newest copies in `20261204100000_review_fixes.sql`) and nowhere else; the frontend and the notification only show what they return. A wrong suggestion is worse than none, so when changing it, err toward saying nothing, never move a date without the person pressing "Move mine", and add a case to `test_date_changes.sql`. Only deadlines saved by "Use" from the library are linked (`deadline_links`); never link uploads, Canvas imports or typed-in dates. A final only counts as a vote when it was typed in on the calendar (`source_text IS NULL`), never from an upload or Canvas.
- **Chat messages** (replies and the chat features after them, in pair chats and groups): the migrations ask "can this person read this message?" and let `study_messages`' read policy answer (active membership, and only messages after the latest join; see **Study buddy privacy**), and the frontend names a chat only by its conversation id (`ChatKey`). Keep it that way, so who can see what stays decided in one place.
- **Asking for notifications:** Cohort asks twice, ever: once after the first upload is saved and once after the first study buddy search (`wasAsked()` in `lib/notifications.ts`). Don't add more asks.
- **Course names** are stored normalized ("cmput  174" and "cmput174" → "CMPUT 174"). `normalizeCourse()` in `lib/courses.ts` and `public.normalize_course()` in `20261127120000_course_code_spacing.sql` (used by every course CHECK) must stay the same rule, and so must `normalize_course()` in `backend/eval/run_eval.py`, which the parser eval compares courses with.
- **Course colors** are saved per user in `course_colors` as a position in `PALETTE` (`lib/courseColors.ts`), never a hex value. The table's CHECK (0 to 11) must match the palette's length. Personal items are always `PERSONAL_COLOR` and have no row.
- **Edmonton time:** Alberta stopped changing its clocks in 2026, so Edmonton is UTC-6 all year. Never hardcode an offset. The backend pins `tzdata` in `requirements.txt` and uses only that (`zoneinfo.reset_tzpath` in `main.py`), because a server's own time zone files can be older.
- **Dates** are `YYYY-MM-DD` strings. Day arithmetic uses whole UTC days (see `lib/planner.ts`). Server-side "today", reminders and quiet hours use Edmonton time. A deadline's optional `time` (`HH:MM`, Edmonton wall-clock: due time, or an exam's start time) sits next to `date`; it orders items within a day and is shown, but day logic never uses it, and null means unknown, not 11:59 PM. The one thing it does decide is when notifications go out: a timed deadline is reminded 24 hours before, and an exam's poll opens 3 hours after it starts.
- **Study buddy privacy.** Show first names only. Group invitations expose invitation details only. Group message access requires active membership and is limited to messages sent after the member's latest join. Enforce that boundary on direct reads, Realtime, previews, unread counts and submitted report context. Reports preserve a bounded snapshot for the moderation team. Bio access requires an active pair match. Pushes say which course, plus the first name for a pair chat or an invitation, never message text or a group's name (owners type those, and they show on a lock screen).
- **Privacy:** The shared library never shows who uploaded something or who reported a mistake, not even as an id: the app can't read `uploaded_by` or `reported_by` (`20261204110000_library_privacy.sql`), so ask `my_library_entries()` / `library_reports()` instead. Classmate date changes show how many moved a date (2 or more), never who. The exam poll only shows totals, and only from 5 answers. Term wrapped's shared picture has numbers only, never course names.
- **Styling:** colors and sizes are CSS variables in `src/index.css`, used through Tailwind (`text-ink-2`, `bg-subtle`, `border-border`, `text-accent`) or the shared classes (`.btn`, `.input`, `.panel`, ...). Don't add raw hex colors in components.

## Conventions

- Branches: `feat/short-name` or `fix/short-name`. PRs are squash-merged into `main` and say `Closes #<issue>`.
- Python packages: add only the new package to `requirements.txt`, pinned by hand. Never `pip freeze >`.
- Comments and user-facing text are plain English and explain why, often naming the issue number (`#67`). Follow that style.
- Anything that needs manual setup on Supabase or Vercel (running a migration, redeploying a function, new secrets or env vars) goes in `docs/how-it-works.md` and in the PR description. The README is the public pitch; local setup is in `docs/setup.md`.
