# Scratch Python Studio Monorepo

Scratch-like visual programming tools with Python export in two app flavors:

- `apps/python-studio`: original Tkinter implementation.
- `apps/electron-studio`: modern Electron implementation with animated UI and multi-level campaign gameplay.

## Project Layout

```text
.
├─ apps/
│  ├─ electron-studio/
│  └─ python-studio/
├─ backup/
└─ README.md
```

## Run: Electron App

```bash
cd apps/electron-studio
npm install
npm start
```

## Run: Python App

```bash
python apps/python-studio/scratch_python_studio.py
```

## Game Highlights (Electron)

- Multi-level campaign with ascending difficulty.
- Player is controlled by a user-editable **player script**.
- Enemy behavior comes from an editable enemy template script and scales by level.
- Sandbox + Editor modes still support JSON project workflows and Python script export.

## Local Backups

Snapshots are kept under `backup/` for local rollback and are excluded from Git.

## Publish To GitHub

```bash
git init -b main
git add .
git commit -m "Initial project structure"
git remote add origin https://github.com/<your-user>/<your-repo>.git
git push -u origin main
```
