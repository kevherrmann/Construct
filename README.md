# CONSTRUCT

**A home for Claude Code on your own computer: chat, a room where you watch the
assistant work, tickets, documents, memory, calendar and mail in one place.**

https://github.com/user-attachments/assets/4e1f0deb-1352-4ca2-ac0e-5cf4d1e08d1f

<p align="center">
  <img src="docs/screenshots/chat.webp" width="49%" alt="Chat: the assistant writes files, commits and offers the next steps as buttons">
  <img src="docs/screenshots/room.webp" width="49%" alt="The Construct room: the assistant at the workbench, its reply in a speech bubble">
</p>
<p align="center">
  <img src="docs/screenshots/tickets.webp" width="49%" alt="Ticket board: every commit of the assistant becomes a card">
  <img src="docs/screenshots/documents.webp" width="49%" alt="Documents: a paper archive with text recognition, sorted by sender and year">
</p>
<p align="center">
  <img src="docs/screenshots/memory.webp" width="49%" alt="Memory: what the assistant has remembered, as a web of linked notes">
  <img src="docs/screenshots/calendar.webp" width="49%" alt="Calendar shared with the assistant and the Telegram bot">
</p>

## Quick start

```bash
git clone https://github.com/kevherrmann/Construct.git construct
cd construct
./start.sh          # Windows: start.bat, macOS Finder: start-mac.command
```

