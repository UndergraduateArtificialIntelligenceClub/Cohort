<div align="center">

<img src="frontend/public/icon-192.png" alt="Cohort logo" width="72" />

# Cohort

**Every deadline from your syllabi, on one calendar.**

Upload a syllabus. AI finds the deadlines. You check them, and your term is planned.

[**Open Cohort**](https://mycohort.ca) · [Take the tour](https://cohort-landing-pg.vercel.app/) · [How it works](docs/how-it-works.md) · [Contribute](CONTRIBUTING.md)

[![CI](https://github.com/UndergraduateArtificialIntelligenceClub/Cohort/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/UndergraduateArtificialIntelligenceClub/Cohort/actions/workflows/ci.yml)

<img src="docs/images/calendar.png" alt="Cohort's calendar with color-coded courses and the heaviest week ahead highlighted" width="900" />

</div>

## The problem
Every term starts with a stack of syllabi. The dates are buried in PDFs, every course formats them differently, and everyone in the class copies the same ones out by hand. Miss one and it costs you marks.

Cohort reads the syllabus for you, warns you about the rough weeks, and connects you with people taking the same course. It's live for University of Alberta students.

## What it does
- **Reads your syllabus.** Drop in a PDF, a Word document or any text file, or paste the text. Cohort finds assignments, labs, quizzes and exams, with their weights and times. You can also import due dates from Canvas.
- **You have the last word.** Nothing is saved until you've reviewed it. Graded items with no date are flagged so you can add one, and each saved deadline shows the syllabus sentence it came from.
- **Spots hell week early.** Cohort looks at what's due and how much it's worth, and points out your heaviest week ahead.
- **Shares the work.** Someone in your class already uploaded the syllabus? Use theirs from the course library. Nobody sees who shared it.
- **Finds you a study buddy.** Get paired with a classmate in the same course and chat in the app. They see your first name, never your email.
- **Reminds you.** Push notifications the day before something is due, 3 days ahead for exams and big assignments, and a summary of your week every Sunday.

<div align="center">
<table>
  <tr>
    <td><img src="docs/images/study-buddy.png" alt="Study buddy chats grouped by course" width="620" /></td>
    <td><img src="docs/images/phone.png" alt="Cohort on a phone, showing hell week and what's next" width="200" /></td>
  </tr>
  <tr>
    <td align="center">Study buddy</td>
    <td align="center">On your phone</td>
  </tr>
</table>
<sub>Screenshots use sample data.</sub>
</div>

## How it works
```mermaid
flowchart LR
    student([Student]) --> app["React app<br/>Vercel"]
    app -->|syllabus or Canvas link| api["FastAPI<br/>Render"]
    api -->|text + JSON schema| gemini["Google Gemini"]
    gemini -->|structured deadlines| api
    api -->|checked reply| app
    app <-->|"login, calendar, library, chat"| db[("Supabase<br/>Postgres")]
    db -->|"pg_cron, every minute"| push["Edge Function"]
    push -->|web push| student
```

A few decisions we're proud of:
- **The AI has to show its work.** Gemini gets a strict JSON schema, the backend validates every reply, and each deadline carries the syllabus sentence it came from. The student confirms the list before anything is saved.
- **Privacy is enforced in the database.** Row-level security controls who can read and write each row. Matching, blocking and reporting go through Postgres functions instead of direct table access.
- **Syllabi aren't stored.** We don't keep the file or its full text, only the deadlines you save and the sentence each one came from.
- **Notifications don't leak.** They say who and which course, never what the message said.

## Built with
| | |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS 4, FullCalendar |
| **Backend** | Python, FastAPI, Pydantic |
| **AI** | Google Gemini with structured output |
| **Data** | Supabase: Postgres, Auth, Realtime, Edge Functions |
| **Hosting** | Vercel and Render |

## Run it locally
The app starts without any keys, so you can look around right away. You need Node 22.22+ and Python 3.10+.

```bash
git clone https://github.com/UndergraduateArtificialIntelligenceClub/Cohort
cd Cohort/frontend
npm install
npm run dev        # http://localhost:5173
```

That's the frontend only. For the backend, env files and keys, follow **[docs/setup.md](docs/setup.md)**.

## Docs
| | |
|---|---|
| [Setup](docs/setup.md) | Get the whole app running. New teammates start here |
| [How Cohort works](docs/how-it-works.md) | Each feature in detail, and its setup: [data shape](docs/how-it-works.md#data-shape), [parser eval](docs/how-it-works.md#parser-eval), [launch metrics](docs/how-it-works.md#launch-metrics), [notifications](docs/how-it-works.md#notifications) and more |
| [Contributing](CONTRIBUTING.md) | Branches, pull requests and team rules |

## Team
Made by students at **UAIS**, a student club at the University of Alberta.

**Matthew Wang** (project lead) · Wasi Abbas · Mark Liu · Omer Abdelwahab · Kyle · Ruba Abbasi · Alice Yin · Namish Moduga · Aryan Patel · Abdel Abdelwaly

Questions or feedback? Email [hello@mycohort.ca](mailto:hello@mycohort.ca).

<div align="center">

**[Plan your term at mycohort.ca](https://mycohort.ca)**

[Terms](https://mycohort.ca/terms) · [Privacy](https://mycohort.ca/privacy)

</div>
