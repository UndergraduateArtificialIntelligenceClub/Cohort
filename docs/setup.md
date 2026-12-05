# Setup

New to the team? Start here, then read [CONTRIBUTING.md](../CONTRIBUTING.md) before your first pull request. How each feature works, and the setup each one needs on Supabase, is in [how-it-works.md](how-it-works.md).

You need Node 22.22 or newer (check with `node -v`), Python 3.10 or newer, and git. An older Node 22 stops `npm install` with an "Unsupported engine" error; update Node and run it again.

## 1. Clone
```bash
git clone https://github.com/UndergraduateArtificialIntelligenceClub/Cohort
cd Cohort
```
Already use SSH with GitHub? Clone with `git@github.com:UndergraduateArtificialIntelligenceClub/Cohort` instead.

## 2. Env files
Copy the two example files. The copies are where your keys go, and git ignores them so they never get committed.
```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```
- `GEMINI_API_KEY` (backend): make your own free key at [Google AI Studio](https://aistudio.google.com/apikey). Only needed for parsing work.
- `SUPABASE_*` (both files): ask the project lead on Discord. They're in Supabase under Project Settings → API. Only needed for database and login work.
- Never paste keys into code, issues, PRs or public channels. This repo is public.

The app runs without any keys filled in. You only need the ones for the issue you're working on.

## 3. Backend (terminal 1)
```bash
cd backend
python3 -m venv venv              # Windows: python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload
```

## 4. Frontend (terminal 2)
```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 for the app and http://127.0.0.1:8000 for the backend. If the app loads and the backend says "Backend is alive", you're set up.

## Next time you work on it
You only need to create the venv and install once. After that:
```bash
cd backend
source venv/bin/activate          # Windows: venv\Scripts\activate
uvicorn main:app --reload
```
and in a second terminal:
```bash
cd frontend
npm run dev
```
