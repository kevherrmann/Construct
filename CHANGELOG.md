# Changelog

All notable changes to CONSTRUCT. Versions follow [semantic versioning](https://semver.org).

## 8.26.1 (2026-12-27)

### Fixed
- CONSTRUCT now waits for Hermes to finish preparing a summary in memory, even when no database lock is visible. It checks the session again before requesting a reply from saved tool results. If completion cannot be verified, it stops without resending the original task.

## 8.26.0 (2026-12-27)

### Changed
- Claude Code aliases are labeled separately from fixed model IDs. The model selected when queuing a message stays with that message until dispatch.
- If Hermes rejects an explicit model selection, CONSTRUCT stops before sending the prompt instead of falling back silently.

### Fixed
- If Hermes pauses a reply during context compression, CONSTRUCT waits for the session lock to clear and requests one report from saved tool results without resending the original task. A changed conversation or an unverified result stops recovery.
- Session deletion accepts long Hermes IDs and underscores. It checks the exact target, active runs and the result. Failed actions are visible and failed batch entries remain selected.
- Selecting a session again after a history load error retries the request. Confirmed deletions clear the cached conversation.
- Quota request failures no longer present cached usage as current. An attachment cleanup pass now keeps candidates when a reference file cannot be read due to a permission or I/O error.

## 8.25.1 (2026-12-17)

### Fixed
- Switching a conversation to another model (Claude Code, Hermes, external chat models) always carries the newest messages. Before, a long history could lose the latest ones, so a decision that was later revoked could arrive as still valid. History is selected from the newest message backwards without gaps and shown in order, still limited to 30 messages and 40,000 characters.
- Omitted older messages are counted in the handover. An oversized last message keeps its end and is marked as incomplete. The handover asks the model to check back on gaps and never to derive permissions from history.
- Time and message ID are kept where the source has them. A compacted summary is labelled as a summary instead of appearing as a user message. Switching again no longer nests the previous handover inside a new one.

### Changed
- The project calendar is only added to the chat context when events are coming up, and is called "project calendar". `cal.py upcoming` still prints a line when nothing is due.

## 8.25.0 (2026-12-16)

### Added
- External calendar (view only), off by default. Pair this browser with another application that speaks the protocol described in the README, using a 6-digit code it shows. Its events appear in the calendar, on the start page and on the room clock, marked with the source's name and read-only.
- Address, device key and events stay in this browser's `localStorage`. The browser fetches them directly from the source; they never go to the CONSTRUCT server, into `settings.json` or to the assistant. Other browsers and devices on the same instance see nothing.
- The last successful fetch is cached. If the source is unreachable, the cached events stay visible with their time; a rejected pairing asks you to pair again.

## 8.24.3 (2026-12-14)

### Changed
- Remove the permanent permission picker from the chat toolbar. Keep non-default modes visible and retain `/mode`.

### Fixed
- Hide the internal Hermes retry after an empty, incomplete response in live and saved conversations. Preserve user quotes and pending reports.

## 8.24.2 (2026-12-14)

### Fixed
- Keep the Hermes permission channel open while background agents are active. Cancel requests with no matching permission option.
- Hide internal process notifications in chat. Show denied edits and missing completion reports instead of waiting indefinitely. Late replies still appear.
- Preserve the last known history position when starting a chat fails.

## 8.24.1 (2026-12-13)

### Fixed
- Opening a Hermes chat (ChatGPT, Gemini, Ollama) selects its model again. Before, the last chosen model stayed selected, and the next message silently moved the chat into a new Claude Code session.

## 8.24.0 (2026-12-13)

### Added
- A notice above the input shows running background tasks, a pending final report, a history that is out of sync, or a background task that ended without a report.
- Hermes replies that arrive after a turn are fetched from its database without reopening the chat.

### Changed
- Session names, archive flags and the scheduler's task state live in `construct.sqlite3`. `sessions_meta.json` and `tasks_state.json` are imported once on first use.
- Python dependencies are pinned in `requirements.txt` and `requirements-dev.txt`, generated from `requirements.in` and `requirements-dev.in`. CI tests Python 3.10, 3.12 and 3.14.
- The room view and the run handling are split into smaller modules. A view that fails to load only affects its own column.

### Fixed
- Reconnecting to a Claude Code run no longer skips a message that was still being written.
- The calendar reads its data once per query, so a range never mixes two states.

## 8.23.2 (2026-12-13)

### Fixed
- Claude Code can now interrupt simple process and timer waits on Enter. Work running alongside a wait is left alone. Hermes can accept steering during supported waits.
- Attachments stay with their chat. Late history loads no longer replace new messages. Failed follow-ups no longer get stuck or silently retry after an uncertain delivery.
- Calendar writes are serialized and refuse to overwrite unreadable data. Invalid dates and times are rejected. Telegram retries failed reminders and allows for polling delays.
- The quota display follows the selected provider. ChatGPT shows remaining capacity and refreshes after a run. External API models no longer show Claude limits.

## 8.23.1 — 2026-12-13

### Fixed
- **Hermes sessions vanished from the list.** Since a Hermes update in December,
  sessions started from CONSTRUCT are stored with the source "local" (only
  `created_source` still says "acp"). The session list only looked for "acp",
  so a ChatGPT or Hermes chat disappeared as soon as you switched to another
  one. Nothing was lost; they show up again, older Hermes versions still work.

## 8.23.0 — 2026-12-13

### Added
- **ChatGPT with your subscription.** New provider "ChatGPT (subscription)"
  under ⚙ Settings → Models & providers: sign in with your ChatGPT account
  (Plus/Pro) instead of entering an API key. A ChatGPT subscription is not an
  API account, so far that needed a separately billed key from
  platform.openai.com. Hermes signs in like OpenAI's Codex app and uses the
  subscription's quota. Sign-in works with a link and a code, so it also
  works when CONSTRUCT runs on another computer. The model list comes from
  your account; all models can use tools.
- **Limits of the ChatGPT subscription at the top.** In a session running on
  the ChatGPT subscription, the 5h and 7-day chips (and the quota on the
  room's wall) show ChatGPT's quota, marked with 🟢, instead of Claude's.
  Switch back to a Claude model and they show Claude's again.

## 8.22.2 — 2026-12-12

### Fixed
- **Telegram: the bot survives a server reboot.** If the network was not ready
  yet when CONSTRUCT started (e.g. DNS right after booting), the bot gave up for
  good and stayed silent, morning overview and reminders included, until the
  next restart. It now retries with growing pauses (5 s up to 5 min); only a
  rejected token stops it.

## 8.22.1 — 2026-12-11

### Changed
- **New README, demo video and screenshots.** The README is shorter and shows
  what CONSTRUCT does today: the room, building blocks in the chat, tickets,
  documents and memory. The video and screenshots were recorded again in the
  demo installation.
- **Memory: links in a note read like words.** `[[deploy-steps]]` or
  `[[menu-format|the menu]]` in a note's text shows as highlighted
  "deploy-steps" or "the menu" instead of the raw brackets, like in Obsidian.
  The linked notes stay clickable below the note.

### Fixed
- **Memory: the web no longer flies apart on opening.** New notes are placed
  invisibly before the first frame, so the web stands still after a moment
  instead of spreading out from the centre for several seconds.
- **Documents: page count in English.** The list showed "1 S." in the English
  interface, now "1 p.".

## 8.22.0 — 2026-12-10

### Added
- **Memory tile.** Shows what the assistant has remembered as a web of notes:
  every note from Claude Code's memory (`~/.claude/projects/*/memory`) plus
  `SOUL.md` and `USER.md`, one colour per project. Links come from `[[name]]`
  and from Markdown links between notes, so each project's `MEMORY.md` forms
  the centre of its cluster. Drag to pan or move a note, scroll to zoom, click
  to read the note next to the web with everything it links to. The sidebar
  searches all notes, lists them by project and hides projects from the web.
  View only: nothing is written. On by default, can be switched off under
  ⚙ → Tiles (then the API is gone as well).

## 8.21.0 — 2026-12-08

### Added
- **Session length in the API.** `GET /api/sessions/{project}/{sid}` now also
  returns `ctx`: how many tokens the last answer of that session read (fresh,
  from cache and newly cached). It drops again after the session is compacted.
  Subagent runs do not count. Other front ends (for example a phone view) can
  show how long a session has grown without having to follow a live run.

## 8.20.1 — 2026-12-04

### Fixed
- **Fresh installs work again.** A new release of `opentelemetry-api` (1.46)
  no longer matches what the current FastAPI calls, so a fresh install failed
  on every request. It is now held below 1.46 until FastAPI catches up.

## 8.20.0 — 2026-12-04

### Removed
- **The 3D Print tile is gone again.** It was meant for a separate desktop
  app, not for CONSTRUCT, and lives there now. Its code, the `druck.py`
  command, the `three` dependency and the settings for it are removed; a
  `druck` entry left in `settings.json` is ignored. Print parts can still be
  modelled in an ordinary chat with your own tools.

## 8.19.0 — 2026-12-04

A workbench for 3D printing.

### Added
- **3D Print tile** (off by default, switch it on under ⚙ → Tiles). Print
  parts are written as small `.forma` files and built with
  [forma](https://github.com/wrong-nebula/forma). The tile shows the part on
  the bed of the chosen printer in a rotatable 3D view, checks it before
  printing (build volume, overhangs, bridges, wall thickness, floating parts,
  clearance between colour parts) and lists size, weight, print time and
  colour changes. A code tab edits the file (Ctrl+S saves and builds), a heat
  map shows the problem areas, and 3MF/STL export lands next to the model,
  oriented on the bed. "Slicer" opens the export in Elegoo Slicer or
  OrcaSlicer. STL, OBJ and GLB files from elsewhere can be checked as well.
- **The chat sits next to the model.** Messages written in the tile stay
  there, and the assistant is told which model is open. It builds and checks
  parts itself with `druck.py` and shows the preview in the chat; the tile
  picks up every change within a few seconds.
- forma and forma-print are GPL licensed and therefore not bundled: build
  them with Rust and put both into `~/.local/bin` (or set `FORMA_BIN_DIR`).
  Without them the tile explains how to get them and nothing else changes.

## 8.18.0 — 2026-12-04

Long sessions, made smooth. Measured on a session with 2,200 messages and a
324 MB transcript.

### Added
- **Read earlier output while the assistant works.** The chat used to jump
  back to the end with every new piece of text. It now follows only while
  you are at the end; scroll up and it stays where you are, with a round ↓
  button to return. Sending a message still jumps to the end.
- **Draft and open chat survive a reload.** Text you have typed but not sent
  is kept per chat, also when switching between chat and room. After a reload
  the chat that was open opens again, and a running answer re-docks by itself.
  A chat you started fresh stays fresh.

### Changed
- **Reopened chats show one bubble per turn.** Every tool call used to be its
  own bubble ("› [Tool: Bash]"), four out of five in long sessions. Now the
  assistant's turn is one bubble and consecutive tool calls are one line such
  as "› Bash ×12 · Read ×3". Opening the test session takes 1.3 s instead of
  about 3 s, with 111 bubbles instead of 2,213, and typing in it costs 7.5 ms
  per key instead of 38 ms.
- **Streaming stays fluid in long turns.** After 1,000 tool steps in one
  turn, new text arrived at about 13 frames per second; now it is about 48.
- **The server reads a transcript only once.** Opening a session, and the
  room every 4 seconds, re-read the whole file: 0.7 s and over 600 MB of
  memory each time on the test session. Now only what was appended is read
  (0.1 ms).

### Fixed
- **Attaching a photo froze every running answer** for up to a second while
  the image was resized. Uploads are processed off the main loop now.
- **A lost connection wiped the answer on screen.** It was cleared and
  replayed on every retry, with a freeze of several seconds in long runs.
  The answer now stays visible until the replay has caught up, replaying
  2,000 steps takes 1.5 s instead of 5.2 s, and retries slow down from every
  second to every 15 seconds while the server is away.
- **The start of an answer appeared twice** when docking onto a running
  answer (opening a running session, reloading during a run).
- **A damaged accounts file was overwritten with an empty one.** If
  `.mail-accounts.json` could not be read (a typo after editing by hand),
  the next call replaced it with an empty list: all mail accounts and their
  passwords gone. The same happened, with less at stake, to `settings.json`
  and the session names. Such a file is now kept as `<name>.kaputt` before
  anything is written, and if even that fails nothing is written.
- **Stop left background processes running.** Where a turn cannot be
  interrupted (in the follow-up phase after a turn, in team runs), Claude
  was killed outright, and a dev server it had started in the background
  kept running without an owner. It is now asked to quit first and takes
  its background processes along; only if it does not react within 3
  seconds is it killed.
- **The skills route served any file in the workspace,** including `.env`
  and account files that the file route refuses. It now serves only skill
  files (`SKILL.md` in a skills folder, Python skills).
- **Renewing the Claude sign-in could overwrite a newer one.** If Claude
  Code renewed the sign-in at the same moment as the usage display, the
  server wrote its version over it. It now keeps Claude Code's.
- **Editing an earlier message in a very long chat stalled running
  answers** for up to a second while the transcript was searched.

### Notes
- Running CONSTRUCT as a systemd service: add `KillMode=process` to the
  unit. Without it, restarting the service also ends the Claude process
  that is answering, and CONSTRUCT has nothing to pick up again. With it,
  the answer continues and the new server re-docks under the same run.

## 8.17.0 — 2026-11-28

### Added
- **Warning before the Claude sign-in ends.** A claude.ai sign-in does not
  last forever; when it ends, the chat simply stops. The key chip at the top
  now shows "🔑 10 DAYS LEFT" ten days ahead (red in the last two days).
  Clicking it opens the sign-in as before. The date comes from
  `claude auth status` (Claude Code 2.1.318 or newer); older versions just
  show no warning.

### Fixed
- **The team still named the original author in one message.** When the
  guide library was full, the team was told to "tell Kevin"; it now uses the
  name of the installation like everywhere else.

## 8.16.3 — 2026-11-28

### Fixed
- **Audio and video in the chat did not play.** When the assistant linked a
  sound or video file in the chat, the link opened but nothing played: all
  uploads are served in a browser sandbox, and Chromium refuses to play media
  there. Audio and video files are now served without the sandbox, like PDFs
  already were. They contain nothing executable; HTML and SVG uploads stay
  sandboxed.

## 8.16.2 — 2026-11-15

### Fixed
- **Windows: the calendar tool crashed after saving.** When the assistant
  added an appointment in the chat, `cal.py` saved it and then died on its
  own "✓" (Windows writes pipes as cp1252). The chat only saw an error, and
  the appointment could end up in the calendar twice. The same affected the
  documents, tickets and image tools and the team's connection to Claude
  (umlauts garbled, arrows crashed it). CONSTRUCT now runs everything it
  starts on Windows in UTF-8 mode, and the tools switch to UTF-8 on their
  own when called from a terminal.
- **Windows: CONSTRUCT did not start with its output going to a log file**
  (autostart task, service): the 🟢 of the start message crashed it.

## 8.16.1 — 2026-11-15

### Fixed
- **Windows: keys saved before 8.16.0 are locked too.** 8.16.0 gave key
  and password files their own access list only when they were saved
  again, so an API key you never touch again stayed readable for everyone.
  CONSTRUCT now locks existing ones once at startup.

## 8.16.0 — 2026-11-15

Tested on a real Windows 11 machine: the whole test suite now passes there
(before: 33 failures), and still on Linux.

### Added
- **Windows: the computer stays awake while CONSTRUCT works.** Like on
  Linux and macOS, a long task no longer stalls because Windows went to
  standby. A small helper blocks standby (not the screen) only while a run
  is working, and ends together with the server, so a crash can never keep
  the computer awake for good.
- **Windows: keys and passwords only for your account.** API keys, mail
  passwords, the Telegram token, the backup password and the Claude login
  used to inherit the folder's permissions. On a second drive (D:\) that
  usually means every user of the computer could read and change them. They
  now get their own access list with only your account, like `chmod 600`
  on Linux.

### Fixed
- **Windows: the team followed neither language switch nor template
  updates.** Personnel files were written with Windows line endings and
  then no longer matched their template, so every file counted as edited
  by hand. Line endings no longer count, and existing installations heal on
  the next start.
- **Windows: one project could appear twice on the ticket board.** git
  reports folders as `C:/x/y`, CONSTRUCT as `C:\x\y`; cards from commits and
  cards created by hand landed under two different projects. Paths are now
  written one way, existing boards are corrected when loaded.
- **Windows: a crashed document reader blocked its document for 30
  minutes.** The lock now checks whether the reading process still runs,
  like on Linux.
- **Documents: senders named like Windows devices** (`CON`, `NUL`, `AUX`,
  `COM1` …) got a folder Windows cannot create. Such names now get a
  leading underscore.

## 8.15.1 — 2026-11-12

### Changed
- **Fable 5.2 instead of Fable 5.1.** The model picker now offers Fable 5.2.
  A chat that still had Fable 5.1 selected moves to 5.2, and the team's
  personnel files show "Fable 5.2" (the alias `fable` already ran 5.2,
  only the label was old). Measured with Claude Code 2.1.322: `fable` now
  resolves to `claude-fable-5-2`; Opus, Sonnet and Haiku are unchanged.

## 8.15.0 — 2026-11-10

### Added
- **Mail accounts on your own domain.** Adding an address like
  info@company.com no longer fails with "unknown provider". CONSTRUCT now
  finds the servers itself: first from the domain's MX record (Google
  Workspace, Microsoft 365, IONOS, Strato, Hostinger, all-inkl, netcup),
  then from the Thunderbird database and the domain's own autoconfig. The
  MX record comes first because a domain's autoconfig sometimes still
  points to the domain host while the mail lives elsewhere. If nothing is
  found, the IMAP and SMTP servers can be entered by hand (port 993/465
  means SSL, any other STARTTLS; unencrypted connections are refused).
  Each account shows its servers and where they came from. Microsoft 365
  business accounts sign in through the business login instead of the one
  for Hotmail. Needs the new dependency `dnspython`, which the next start
  installs.

## 8.14.0 — 2026-11-07

### Added
- **Documents: filing with a local model.** A language model running in
  Ollama on your own computer can now help while a document is read: it
  writes the title ("Water 2023: 179 m³, 434.23 € (back payment 49.23 €)"
  instead of "Fee notice") and, for letters the similar documents do not
  recognise, suggests sender and type, but only from names you already
  use. Sender, type and tags of known letters still come from the most
  similar filed documents and the date from the text, because they are
  more reliable there. The letters never leave the computer. Switch it on
  in the documents sidebar ("Filing with a local model"); without Ollama
  or a model nothing changes. Measured on 136 filed letters with
  qwen3.5:9b on an 8 GB graphics card: titles matched 73 % of the words of
  the confirmed title instead of 11 %, the amount in the title was right
  in 56 of 63 cases, about 10 seconds per document. On the command line:
  `doku.py model qwen3.5:9b` (or `off`).

## 8.13.1 — 2026-11-05

### Fixed
- **Dragging the signature no longer uploads it.** Dragging the signature
  preview made the browser hand it over as a file, so the chat attached it
  and the document area filed it as a new document. Now it is dragged onto
  the page directly and lands where you let go; a click places it at the
  bottom right as before.

## 8.13.0 — 2026-11-05

### Added
- **Sign documents.** In a document's details, "sign" opens the pages with
  your signature ready to place: drag it into position, resize it at the
  handle, and add a "place, date" line if needed (the place is remembered
  for next time). Signing files a new document "… (signed)" with the same
  sender, type and tags and offers it for download; the original stays as
  it was. The signature is drawn once with mouse, finger or pen, or loaded
  from a photo of it on paper (the background is removed). It is kept in
  `dokumente/unterschrift.png`. Rotated pages are handled; without
  Ghostscript there is no page preview, but placing still works.

## 8.12.1 — 2026-10-28

### Fixed
- **Ticket cards no longer get stuck in QA.** A card only moved to Done once
  all its commits were on a remote, so it waited forever in three cases: a
  repository without a remote, a commit rewritten before the push (rebase,
  amend) and a commit whose worktree was deleted. Now a commit on main/master
  of a repository without a remote counts as done, and so does a commit that
  is no longer on any branch or no longer exists. A commit made in the middle
  of a rebase still waits.

## 8.12.0 — 2026-10-28

### Added
- **A start screen for new sessions.** Instead of an empty area with one grey
  line: a greeting, today's date, the next three events and a few ways in
  ("What is coming up this week?", continue the last session, "What can you
  do?"). In the chat view and in the room's log.

### Changed
- **Much cheaper conversations when the calendar changes.** Date, upcoming
  events and the document count were part of the system prompt, which is sent
  anew with every message. Whenever one of them changed (a new event, a new
  day, a sorted document), Claude wrote the whole conversation into its cache
  again: one new event once cost over 500,000 tokens. The system prompt now
  only holds what never changes; date, events and counts go at the end of the
  message, and only when they changed. Measured: the message after a new
  event wrote 2,683 tokens instead of the whole conversation, a message
  without changes 159.
- **Models through Hermes** get the fixed instructions (calendar, documents,
  images, building blocks) once in their persona instead of with every
  message, where every copy stayed in the conversation.
- **Smoother streaming of long answers.** Earlier messages no longer redraw
  with every new word (300 messages: 59 → 6 ms per frame), finished code
  blocks are not highlighted again and again, very long answers redraw every
  100 ms instead of every frame, and the input, pickers and session list stay
  still while the answer streams.
- **Less work when nobody is looking.** The matrix rain, the assistant's
  video in the room and the typing sound pause when the window is hidden or
  after three minutes without mouse or keyboard, and continue on the next
  movement.
- **Session titles use two lines** in the session list instead of being cut
  after a few words.

## 8.11.0 — 2026-10-28

### Added
- **Three more building blocks in the chat.**
  - **Form:** when the assistant needs several details at once, it shows a
    small form (text, date, number, choice, longer note) instead of asking one
    question after the other. "Send" turns it into one message with a line
    per field; afterwards the form stays visible with what you sent.
  - **Chart:** bar or line charts for numbers, with up to four series, a
    legend, the values on hover or keyboard focus, and a table view. Several
    series get their own colors, chosen to stay apart for color-blind readers
    too, in dark themes, light themes and the room.
  - **Checklist:** steps of a longer task with done, running, failed and
    open, plus a progress bar.

## 8.10.0 — 2026-10-28

### Added
- **Building blocks in the chat.** Instead of plain text, the assistant can
  now answer with small interactive pieces: answer buttons when you should
  pick between a few options (a click sends your choice), and an event card
  with an "Add to calendar" button when it suggests an appointment. They work
  with Claude and with the models through Hermes, in the chat, in the history
  and in the speech bubble of the room. Small local models don't get them. A
  block the interface cannot read stays visible as a normal code block, and
  read-aloud skips the blocks.

### Fixed
- **Building the interface on a Mac works again.** `Hologramme.tsx` and
  `hologramme.ts` differed only in case, so on the Mac's file system the
  import found the wrong file and `npm run check` failed. The data module is
  now `hologrammeDaten.ts`.

## 8.9.1 — 2026-10-27

### Changed
- **A checkbox in front of every session.** Selecting several sessions no
  longer needs a separate mode, and the box is drawn by CONSTRUCT instead of
  the browser's own checkbox, which was hard to see on the dark themes. Once
  something is ticked, a click on a row ticks it instead of opening it, and
  the bar with "all", archive, delete and "clear" appears.

### Fixed
- **Shift+click on the checkbox itself selected nothing.** The click was
  cancelled to stop text selection, and the browser then reset the box.

## 8.9.0 — 2026-10-27

### Added
- **Select several sessions at once.** "☑ Select several" in the session list
  puts a checkbox in front of every session. A click ticks it instead of
  opening it, Shift+click ticks a range, the box next to a folder ticks the
  whole folder, "all" everything visible. The ticked sessions can then be
  archived (or brought back) or deleted in one go. Running sessions cannot be
  ticked.

### Fixed
- **Windows: restarting after an update starts the new version.** Closing the
  window leaves the server running. On the next start the launcher pulled the
  update but could not find the old server's process (it looked with `lsof`
  and `ss`, which Windows does not have), attached to it and kept showing the
  old version. It now finds it with `netstat` and replaces it.

## 8.8.1 — 2026-10-27

### Fixed
- **Windows: the assistant no longer forgets the conversation.** With Claude
  Code installed through npm, `claude` is a `claude.cmd` that runs through
  cmd.exe, and cmd.exe cuts a command line off at the first line break. The
  persona was passed as a multi-line argument, so everything after it was
  lost, `--resume` included: every new message started a fresh session. The
  persona now goes in as a file (`--append-system-prompt-file`), and the
  Telegram bot sends the message through stdin.
- **Documents:** better dates and titles from letters (pension statements,
  dates of birth, legal and deadline dates, "by arrangement").

## 8.8.0 — 2026-10-24

### Added
- **Documents tile: a paper archive on your own computer.** Scan or upload
  letters, notices and contracts; CONSTRUCT recognizes the text, files them
  by year and sender and makes everything searchable. Off by default, switch
  it on under ⚙ → Tiles.
  - **Scanning** through SANE (`scanimage`), made for network scanners with
    eSCL/AirScan. With paper in the feeder the whole stack is scanned,
    otherwise one page from the glass. Double-sided: scan the fronts, turn the
    stack over, scan the backs; they are matched sheet by sheet and blank
    back sides are dropped (pencil notes are kept). A paper jam keeps the
    pages already scanned and continues with the rest. If only some sheets
    were turned over, each back side can be assigned by hand.
  - **Text recognition** with OCRmyPDF and Tesseract, if installed. Pages
    upside down or crooked are turned straight. Without OCRmyPDF documents
    are still filed, just not searchable by content.
  - **Inbox and learning.** New documents land in the inbox with a suggested
    date, sender, type and tags. The suggestions are learned from the
    documents you have confirmed, nothing leaves the computer for that.
  - **Filing** as plain PDFs with a text layer in
    `dokumente/dateien/YEAR/SENDER/DATE TITLE.pdf`, usable without CONSTRUCT.
    Deleting moves to `dokumente/papierkorb/`.
  - **Split** a document that turned out to be several letters
    (pages `1-2, 3, 4-6`). Photos and PDFs can also be uploaded or dragged in.
  - **The assistant** can search, read and sort through `doku.py`; it only
    reads the documents a question needs.
  - **Backup**, so the paper can go: to a folder (external disk, USB, NAS)
    as a plain mirror readable without CONSTRUCT, and/or to any server via
    SFTP, encrypted with a password of your choice (AES-256-GCM). Runs by
    itself once things have settled after a change, only uploads what is new,
    and checks the server copy right away. "Test" restores a backup into an
    empty folder and compares every file. A missing disk or a failed upload
    shows in red in the sidebar, and the assistant mentions it too.
    `doku.py restore --from ordner|server --to DIR` brings everything back.
  - `scripts/dokumente_aus_paperless.py` moves an existing Paperless-ngx
    archive over, with titles, dates, senders, types and tags.

## 8.7.0 — 2026-10-24

### Added
- **The computer stays awake while the assistant works.** A long task used to
  stop halfway when the power settings switched off the screen and sent the
  computer to sleep because nobody touched the mouse. While any run is active
  (chat, team, scheduled task), CONSTRUCT now holds a lock: on KDE with
  `kde-inhibit` (screen, lock and standby, shown as "<name> arbeitet" in the
  battery icon), on other Linux desktops with `systemd-inhibit` (standby), on
  macOS with `caffeinate`. The lock ends with the run, and with the server.
  Turn it off with `CODY_WACH_HALTEN=0`.

## 8.6.0 — 2026-10-22

### Added
- **Queue a message for after the current task.** While the assistant works,
  Enter sends a message into the running turn. Now ⏳ next to the send button
  or Alt+Enter puts it in the queue instead: it is sent once the run is
  completely over, including any background work it is still waiting for.
  Good for a list of things to do next while you are away. Queued messages
  show above the input and can be removed with ✕; ⏹ clears the queue. The
  queue lives in the window, so keep it open until it has been sent.

## 8.5.1 — 2026-10-22

### Fixed
- **Claude in Chrome works after a web login.** The 🔑 login used to create a
  long-lived token with `claude setup-token` and hand it to every Claude Code
  run. That token can only call models: with it, Claude Code silently left
  out the Chrome tools and the claude.ai connectors (Docs, Drive, Gmail,
  Calendar), and nothing said why. The web login now runs `claude auth login`
  and renews the regular account sign-in, without a terminal. CONSTRUCT no
  longer passes a token while that sign-in is valid, not even one inherited
  from the environment. An old `.oauth-token` is only used as a fallback when
  there is no account sign-in, and the next web login deletes it.
- **No more silent Chrome failure.** If a chat runs on the old token anyway,
  the chat says once per session that the Chrome tools are missing and that
  `/login` fixes it, and the 🔑 chip turns yellow with "NO CHROME".

## 8.5.0 — 2026-10-21

### Added
- **Any file can go into the chat.** Until now only images and PDFs were
  accepted; an .odt, a spreadsheet or an STL was turned away. Now every file
  type works through ⧉, drag and drop and paste. Images still show as a
  preview, everything else as a file chip with its extension. The limit stays
  at 25 MB.
- **Text extract for office files.** Like PDFs, OpenDocument (.odt, .ods,
  .odp, .odg) and Microsoft files (.docx, .xlsx, .pptx) get a plain-text
  extract next to them when uploaded, with tables as tab-separated rows and a
  heading per slide or sheet. The assistant reads that instead of fighting
  the ZIP format. Old binary formats (.doc, .xls, .ppt) and everything else
  are passed on as a path, and the assistant opens them with its own tools.

### Security
- **Uploaded files open in a sandbox.** An uploaded HTML or SVG file opened
  in the browser now runs in its own empty origin and cannot use the
  CONSTRUCT API. PDFs are left out, because Chromium does not show them in a
  sandbox.

## 8.4.2 — 2026-10-21

### Fixed
- **A chat no longer gets stuck after a long turn with background work.**
  When a turn ends while the assistant still has a background task running
  (for example a script waiting for a build), the chat stays open for messages
  for up to 30 minutes. That window was counted from the start of the run, so
  after a turn longer than 30 minutes the process got no window at all. Claude
  Code kept running anyway, waiting for its background task and even starting
  new turns on its own, while the chat showed it as busy and new messages
  piled up in the queue. The window now counts from the end of each turn, and
  when it runs out, a Claude Code process that is still around is ended
  together with its background tasks.

## 8.4.1 — 2026-10-20

### Fixed
- **A message no longer waits for a wait.** A message sent with Enter is read
  at the next tool boundary, so when the assistant was only waiting (a loop
  polling CI, a download or a server, a `sleep` before the next step), the
  message arrived minutes later. Now Enter cancels such a wait right away and
  the assistant answers the message, like Ctrl+Enter. Real work (builds, tests,
  scripts, loops without a break condition) still runs to the end first.

## 8.4.0 — 2026-10-15

### Added
- **Ctrl+Enter: interrupt and send.** While the assistant works, Enter still
  sends a message into the running turn, where it is read at the next tool
  boundary (a long command finishes first). Ctrl+Enter (⌘+Enter) cancels the
  current step instead, and the assistant answers the new message right away
  in the same process, like "send now" in Claude Code. A message written right
  after ⏹ does the same instead of starting a second process on the session.
- **Blocked tools are explained.** In 🛡 Standard or 📋 Plan mode Claude Code
  denies tools that would need an approval, and in a headless run nobody can
  give it. Such a tool now shows 🔒 instead of ✗, and the end of the reply
  names what was blocked, with a button to switch to ⚡ Auto.

### Changed
- **⏹ ends the turn cleanly.** It used to kill the claude process. Now it
  sends an interrupt, Claude Code ends the turn itself and records it in the
  session, and what it started in the background is cleaned up with it. If it
  does not react within 10 seconds, the process is ended as before. Team turns
  still stop hard.

## 8.3.1 — 2026-10-15

### Fixed
- **Continued chats see today's calendar and persona again.** Since Claude
  Code 2.1.267 a session records its system prompt on the first request and
  sends that record again on every resume. CONSTRUCT's system prompt carries
  the calendar, today's date, `SOUL.md`, `USER.md` and the rules for the ticket
  board and the team, so a chat started on Monday still saw Monday's events on
  Thursday, and an edited persona or a flipped team switch never reached older
  chats. Resumed chats (also via Telegram) now pass
  `--system-prompt-snapshot off`, but only if the installed Claude Code knows
  the flag.
- **Hermes updates again.** Since Hermes follows release channels,
  `hermes update --check` reports a new version as "Selected release
  available". The update check did not recognize that, reported "up to date"
  and left Hermes on its old version. A check that fails (for example because
  the network is not up yet at boot) also no longer blocks the next attempt
  for six hours.
- **Hermes: "… is rate-limiting requests right now"** (free tier, first
  attempt) shows as the short quota hint like the other provider failures.
- **Hermes approvals are for the session only, picked by ID.** CONSTRUCT took
  the first "allow always" option, which today happens to be "for this
  session". Had Hermes reordered its options, CONSTRUCT would have written
  permanent approvals into the Hermes configuration.

### Changed
- **Haiku 5.5 replaces Haiku 4.5** in the model picker, the fallback chain and
  the staff files. Claude Code's `haiku` alias points to it now (1M context).
  A stored Haiku 4.5 choice moves to 5.5. The automatic model choice keeps its
  Haiku 4.5 classifier until its shadow run has been evaluated.
- Room: `Monitor` and `TaskStop` (background commands) work at the monitors.

## 8.3.0 — 2026-10-12

### Added
- **Local voice for read-aloud.** Instead of Gemini TTS, a voice model on your
  own computer can read the replies:
  [Chatterbox Multilingual V3](https://github.com/resemble-ai/chatterbox) by
  Resemble AI (MIT). No quota, no cost, and no text leaves the machine. It
  imitates a voice sample: either one made from your Gemini voice with one
  click (a single request against the quota) or your own recording (WAV, MP3,
  FLAC, OGG).
  - **Off by default.** It needs about 4 GB of graphics memory while speaking
    and a one-time download of about 9 GB. The setting under ⚙ Settings → Read
    aloud says so up front, asks again before switching on, and only then
    offers the install. It shows which graphics card it found and how much
    memory is free.
  - **Frees the VRAM again.** The model loads on first use (about 15 s) and
    stops after 10 minutes without reading aloud, or right away with
    “Free VRAM”. Before it starts, it checks whether enough graphics memory is
    free, and says so if a game or another AI model is holding it.
  - **Once loaded, it starts talking after about two seconds**, even for long replies: the
    text is read in chunks that grow from one sentence to about 20 seconds,
    and the next chunk is computed while the current one plays.
  - Runs in its own Python environment (`.venv-tts`), so torch and Chatterbox
    stay out of CONSTRUCT's own dependencies.

### Removed
- **Bonsai (local).** The PrismML Bonsai provider and its on-demand
  `llama-server` are gone (`server/bonsai.py`, the Bonsai box in the provider
  dialog, `BONSAI_*` variables). In practice the small model was not good
  enough for real work. Local models still run through Ollama. A chat that was
  set to a Bonsai model falls back to the default Claude model.

## 8.2.3 — 2026-10-11

### Fixed
- **The usage limits at the top show real numbers again.** They came only from
  Anthropic's usage API, which throttles quickly (429) and does not accept the
  web-login token at all. Then both chips showed only a dash. Now the server
  also takes the numbers that Claude Code sends after every answer, and uses
  them whenever the usage API refuses. After a refusal it waits at least five
  minutes before asking the API again, instead of knocking on every poll and
  prolonging the throttling.

## 8.2.2 — 2026-10-09

### Fixed
- **A second window no longer starts a second assistant in the same chat.** If
  you wrote from another window or tab while the assistant was still working (or
  waiting for a background job), the server started a second process on the same
  session. Both kept answering in parallel, and the chat jumped between two
  outputs. Now the message goes into the process that is already running, no
  matter which window sent it, and that window joins the running answer without
  showing its earlier turns twice.

## 8.2.1 — 2026-10-08

### Fixed
- **A handover no longer gets lost when the company is switched off.** If an
  answer ended with a handover line while team mode was off, the job was dropped
  silently and nobody worked on it. Now it is kept, and under the answer a note
  says "The company is off, the job did not arrive" with a button "Switch on the
  company and hand over". The note survives a reload and a restart. Without the
  button, the assistant hears once, with your next message, that the handover
  did not arrive. Switching team mode on by itself starts nothing.
- **Helpers stay at least four seconds at one place in the room.** Switching
  quickly between tools made a hologram skip the shelf in a blink; now a short
  visit is visible, and after several quick changes only the newest place counts.

## 8.2.0 — 2026-10-08

### Added
- **Helpers show up as holograms in the room.** When the assistant starts a helper
  (Agent/Task), a green, see-through copy of its figure builds up next to it
  from scan lines, with a small sign saying what the helper does. It walks over
  to the station of its current tool (shelf for reading and searching,
  workbench for writing and commands), and when it is done it dissolves into
  code rain and a sheet of paper floats back to the assistant. A failed helper
  flickers out. Several helpers stand side by side; from the fifth on a "+N"
  counts the rest. Employees of the company get theirs too, next to their desk
  or at the workbench. With effects reduced or "reduce motion" on, they just fade
  in and out.

### Changed
- **The assistant stays put while a helper works.** It used to walk off to the
  archive when it handed something over; now it waits at its place and thinks.

### Fixed
- **Background helpers no longer start a false new turn.** A step of a helper
  running in the background looked like the start of a new answer and opened
  an empty speech bubble.

## 8.1.0 — 2026-10-08

### Changed
- **The team-mode switch decides who works.** The assistant no longer weighs
  whether a task is big enough for the company and no longer asks before handing
  it over. With team mode on, every task that builds, changes, reviews or tests
  something goes to the company, however small; questions, explanations,
  calendar and mail stay with the assistant, and so does anything you
  explicitly give to it. With team mode off, the assistant works alone, as
  before.

## 8.0.1 — 2026-10-07

### Fixed
- **The assistant knows the company in every session.** The rules said how to hand
  over a job, but not what "the company" is: in another project folder the
  assistant took an old project of the same name for it and created the job
  through the API, past the chat. The rules now name the staff, say that the
  company is always meant, in any session, and that the marker line is the only
  way to hand over.

## 8.0.0 — 2026-10-07

### Changed
- **Tickets are a kanban board now.** Five columns: New, In progress, In review,
  QA, Done. Tickets no longer have to be guessed from chat messages: every commit
  the assistant makes becomes a card (CONSTRUCT reads the `git commit` output of
  the run; all commits of one answer are one card, the subject is the title,
  `T-12` in the message files it under card 12). A new card goes to QA and moves
  to Done once all its commits are on the remote. Your own cards go into New; the
  assistant only touches them when you say so, through the new `tickets.py` CLI.
  Drag cards between columns by hand; one you moved back after the last commit
  stays where you put it. Stored in `tickets/board.json`.
- **The company writes in the chat.** The separate Jobs view is gone: chat and job
  were the same thing twice, and the room's log got confused between them. With
  team mode on, the assistant asks before handing a big task to the company;
  after your yes it writes the job as its answer, and the employees' messages,
  their running turn and any question for you appear in the same chat, like a
  group chat. The assistant gets the result with your next message. The job's
  card on the board follows the work: Janus pulls it to In review, Miranda to
  QA (new `spalte` field in the staff file), a finished job lands in QA. The
  room's log always shows the chat; the speech bubble's "Reply" opens it.
- Team mode is just on or off; the choice "only on request / assistant may
  suggest" is gone (on = the assistant suggests and asks).
- **Talking to the company while it works.** As long as the company works on a
  job of the open chat, a switch above the input sends a message to it instead
  of the assistant. It goes straight into the running turn (no extra step).
- Jobs from before 8.0 have no chat; they no longer count as unread, so the room
  stops presenting an old result as new after a restart.

### Removed
- The ticket chip above the input, ✂ on messages, `/ticket`, `/firma`, the
  assistant's ticket marker lines and the ticket line on every message
  (setting "Assistant files tickets").
- The Jobs tile and view (form, job list, org chart per job).

## 7.3.0 — 2026-10-06

### Added
- **Tickets inside a session.** A ticket is a section of a session; it collects
  all messages of one task, with gaps. Messages go to the current ticket without
  anyone doing anything. Chip above the input, `/ticket Title`, ✂ on a message,
  the **Tickets** tile (per day and project, jump to the message) and, in the
  room, a card-index box on a pedestal. The assistant can file messages
  with one marker line at the end of its answer (`[[ticket neu: Title]]`, only
  when needed — no tool and no MCP server: an MCP server cost 2–3 s per message
  and +1.3k tokens, or with `--strict-mcp-config` the user's own MCP servers);
  a new ticket closes the previous one. Stored as JSON in `tickets/`. Measured on
  an 8-message session: Opus 5.5 and Sonnet 5.5 filed every message correctly, Haiku 4.5
  5 of 8 (anything it misses stays in the current ticket and can be moved by
  hand). Cost: about +2.6 % tokens in a four-message test session, mostly the
  one-time cache write of the rule text.
- **Team mode (off by default).** A company of AI employees in CONSTRUCT, ported
  from FACTORIA: staff files, jobs with an internal bus, safety brakes,
  shared instructions, **Staff** and
  **Jobs** tiles, a stop-everything button and a call bar when a job needs you.
  In the room the crew sits at two double desks behind the assistant (the big
  monitor wall moved onto the workbench as a wide curved screen, which frees the
  back of the room; the terminal and the dive into the chat view now run on it); whoever works walks to
  the workbench and types there, the director visits them, and a click on a
  seat opens the staff file. A fixed crew ships with it: the managing director (the
  assistant itself, with the name from ⚙ Settings), Luna (backend and technology),
  Elara (frontend and design), Miranda (quality assurance) and Janus (code audit); there is no hiring
  procedure, new staff are added by hand. Per task you choose between "only the
  assistant" and "the whole company" (`/firma`, 🏢 on a ticket, or the assistant
  suggests it). A finished job completes its ticket. Test bench:
  `scripts/pruefstand.py`.

### Changed
- Moving a chat's run engine into one place: runs now carry cost, cache numbers
  and a monotonic heartbeat (needed by the company's hang detection), and the
  replay buffer no longer mutates events in place.
- The sidebar menu adapts its column count to the number of tiles.
- **Without `MATRIX_PASS` the server only answers on local names** (`localhost`,
  `127.0.0.1`, `[::1]`, `MATRIX_HOST`), against DNS rebinding. Reached under another
  address (LAN, reverse proxy) without a password? Set `MATRIX_PASS` or list it in
  `CONSTRUCT_ORIGINS`. Write requests a browser marks as cross-site are always refused.
- **No employee has a shell and web tools at once.** A prepared web page could
  otherwise slip commands to someone who can run them. Research goes to the
  managing director (no shell); unchanged staff files are updated, edited ones lose
  the web tools with a notice.

## 7.2.1 — 2026-10-06

### Fixed
- **Answers survive a server restart.** If the server stopped without shutting
  down (killed, replaced by a newer start, crashed) while Cody was answering,
  Claude finished the answer anyway, but the new server no longer knew the
  run: the chat showed "Run no longer available" and the room lost the speech
  bubble. Running Claude processes are now noted in `laeufe.json`; after a
  restart the server picks them up under the same run ID and reads the answer
  from the session file, so the view simply reconnects. An answer that was cut
  off says so instead of ending silently.
- **⏻ warns while an answer is running**, because quitting does cut it off.

## 7.2.0 — 2026-10-05

### Added
- **The room on phones and tablets.** On narrow or portrait screens (below
  860 px wide or 520 px high) the room fills the height and becomes a
  panorama you swipe through; it starts on Cody and follows him to the
  workbench. Stations open as a card from the bottom instead of the camera
  move to the side, the reply appears as a subtitle above the input line, and
  without a mouse the station labels stay visible. Settings in the card have
  their tabs as a swipeable chip row. Phones in landscape show the whole room.

### Changed
- **Chat view on phones.** The sidebar slides in over a dimmed background
  and closes when you pick a session, it no longer peeks in at the left edge,
  the input line gets the width it needs (➤ instead of SEND, shorter
  placeholder, 16 px so iOS doesn't zoom in), keyboard hints are hidden on
  touch screens, avatars are smaller and messages use the full width. The
  layout uses the visible height (`100dvh`), so the input line is no longer
  hidden behind the browser's address bar. The ◧ ROOM button is back on
  narrow screens.

## 7.1.0 — 2026-10-05

### Added
- **Sounds in the Construct room.** Soft key clicks while you type, a breath
  of air and a quiet chime when a station opens (and the reverse when it
  closes), a long whoosh when you dive through the monitor, a ticking clock
  while the clock is open, and Cody typing at the workbench while he works.
  In the background a quiet lo-fi coding beat plays — generated live in the
  browser (Web Audio), so there are no audio files, no licences, and it does
  not loop the same bars. Settings → Appearance → Sounds & music switches
  effects and music separately and sets the volume; the speaker next to ⚙ in
  the room turns everything on or off. Browsers only allow sound after the
  first click, so the room stays silent until then.
- The room shows the version next to CONSTRUCT, so you can see at a glance
  whether an update has arrived.
- **Binary clock.** The clock station shows the time as a glowing BCD binary
  clock on a dark LED panel (one column per digit, 8-4-2-1) instead of the day
  timeline.

### Changed
- All clocks in the room now jump exactly on the full second, and the ticking
  is scheduled on the audio clock (output latency included), so tick and
  seconds digit happen together.

## 7.0.0 — 2026-10-04

### Added
- **The Construct room.** A second view next to the chat (◧ ROOM in the top
  bar): the white loading room from the film, where you see the assistant work
  instead of reading about it. Every station is a real function: shelf =
  project folder, cabinet = sessions, workbench = files written in this
  session plus open git changes, clipboard = transcript, pegboard = skills,
  wall calendar, clock (digital clock with today as a timeline), mailbox,
  plug panel = MCP, lectern = model and mode. Next to the clock the wall shows
  how much of the Claude usage (5 hours, week) is used and when it resets.
  Clicking a station moves the camera there; its content appears beside it in
  the white space. Cody changes pose with what is happening and moves in
  short video loops: breathing while idle, thinking, reading, and typing at
  the workbench while writing or running commands. An installation can put
  its own figure in his place (`static/figur/`, not part of the repository).
  Commands run live on the monitor wall; clicking it dives through the screen
  into the chat view. Replies appear in a speech bubble one section at a
  time. The transcript and the chat view are opened through their objects
  (clipboard, monitor wall); ⚙ next to ⏻ opens the settings at the lectern.

### Changed
- **CONSTRUCT opens in a browser window instead of the native window.**
  `start.sh` / `start.bat` start the server and open the interface in the app
  mode of a Chromium-based browser (Chrome, Edge, Brave, Chromium, Vivaldi,
  Opera): its own window without tabs or address bar, with its own taskbar
  entry and a separate profile (`.fenster/`). The default browser is used
  first if it is one of these; otherwise any installed one; without one, a
  normal tab opens. Links from the chat open in the default browser. The old
  pywebview window ran on WebKitGTK, which under Wayland with NVIDIA was only
  stable in software rendering and therefore slow; in the browser the same
  interface runs on the GPU. pywebview, the WebKitGTK packages and the
  clipboard and drag-and-drop workarounds for it are gone.
- **Closing the window no longer stops CONSTRUCT.** The server keeps running
  (Telegram bot, scheduled tasks); starting CONSTRUCT again opens the window.
  To quit, use ⏻ at the top right (also in the room and under Settings →
  System). It asks once, then shuts the server down cleanly. Only accepted
  from the computer CONSTRUCT runs on.
- **Settings in tabs.** Instead of one long page: General, Models, Assistant,
  Connections, Appearance, System. The last tab is remembered;
  `/settings?tab=telegram` opens the tab of that section.
- CONSTRUCT can be installed from Chrome or Edge (web app manifest).

## 6.2.0 — 2026-10-04

### Added
- **A persona for local models only.** Under ⚙ Settings → Character a third
  tab "Local models" appears once Bonsai or Ollama is set up. Whatever you
  write there replaces the persona for those models only; Cody on Claude and
  the cloud models through Hermes keep theirs. Empty means the same persona
  as Cody. Hermes has a single SOUL.md, so runs that need different personas
  take turns writing it (a lock held until Hermes has read it); tested with a
  Bonsai and a Gemini run started at the same moment.

### Fixed
- **Replies no longer appear twice.** Streamed text is drawn on the next
  animation frame; an immediate redraw (stats, done) did not cancel that
  pending frame, so it fired after the run had finished and wrote the reply
  back into the live run — it stood twice until the next message. Showed up
  when the last text and "done" arrived together and the browser draws frames
  late: Bonsai in the desktop app (WebKitGTK). Reproduced and verified there.

## 6.1.1 — 2026-10-04

### Fixed
- **Bonsai: the second message no longer goes to Google.** Hermes stores a
  Bonsai session only as the anonymous provider `custom` and cannot resolve
  it when the session is continued; its automatic fallback then picked Gemini
  (whose key CONSTRUCT passes on), and the reply was "Please pass a valid API
  key". Bonsai runs now set `CUSTOM_BASE_URL` to the local server, and a
  session that already stored the wrong address is repaired on its next
  message.
- **Small local models answer instead of repeating the context.** Bonsai
  often echoed the calendar and image instructions CONSTRUCT attaches to each
  message, especially after short requests ("Say only: one"). For local models
  (Bonsai, Ollama) the context now comes before the message and without the
  image instructions; session titles still show the actual request.

## 6.1.0 — 2026-10-03

### Added
- **Image generation in the chat.** Ask Cody for an image and it shows up in
  the reply. Runs on fal.ai; key and model under ⚙ Settings → Image
  generation. Default is GPT Image 2: in a side-by-side test with hands, a
  fixed layout and German lettering it got everything right, where Flux 1.1
  Ultra centred the subject and misspelled the sign. Cody uses the new
  `bild.py`; images are kept in `uploads/` and can be copied into the project.
- **Automatic model choice, shadow mode (experimental).** For each new
  session a small model (Haiku) suggests which model would fit; nothing is
  switched, the suggestion is only logged to `auto_schatten.jsonl`.
  `scripts/auto_auswertung.py` compares it with what actually ran. Off by
  default and without a switch in the UI (`"auto": {"schatten": true}` in
  `settings.json`).

### Fixed
- **Images no longer push the end of a reply out of view.** The chat scrolls
  smoothly and images load late; if you were at the bottom, you stay there.

## 6.0.2 — 2026-10-03

### Fixed
- **No more endless flicker after background jobs.** If `claude` exited
  while background tasks were still open (on its own, after the 30-minute
  limit, or killed), the run ended without a final event. The UI took that
  for a dropped connection, reconnected every second and rebuilt the chat
  from scratch each time: messages appeared, vanished and reappeared until
  the app was closed. The stream now always ends with an explicit `closed`
  event, and a run that ends during the wait sends `nachlauf_ende`.

## 6.0.1 — 2026-10-03

### Added
- **Demo video and screenshots in the README**, recorded in a demo
  installation with made-up data (`docs/screenshots/`).

### Fixed
- **Switching views starts at the top.** The content area kept the chat's
  scroll position, so the calendar opened halfway down and cut off the
  current week.
- **Skill names are readable in the list.** Name and description shared the
  row equally, so short names shrank to "d…". The name now comes first.
- **A skill's YAML header shows as a code block.** Read as Markdown, the
  `---` line turned `description: …` into a huge heading.
- **"★ global (all projects)"** in the English skill list instead of the
  German label.

## 6.0.0 — 2026-10-02

### Changed
- **One look: the rounded glass design.** Borderless panels, glass cards and a
  calm gradient behind them are now the only design, in all eight color
  themes. The old boxy terminal look is gone, and so is the `plasma` setting.
  Inter is the default font; the font picker still offers the others.

### Removed
- **WebGL Plasma** (liquid glass and the moving plasma field). It was buggy
  on NVIDIA cards. A stored "plasma field" background becomes Matrix rain,
  which is what it already showed without WebGL. `@cruxgarden/plasma-ui` is
  no longer a dependency.

### Fixed
- **The calendar marks today and the selected day again.** The glass cards
  covered both; today now has a full accent-colored edge, the selected day a
  tint.

## 5.8.0 — 2026-10-02

### Added
- **Folder picker reaches subfolders.** Projects kept in collection folders
  (`company/clients/…`) are now selectable: a breadcrumb bar, search across
  all levels, "Use this folder", recently used folders and keyboard control.
  Projects (`.git`, `CLAUDE.md`, `package.json`, …) are not expanded;
  `node_modules`, `vendor` and the like stay hidden.
- The bar shows `clients › project` instead of just `project`.
- `/folder` finds subfolders too, as `clients/project` if needed.

## 5.7.1 — 2026-09-30

### Fixed
- **The effort switch has a readable icon.** 🎚 showed up on macOS as a grey
  box with a cross; it is 💪 now.
- **The top bar shows the right version.** 5.7.0 still said "build 5.6.0".

## 5.7.0 — 2026-09-30

### Added
- **Claude Sonnet 5.5** replaces Sonnet 5 in the model list. Opus 5 is gone
  too — the list now only has current models (Opus 5.5, Fable 5.1,
  Sonnet 5.5, Haiku 4.5). A stored choice of a removed model, and old chats
  continued from the sidebar, move on to its successor.
- **Effort switch 🎚** next to the model picker, plus `/effort`: how
  thoroughly Claude thinks (`--effort`, low … max). Defaults to **high** —
  without it, Opus 5.5 runs at medium. Telegram and scheduled tasks use high
  as well.
- **Automatic fallback model.** If the chosen model is overloaded or
  unavailable, the reply comes from the next one (Opus 5.5 → Sonnet 5.5 →
  Haiku 4.5, and so on); the next message tries the chosen model again. The
  stats line shows which model actually answered.
- **Claude in Chrome** is switched on for chat runs (`--chrome`).

### Changed
- **The self-update no longer gives up on any local change.** Before, a single
  edited program file skipped the update for good — a second development
  machine silently fell behind. Now local changes stay as they are and the
  update runs as long as it does not touch them; a local change that is
  already on GitHub in exactly the same form is dropped first. Only a
  *different* change to a file the update also changes still skips the update,
  and then nothing is touched.

## 5.6.0 — 2026-09-29

### Added
- **Time next to every message.** The name line above each message now shows
  when it was sent (e.g. `21:14`, on other days `28.09. 21:14`; hovering shows
  the full date). Older chats get their times from the Claude transcript or
  the Hermes database.

## 5.5.0 — 2026-09-29

### Changed
- **Images and PDFs no longer stay on disk forever.** Deleting a chat now also
  deletes its attachments from `uploads/`, unless another chat or the
  background image in the settings still uses them. Once a day, attachments
  older than 7 days that no chat mentions anymore are removed as well
  (Telegram files, uploads that were never sent).

## 5.4.3 — 2026-09-28

### Fixed
- **Pasting images copied in the browser works again.** "Copy image" also puts
  a bare `<img>` on the clipboard as `text/html`; since 5.4.1 that counted as
  text, so neither the image nor any text arrived. HTML now only counts as text
  if it contains visible text.
- **Links from the desktop window no longer slow the browser down.** A browser
  started from a link inherited `GDK_BACKEND=x11` from the window and ran over
  XWayland without the graphics card (even YouTube stuttered). Links now open
  with the window's own setting removed.
- **Read aloud: long texts and errors.** Gemini gets up to 5 minutes instead of
  2 (long texts took longer and ended in a silent server error). Timeouts and
  the free tier's daily quota now show a clear message, and the chat shows the
  error as text next to 🔊 for 10 seconds instead of a 3-second ⚠.

## 5.4.2 — 2026-09-28

### Fixed
- With Plasma on, the update card ("Checking tools") no longer ends up hidden
  in the bottom-left corner behind the interface. The glass style forced
  `position: relative` on every glass card and overrode the card's fixed
  position; it now only applies to cards that don't position themselves. The
  card also gets an opaque background under Plasma, so the chat no longer
  shows through its text.

## 5.4.0 — 2026-09-25

### Added
- **Paste images with Ctrl+V in the desktop window.** WebKitGTK does not pass
  copied images to the page, so `desktop.py` now reads them from the clipboard
  itself (copied images and copied image files alike). Text still pastes as
  text.
- **Rounded glass design without a graphics card.** Where liquid plasma cannot
  run (no WebGL2, or software rendering), the plasma switch is offered as
  "Rounded glass design": borderless sidebar, top bar and input over a calm,
  static gradient in the theme colors. The "Plasma field" background is only
  offered where WebGL really runs.

### Fixed
- **Flickering in the Linux window (NVIDIA + Wayland).** The router dropped
  `?fx=low` right after start, so the full WebGL plasma ran on the CPU and
  flickered, getting worse the longer CONSTRUCT ran. The low-effects mode is
  now read once at load. In that mode the glass surfaces also skip
  `backdrop-filter`.
- Select boxes were drawn white by WebKitGTK; they now follow the theme.

## 5.3.1 — 2026-09-25

### Fixed
- When a provider fails via Hermes (quota used up, key rejected, service
  down, unknown model), the chat now shows a short hint in your language
  instead of Hermes' long English message with terminal commands (`/retry`,
  `hermes fallback add`) that do nothing in CONSTRUCT. On the Gemini free tier
  it also explains why tool tasks hit the limit quickly.

## 5.3.0 — 2026-09-25

### Fixed
- **Other providers now get Cody's persona and calendar too.** Until now only
  Claude runs received SOUL.md, USER.md and the upcoming events; with Gemini,
  ChatGPT, Ollama & co. (via Hermes) the assistant had no name, no character
  and knew nothing about the calendar. CONSTRUCT now writes the persona to
  `$HERMES_HOME/SOUL.md` (only if that file is missing, Hermes' default, or
  was written by CONSTRUCT — a SOUL.md you wrote for Hermes yourself is left
  alone) and attaches the calendar to every message; the chat history hides
  it again.

## 5.2.0 — 2026-09-25

### Changed
- **Voice input writes live.** The text now appears in the message field
  while you speak (Gemini 3.5 Transcribe Live over a WebSocket, the key stays
  on the server) instead of only after you stop. Each sentence is cleaned up
  after the pause — filler words disappear. Enter ends dictation, Esc discards
  it and restores the field; up to 9½ minutes per dictation.
- The WebSocket checks password protection and origin itself (HTTP middleware
  does not cover WebSockets).

## 5.1.0 — 2026-09-25

### New
- **Voice input** 🎤 next to the message field: click, speak, click again —
  the text lands in the field so you can correct it before sending (Esc
  discards). Gemini 3.5 Transcribe with the same key as read-aloud; filler
  words and false starts are left out.
- **Edit and resend now really rewinds.** ✎ on one of your messages lets Cody
  continue from exactly that point, as if the old version and everything after
  it had never happened (the session branches with
  `--resume-session-at`). The original goes to the archive, so nothing is
  lost.

### Changed
- Read-aloud and voice input share one Gemini client (`server/gemini.py`).

## 5.0.0 — 2026-09-25

A rebuild of the interface and the server structure. Settings, sessions and
data carry over; nothing needs to be set up again. Update with `git pull` (or
just restart — CONSTRUCT updates itself on start).

### New
- **Plasma** (⚙ Settings → Color theme): panels become liquid glass over a
  living color field, rendered with WebGL, in the colors of any of the eight
  themes. Without a GPU the same layout falls back to a CSS glass look.
  Behind the glass: the animated plasma field, the Matrix rain, your own
  image (dimmed) or a plain background.
- **Fonts**: pick Share Tech Mono, JetBrains Mono, IBM Plex Mono, Space
  Grotesk, Exo 2 or Inter — bundled, no requests to Google.
- **Read aloud** with Gemini TTS: 🔊 on every reply, optional auto-read,
  voice per language (German and English catalog), style prompt.
- Settings navigation on the left jumps to each section.

### Changed
- **Interface rewritten in React 19 + TypeScript + Vite** (`frontend/`). The
  built files are committed in `static/app/`, so running CONSTRUCT still needs
  no Node.js. Every view has its own address (`/chat`, `/calendar`,
  `/mail/accounts` …); views other than the chat load on demand.
- Markdown, code highlighting and fonts are bundled instead of loaded from
  CDNs — CONSTRUCT works fully offline.
- **Server split into modules**: `app.py` only assembles the app; the logic
  lives in `server/` with one router per area. Startup uses FastAPI lifespan.
- Repository tidied: internal modules moved to `server/`, Linux helpers to
  `scripts/linux/`. The README starts with which file to run.

### Removed
- The one-line installers `install.sh` and `install.ps1` — clone the
  repository and run `./start.sh` (or `start.bat`).
- The CRT scanline overlay.

### Fixed
- Resuming a broken Hermes session could crash on a missing import.
- Many small fixes found while comparing the old and new interface
  (scrolling, mail compose, Microsoft login polling, diary links, …).

### Development
- CI on every push: type check, lint, format, tests and an up-to-date build
  check for the frontend; pyflakes and pytest for the backend.
- 81 frontend and 29 backend tests.