The first start sets everything up by itself (a minute or two). You need
Python 3.10+, git and [Claude Code](https://docs.claude.com/en/docs/claude-code)
signed in to your Claude account. **No API key needed:** CONSTRUCT runs
`claude -p` and uses your existing subscription.

## What it is

CONSTRUCT is the place, **Cody** is the assistant who lives in it (rename it and give it
another character whenever you like). A FastAPI backend and a React frontend that open in their own
window or any browser tab. Everything stays on your machine.

```
Browser / app window ──SSE──► FastAPI (app.py) ──► claude -p     ──► Claude subscription
                                        │          └─► hermes acp  ──► OpenAI / Gemini / DeepSeek / Ollama
                                        └─ reads ~/.claude/projects/*.jsonl (existing sessions)
```

## Features

**Chat**
- Streams replies live with every tool call, continues any existing Claude Code
  session, lets you edit and resend a message (the session branches there).
- Model, effort and permission mode per chat. Queue a message, or send it into a
  running turn (Ctrl+Enter).
- **Building blocks:** the assistant can answer with buttons, event cards,
  forms, charts and checklists instead of plain text.
- Any file as attachment (images normalized, PDFs and office files get a text
  extract), voice input, read-aloud (Gemini or an optional local voice), image
  generation via fal.ai.

**The room**
- A second view (◧ ROOM): the white loading room from the film. You see the
  assistant read, think and type at the workbench. Every object is a real
  function: shelf = project folder, cabinet = sessions, workbench = changed
  files, pegboard = skills, wall = usage limits.

**Organize**
- **Tickets:** a kanban board fed by git. Every commit of the assistant becomes
  a card and moves to Done once it is pushed. `T-12` in a commit goes to card 12.
- **Documents:** scan or upload letters, text recognition (OCRmyPDF), an inbox
  that suggests title, date, sender and tags, full-text search, signing, backup.
  Plain PDFs in `dokumente/dateien/YEAR/SENDER/`.
- **Memory:** everything the assistant remembered, as a web of linked notes
  like Obsidian's graph view. View only.
- **Calendar and e-mail:** events shared with the assistant (`cal.py`); IMAP/SMTP
  for GMX, Gmail, Outlook and your own domain, with local categories. Optionally
  shows a [second calendar](#external-calendar-view-only) read-only, in one browser only.
- **Skills and MCP:** browse global and project skills, see your MCP servers.

**Beyond the chat**
- **Telegram (optional):** talk to the assistant by text or voice, morning
  overview, a ping before events, scheduled tasks from calendar entries.
- **Team mode (optional):** a company of AI employees that pass jobs between
  each other and write into the same chat. Off by default.
- **Other models:** ChatGPT, Gemini, DeepSeek and local **Ollama** models through
  [Hermes Agent](https://hermes-agent.nousresearch.com), with the same tools.
- **Persona:** `SOUL.md` (character) and `USER.md` (what it knows about you),
  editable in the UI and kept out of git.
- **Look:** eight color themes, six bundled fonts, English and German. No WebGL,
  runs fine with software rendering.

Chat, Calendar and Memory are on at first. Switch on the other tiles under
⚙ Settings → General.
Changes per version: [CHANGELOG.md](CHANGELOG.md).

## Requirements

- **Python 3.10+**
- **git** (for installation and self-update)
- **[Claude Code](https://docs.claude.com/en/docs/claude-code)** (`claude` on your `PATH`), signed in to your Claude account.
  Without it, CONSTRUCT still starts, but only Hermes-backed providers work.
- **Optional:** [Hermes Agent](https://hermes-agent.nousresearch.com) for
  non-Claude models (you can install it from the settings panel) and Ollama.
- **Optional:** a Gemini API key for read-aloud and voice input: free at
  [aistudio.google.com/apikey](https://aistudio.google.com/apikey). The same key
  also unlocks the Gemini models.
- **Own window (optional):** a Chromium-based browser (Chrome, Edge, Brave,
  Chromium, Vivaldi or Opera). Windows always has Edge. Without one, CONSTRUCT
  opens as a tab in your default browser.

## Installation

See [Quick start](#quick-start). The first start creates a virtual environment
and installs the dependencies (needs internet once). After that CONSTRUCT runs
offline and checks for fast-forward updates at startup. Everything stays in
your user account; no root or admin rights needed.

**Linux:** `scripts/linux/install-desktop.sh` adds CONSTRUCT to the application
menu (remove it again with `--remove`).

**macOS:** if Gatekeeper blocks the scripts ("cannot be opened"), clear the
download quarantine once in the folder:

```bash
xattr -dr com.apple.quarantine .
chmod +x start.sh start-mac.command
```

**Windows:** sign in to Claude Code once in a terminal (`claude`). The web login
needs a pseudo-terminal, which Windows doesn't provide.

**Manual (server only):**

```bash
python3 -m pip install -r requirements.txt
python3 -m uvicorn app:app --host 127.0.0.1 --port 8765
```

## Running

| Command | Effect |
|---|---|
| `./start.sh` | Server plus its own window (falls back to a browser tab) |
| `./start.sh --web` | Server only, at http://127.0.0.1:8765 |
| `./start.sh --update` | Reinstall Python dependencies |
| `start.bat [--web\|--update]` | The same on Windows |
| `start-mac.command` | Double-click launcher for macOS Finder |

On the first run, `start.sh` creates a virtual environment named after the
platform and Python version, for example `.venv-Linux-x86_64-py3.12`. This lets
one folder be shared between machines. Dependencies are reinstalled only when
the requirements file changes. If CONSTRUCT is already running on the port, only
the window opens. If that instance is older than the code on disk and was
started from the same folder, it is restarted.

**The window.** CONSTRUCT looks for a Chromium-based browser, your default
browser first, and opens the interface in its app mode: a window without tabs
or address bar, with its own taskbar entry. It uses a separate browser profile
(`.fenster/`), so it never ends up between your other tabs. Links from the chat
open in your default browser. Closing the window does not stop the server, so
the Telegram bot and scheduled tasks keep running; starting CONSTRUCT again just
opens the window. To quit, use ⏻ at the top right (or Settings → System). Without a Chromium-based browser you get a normal tab. You can
also install CONSTRUCT from Chrome or Edge ("Install" in the address bar).

If something is stuck: `./start.sh --web` runs the server without a window
(http://127.0.0.1:8765), and `MATRIX_PORT=8766 ./start.sh` uses another port.

## Configuration

Open the settings with **⚙** in the UI. They are saved to `settings.json`, which
you can also edit by hand. CONSTRUCT validates the file when it reads it and
when it writes it.

| Key | Values / default |
|---|---|
| `lang` | `"en"` (default) or `"de"` |
| `theme` | `matrix`, `bernstein`, `eis`, `space`, `asche`, `blut`, `papier`, `nebel` |
| `font` | `""` (automatic: Inter), `share-tech-mono`, `jetbrains-mono`, `ibm-plex-mono`, `space-grotesk`, `exo-2`, `inter` |
| `names` | `{"user": "", "assistant": "Cody"}` |
| `avatars` | `{"user": "", "assistant": ""}`: uploaded image paths |
| `tiles` | `skills`, `kalender`, `mail`, `mcp`, `tickets`, `dokumente`, `gedaechtnis` (on/off; the chat tile is always shown) |
| `background` | `{"mode": "matrix" \| "image" \| "plain", "image": "", "dim": 60}` |
| `tts` | `{"auto": false, "engine": "gemini" \| "lokal", "model": "gemini-3.8-flash-lite-tts", "voice": {"de": …, "en": …}, "style": {"de": "", "en": ""}, "probe": {"de": "", "en": ""}}` (`probe`: uploaded voice sample for the local voice) |
| `hermes` | `{"home": ""}`: empty means `~/.hermes` |
| `updates` | `{"auto": true, "interval_h": 6, "construct": true}` |

### Environment variables

| Variable | Purpose |
|---|---|
| `MATRIX_HOST`, `MATRIX_PORT` | Bind address (default `127.0.0.1:8765`) |
| `MATRIX_USER`, `MATRIX_PASS` | Enable HTTP Basic Auth when `MATRIX_PASS` is set (default user `Cody`) |
| `CONSTRUCT_ORIGINS` | Extra addresses the server answers on, comma-separated (e.g. `https://cody.example.org`). Without `MATRIX_PASS` it only answers on `localhost`/`127.0.0.1`/`[::1]` and `MATRIX_HOST` |
| `CODY_WORKSPACE` | Root folder for the folder picker, skills and file access (default `~/projects` or `~/Projekte`, then `$HOME`) |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude token (the web-login token takes precedence) |
| `CONSTRUCT_NO_UPDATE` | Skip the CONSTRUCT self-update |
| `CONSTRUCT_USER`, `CONSTRUCT_ASSISTANT` | Override display names |
| `HERMES_HOME`, `HERMES_IDLE_TIMEOUT` | Hermes data directory and idle timeout |
| `CONSTRUCT_TTS_VENV`, `CONSTRUCT_TTS_PORT`, `CONSTRUCT_TTS_IDLE_MIN` | Local voice: its virtual environment (default `.venv-tts` in the project folder), port (8791), idle shutdown in minutes (10) |
| `TELEGRAM_TOKEN`, `CODY_CHAT_ID` | Override the Telegram settings, e.g. on a headless server (`python3 telegram_bot.py` runs the bot on its own) |
| `CODY_NOTIFY_MIN_SECS` | Minimum run length before a Telegram notification is sent (90) |
| `CODY_WHISPER_MODEL` | faster-whisper model for Telegram voice messages (`small`) |
| `CONSTRUCT_BROWSER` | Browser for the window, e.g. `/usr/bin/chromium` (must be Chromium-based) |
| `CONSTRUCT_FENSTER` | `0` = always open a normal browser tab instead of a window |
| `CONSTRUCT_TEAM` | `1` = force team mode on (used by the test bench, which runs its own server) |
| `CONSTRUCT_FIRMA_DIR` | Move the company folder (default `firma/`); a moved company brings its own `USER.md` |
| `CONSTRUCT_TEAM_PARALLEL` | How many employee turns run at once (default 2, at most 4) |

### User data

The following files belong to your installation. They are listed in
`.gitignore`, and updates never touch them:

- **Secrets:** `.llm-config.json` (provider keys), `.mail-accounts.json`,
  `.oauth-token`, `.telegram.json` (bot token), `.env`
- **Personal data:** `settings.json`, `SOUL.md` (created from
  `SOUL.default.md`), `USER.md`, `events.json`, `mail_meta.json`,
  `mail_attach/`, `uploads/`, `llm_sessions/`, `sessions_meta.json`,
  `telegram_state.json`, `tasks_state.json`, `construct.sqlite3`, `tickets/` (the ticket board)
- **The company (team mode):** `firma/`: `agents/`, `auftraege/`, `anleitungen/`, and optional
  overrides of the rules (`HAUSSTIL.md`, `PROTOCOL.md`, `GESTALTUNG.md`, `MODELS.md`)
- **Caches:** `.models-dev-cache.json`, `.update-stamp`, `.venv-*/`, `.fenster/` (browser profile of the window)

**Local state and upgrades:** Back up the installation before updating. Stop older
server processes first. Session names and archive flags are imported from
`sessions_meta.json` on first use; the scheduler imports `tasks_state.json` when
it first claims a due task. Each import is atomic and independent. If a file is
invalid, repair it and retry. The original files are kept, but **not** updated
or reimported after a successful import. For backups, include `construct.sqlite3`
with the server stopped, or use SQLite's backup API. Do not copy just the main
database file while the server is running. Restoring only the old JSON snapshots
can lose recent names or cause scheduled tasks to run twice. Calendar entries
remain in `events.json` so other clients can continue reading and writing them.

Claude Code sessions stay where Claude Code keeps them (`~/.claude/projects`).

Attachments in `uploads/` are deleted together with the chat they belong to.
Attachments that no chat mentions anymore (Telegram files, uploads that were
never sent) are cleaned up after 7 days. An image used as background in the
settings is kept.

### External calendar (view only)

Off by default. Under ⚙ Settings → General → External calendar, one browser can
be paired with another application's calendar, e.g. a personal assistant running
on the same machine. Its events then show up next to your own (start page, room
clock, calendar grid and day view), marked with the source's name. They cannot
be edited, deleted or turned into tasks here. With the calendar tile off,
nothing is fetched.

Privacy by design: the address, the device key, the events and a cache of the
last fetch live only in that browser's `localStorage`
(`construct.externalCalendar.v1`, `construct.externalCalendar.cache.v1`). The
browser talks to the source directly. Nothing goes to the CONSTRUCT server,
`settings.json`, the chat or the model, and other browsers or phones using the
same instance see nothing.

Any source can take part if it implements this small HTTP protocol (JSON, no
cookies):

| Request | Answer |
|---|---|
| `POST {base}/api/termine/anzeige/koppeln` with `{"code": "123456", "name": "CONSTRUCT"}` | `{"schluessel": "<device key>", "quelle": "<name>"}`; errors 400/403/429 as `{"error": "<message>"}` |
| `GET {base}/api/termine/anzeige?ab=YYYY-MM-DD&tage=N` (N ≤ 400), header `X-Geraet: <device key>` | `{"quelle", "stand", "vorkommen": [{"schluessel", "datum", "zeit", "titel", "ganztaegig", "jaehrlich"}]}`; 401 = pairing revoked |
| `POST {base}/api/termine/anzeige/entkoppeln`, header `X-Geraet` | 200 (errors are ignored, the browser forgets the pairing anyway) |

The source shows the 6-digit code (valid for 10 minutes) in its own interface.
`zeit` is `HH:MM` or empty for all-day events. Yearly events are sent as one
occurrence per year; CONSTRUCT does not repeat them itself. The source must
allow CORS from CONSTRUCT's origin (`http://127.0.0.1:8765`,
`http://localhost:8765`) with the headers `X-Geraet` and `Content-Type`.
CONSTRUCT fetches every 5 minutes and when the window gets focus. If the source
is unreachable, the cached events stay visible with the time of the last fetch.

## Checking a backup before updating

A Git checkout is not a conversation backup. Stop writers first, including agents
and background jobs. Keep an access-controlled copy of the complete local data
and the matching agent profiles. For session recovery this includes
`construct.sqlite3` (titles and archive flags), any legacy `sessions_meta.json`,
`uploads/` with sidecar files, `llm_sessions/`, the Claude projects directory
and the selected Hermes profile. Use SQLite backup tooling or a consistent
stopped snapshot including outstanding journals. Never commit private data.

Restore into a separate empty environment first, with its own home, profiles,
application data and no live agent connections. Verify database integrity,
then compare session IDs, titles, archived flags, message text and attachment
contents against the snapshot. Do not overwrite a working installation as a test.

## Updating

CONSTRUCT updates itself automatically. On every start, `selfupdate.py` fetches
from GitHub and fast-forwards. Unrelated local edits are preserved. The update
is skipped if local changes conflict with incoming files, the branches have
diverged, or the remote is unavailable. If an update is
applied, the launcher restarts itself. To turn this off, set
`"updates": {"construct": false}` or `CONSTRUCT_NO_UPDATE=1`.

Claude Code and Hermes are updated in the background at most every
`interval_h` hours. You can also update them manually in the settings panel.

To update by hand, run `git pull --ff-only`, then `./start.sh --update`.

## Security

- CONSTRUCT binds to **127.0.0.1** by default and has **no login** unless you
  set `MATRIX_PASS`. Then every request needs HTTP Basic Auth, WebSockets
  (voice input) included, and those also only accept connections from
  CONSTRUCT's own page.
- The default permission mode is `bypassPermissions`. **In that mode, Claude
  runs tools and shell commands without asking.** Never expose CONSTRUCT to a
  network without authentication. Put it behind a password or a reverse proxy
  with TLS.
- Claude Code keeps its own sign-in (`~/.claude`, on macOS the keychain). A
  `.oauth-token` from older versions is only used while there is no account
  sign-in, and is deleted on the next web login. API keys and mail
  credentials are stored in `.llm-config.json` and `.mail-accounts.json` with
  mode 600. All of them are gitignored.
- File serving (`/api/file`) is limited to the workspace and refuses dotfiles.
  Skill viewing is limited to the workspace and `~/.claude/skills`.

## Project layout

| File | Purpose |
|---|---|
| `app.py` | Entry point: assembles the FastAPI app (middleware, static files, routers, start/stop) |
| `server/core.py` | Shared basics: paths, workspace, version, persona, `claude` CLI invocation, SSE helpers |
| `server/routes/` | HTTP API, one module per area: `auth`, `files`, `providers`, `system`, `calendar`, `mail`, `sessions`, `chat`, `ui`, `tickets`, `dokumente`, `gedaechtnis`, `team` |
| `server/runs.py`, `server/hermes_runs.py` | Detached chat runs (claude CLI / Hermes): start, stream, inject, background tasks |
| `server/sessions.py` | Claude Code sessions on disk: metadata, transcripts, filters |
| `server/tickets.py`, `tickets.py` | Ticket board: cards, commits, columns, push check; CLI for the assistant |
| `server/dokumente/`, `doku.py` | Documents: scanning, text recognition, filing, search, backup; CLI for the assistant |
| `server/routes/gedaechtnis.py` | Memory: reads the notes and their links for the graph |
| `server/team/`, `team_mcp.py` | Team mode: staff files, jobs, brakes, dispatcher, the company bus (MCP server) |
| `scripts/pruefstand.py` | Test bench for the company: fixed jobs, measured results, comparison with the last run |
| `server/scheduler.py` | Scheduled tasks from calendar events |
| `tests/` | Backend tests (`pip install -r requirements-dev.txt && pytest`) |
| `frontend/` | Web interface: React 19 + TypeScript + Vite: see [`frontend/README.md`](frontend/README.md) |
| `static/app/` | Built interface, committed so installs and updates need no Node.js |
| `server/config.py` | `settings.json` and persona files |
| `server/llm.py`, `server/hermes.py` | Providers and models: API keys, model lists, Ollama; Hermes Agent (ACP) for non-Claude models |
| `server/mail.py` | IMAP/SMTP mail, Outlook OAuth2 |
| `server/telegram_bot.py` | Telegram bot, reminders and notifications (configured in ⚙ Settings) |
| `server/gemini.py` | Shared Gemini API client (key, errors) |
| `server/tts.py` | Read-aloud via Gemini TTS, voice catalog; splits text into chunks for the local voice |
| `server/tts_lokal.py`, `server/tts_lokal_worker.py` | Local voice: install on demand, start/stop with VRAM check and idle shutdown; the worker runs Chatterbox in its own venv |
| `server/images.py`, `bild.py` | Image generation via fal.ai; `bild.py` is the CLI Cody uses |
| `server/auto_modell.py` | Experimental automatic model choice, shadow mode only (off by default, see `scripts/auto_auswertung.py`) |
| `server/stt.py` | Voice input: relays the microphone stream to Gemini 3.5 Transcribe Live |
| `server/updates.py` | Background updates for Claude Code and Hermes |
| `server/attach.py` | Image normalization and PDF text extraction |
| `desktop.py` | Starts the server and opens the window (browser app mode, falls back to a tab) |
| `cal.py` | Calendar store: also a command-line tool Cody calls (`python3 cal.py`) |
| `selfupdate.py` | Git fast-forward self-update at startup (runs before the virtual environment, standard library only) |
| `start.sh`, `start.bat`, `start-mac.command` | Launchers |
| `scripts/linux/` | Optional Linux helper: application menu entry |
| `SOUL.default.md`, `SOUL.default.en.md` | Default persona templates |

## Frontend development

The interface lives in `frontend/` (React 19, TypeScript, Vite). The built
files in `static/app/` are committed on purpose: installing and updating
CONSTRUCT (`git pull`) must not require Node.js. Only if you work on the
frontend do you need **Node.js 20+**:

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173: talks to CONSTRUCT on :8765
npm run check    # types, lint, format, tests, build
```

Commit the rebuilt `static/app/` together with your source changes: CI
fails if it is out of date. Conventions: [`frontend/README.md`](frontend/README.md).

## Backend development

`app.py` only assembles the FastAPI app; the logic lives in `server/` (routes in
`server/routes/`, one module per area). Run the checks CI runs:

```bash
pip install -r requirements-dev.txt
python -m pyflakes app.py desktop.py cal.py selfupdate.py server tests
python -m pytest -q
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout, the checks CI
runs and what a change needs. Changes per version: [CHANGELOG.md](CHANGELOG.md).

## License

MIT: see [LICENSE](LICENSE). Bundled third-party packages and fonts:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

