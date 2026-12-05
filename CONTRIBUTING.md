# How we work

First time here? Get the app running with [docs/setup.md](docs/setup.md), then come back.

## The flow
1. Pick an open issue and assign yourself to it (right sidebar → Assignees) before you start, so two people don't take the same one.
2. Start from the latest main:
   ```bash
   git checkout main
   git pull
   ```
3. Make a branch named after the work:
   ```bash
   git checkout -b feat/short-name     # new feature
   git checkout -b fix/short-name      # bug fix
   ```
4. Commit small and often. Check `git status` first so you only add what you meant to:
   ```bash
   git status
   git add .
   git commit -m "Add syllabus upload button"
   ```
5. Push your branch:
   ```bash
   git push -u origin feat/short-name
   ```
6. On GitHub, open a pull request into `main`. Write `Closes #<issue number>` in the description.
7. Get 1 approval and fix any comments. Anyone on the team can review, so ask your pair partner first.
8. Click **Squash and merge**. The branch deletes itself.
9. Go back to main and pull:
   ```bash
   git checkout main
   git pull
   ```

## If main changed while you were working
If GitHub says your branch is out of date or has conflicts:
```bash
git checkout main
git pull
git checkout feat/short-name
git merge main
```
Fix any conflicts, commit, and push again. Stuck? Ask in the team chat.

## After you pull
If someone added packages, install them or the app won't start. From the `Cohort` folder:
```bash
cd backend
pip install -r requirements.txt    # with your venv active
cd ../frontend
npm install
```

## Rules
- Never commit `.env` files or API keys. This repo is public.
- One pull request per issue. Keep them small.
- Run the app locally before opening a pull request.
- Building or changing a screen? Use the components in `frontend/src/components/ui`. [docs/ui.md](docs/ui.md) shows each one with an example.
- Installed a Python package? Add just that package to `requirements.txt` by hand, pinned to the version you installed (e.g. `pypdf==6.1.0`; `pip show pypdf` tells you the version). Don't run `pip freeze > requirements.txt`, it rewrites the whole file and causes merge conflicts.
- Installed an npm package? `package.json` updates on its own. Commit it and `package-lock.json`.
- Conflict in `package-lock.json`? Don't fix it by hand. Take main's version with `git checkout main -- package-lock.json`, run `npm install`, then commit.
- Building a page? Each page has its own file in `frontend/src/pages/`. Work in your page's file and only touch `App.tsx` to add a new route.
- Stuck for more than 30 minutes? Ask in the team chat.
