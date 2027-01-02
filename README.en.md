# NovelHelper

[简体中文](README.md) · English

A local-first tool for writing and managing novels.

## Highlights

- **Per-novel isolation**: characters, factions, items, maps and manuscripts are stored per novel and never mix.
- **AI workstation**: an operator console for your setting library. Describe what you want and the assistant lists, reads, creates, edits and deletes entries, shows the actions it took, and lets you roll back a whole round.
- **Manuscript panel**: text on the left, AI on the right. Ask the AI to rewrite the selection or the whole chapter; changes are highlighted in the text and you decide whether to keep or revert them. These conversations stay out of the workstation history.
- **Polishing agent**: one sentence is enough. It builds a requirement card and a plan, rewrites a sample paragraph for your approval, then rewrites in batches with layered review. Paragraph IDs plus source hashes keep edits in bounds; out-of-range output is dropped. It converges within 3 rounds by default (5 max), and you can keep, re-roll, revert or ask for more at any point.
- **AI stays an assistant**: the workstation organizes and edits settings only, never writes prose. Model and reasoning effort are picked per request before sending.
- **Any OpenAI-compatible API**: DeepSeek, OpenAI, OpenRouter, SiliconFlow, Moonshot/Kimi, Alibaba Bailian, Zhipu GLM, or a custom endpoint.
- **Two ways to get it**: an installable-free Windows EXE ([download](#download-and-run-windows-exe)) that needs no Python, or run from source with Python 3.10+ and a local virtual environment ([run from source](#run-from-source)).

## Quick start

- **Just want to use it**: download `NovelHelper.exe` from the [latest release](https://github.com/DreamInsight24/Novel-Helper/releases/latest), put it in a writable folder and double-click it. No Python, no installer — see [Download and run](#download-and-run-windows-exe).
- **Want to modify the code**: install Python 3.10+ (tick *Add python.exe to PATH* during setup) and double-click `run.bat` in the repository root. On first run it creates `.venv`, asks `y/N` before installing dependencies, then starts the app — see [Run from source](#run-from-source).
- **Heads up**: a fresh clone contains **only source code**. `.venv/` and the installed dependencies are not in the repository (`.venv/` is in `.gitignore`), so "clone and run" does not work. The first run always has to create a virtual environment and install dependencies — `run.bat` turns that into a single confirmation.

## Requirements

| Item | Requirement | Notes |
|---|---|---|
| OS | Windows 10 / 11 (x64) | Window mode and the EXE are only verified on Windows; `--no-window` just serves HTTP |
| Python | **3.10 or newer** | Only for running from source; the EXE does not need Python |
| WebView2 | Microsoft Edge WebView2 Runtime | Only for window mode; usually present on Windows 11 and recent Windows 10 — the app prints a download link if it is missing |
| Dependencies | `app/requirements.txt` | PyYAML is required; pywebview only for window mode; openai is optional (falls back to the standard-library `urllib` client) |
| Disk | ~3 MB of source, ~60–100 MB for `.venv` plus dependencies | A writable data directory is also needed (defaults: `app/data`, `app/workspace`) |
| Network | Needed once, to install dependencies | Afterwards only when calling the AI API |

## Usage notice

This tool is intended for lawful creative writing and learning only. Do not use it to produce or distribute illegal content, or to engage in anything that violates the law or public order and good morals. You are responsible for how you use it.

## Download and run (Windows EXE)

If you do not want to install Python, use `NovelHelper.exe` from GitHub Releases:

1. Open the [latest release](https://github.com/DreamInsight24/Novel-Helper/releases/latest) and download `NovelHelper.exe`.
2. Put the EXE in a folder you can write to, for example `D:\NovelHelper\`, and double-click it.
3. The app opens its own window (it does not launch a browser afterwards); the port is assigned by the system. A splash screen shows for about 1.2 s on start; closing the window stops the service.
4. The window is centered in the work area of the primary screen on every start and shrinks to fit smaller screens. Maximizing and closing still restores the default size and position next time.
5. The EXE is a windowed program: no console appears. On startup failure it shows a native dialog and writes to `log/`.
6. The EXE, the window title bar and the web favicon all use the same NovelHelper icon.
7. Windows 10/11 needs the [Microsoft Edge WebView2 Runtime](https://go.microsoft.com/fwlink/p/?LinkId=2124703). Windows 11 and recent Windows 10 usually ship it; if it is missing the app tells you how to install it instead of silently falling back to a browser.

The EXE is a single portable file — nothing to install. On first launch it creates `data/`, `workspace/` and `log/` next to itself; to upgrade, just replace the EXE. Keep those folders, or your settings, chat history and exports are gone.

> The binary is not code-signed, so SmartScreen may warn about an unknown publisher. After confirming the file came from this repository's Releases, choose "More info → Run anyway".

If the EXE folder is not writable, point `NOVELHELPER_HOME` at a writable folder:

```powershell
$env:NOVELHELPER_HOME = "D:\NovelHelperData"
.\NovelHelper.exe
```

You can verify the installation and that the data directory is writable at any time:

```powershell
.\NovelHelper.exe --check
```

## Run from source

The repository ships source only: `.venv/`, installed dependencies and `app/data/` are not committed (all are in `.gitignore`). Pick either path below — both require creating a virtual environment and installing dependencies once.

### Option A: one-click script (recommended)

Double-click `run.bat` in the repository root, or run it from a terminal:

```bat
run.bat
```

The script:

1. finds a usable Python (tries `py -3`, then `python`) and checks that it is 3.10 or newer;
2. creates `.venv` if it is missing, or reuses the existing one;
3. checks dependencies (`import yaml, webview`) and, if any are missing, asks `y/N` **before** running `pip install -r app\requirements.txt` — it never installs into your system Python behind your back;
4. starts `app\run.py` with the `.venv` interpreter and forwards your arguments unchanged.

Common invocations:

```bat
run.bat                  :: open the desktop window
run.bat --no-window      :: serve HTTP only (the console prints the address)
run.bat --port 9000      :: use a fixed port
run.bat --debug          :: developer mode with data isolated in app\debug
run.bat --reinstall      :: force a dependency reinstall (this argument is not forwarded)
```

When you double-click the script (no arguments) it pauses after the app exits so you can read an error; called with arguments it returns the exit code straight away, so batch files and CI can chain it.

### Option B: manual steps

```powershell
# 1. create the virtual environment (once)
py -3 -m venv .venv

# 2. install dependencies (once; re-run when the manifest changes)
.venv\Scripts\python.exe -m pip install -r app\requirements.txt

# 3. start
.venv\Scripts\python.exe app\run.py
```

Activating the environment first (`.venv\Scripts\activate`) and running `python app\run.py` is equivalent. Installing into your **system** Python is not recommended: package versions collide between projects and are hard to reproduce.

### Dependencies

| Package | Required? | Purpose |
|---|---|---|
| `PyYAML` | Required | Parsing configuration and localization files |
| `pywebview` | Window mode only | Desktop window (pulls in pythonnet on Windows); skip it if you only use `--no-window` |
| `openai` | Optional | Uses the official SDK when present, otherwise falls back to the standard-library `urllib` client |

Upgrading the code normally does **not** require reinstalling dependencies; only reinstall when `app/requirements.txt` changes. `run.bat` re-checks on every start.

### Troubleshooting startup

| Symptom | Fix |
|---|---|
| `No usable Python found` | Install Python 3.10+, tick *Add python.exe to PATH*, or use the `py -3` launcher |
| Python older than 3.10 | Install a newer one with `py -3.12`, then run `run.bat` again |
| "Unable to load the pywebview desktop component" | Dependencies did not land in `.venv`: `.venv\Scripts\python.exe -m pip install -r app\requirements.txt` |
| A WebView2 install prompt appears | Install the [Microsoft Edge WebView2 Runtime](https://go.microsoft.com/fwlink/p/?LinkId=2124703), or run `run.bat --no-window` and open the address in a browser |
| Port already in use | Use `run.bat --port 9000`, or clear the fixed port in the config and go back to automatic allocation |
| `pip install` hangs or fails | Retry with a mirror: `.venv\Scripts\python.exe -m pip install -r app\requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple` |

Details for a failed start are in the newest file under `log/`; `run.bat --check` runs the built-in installation check.

### Command-line options

```bash
python app/run.py                  # open the desktop window
python app/run.py --port 9000      # use a fixed port for this run
python app/run.py --no-window      # serve HTTP only (the console prints the address)
```

The first start opens the [first-run guide](#first-run-guide): language, API settings and API key, model. It can be skipped and configured later from the gear button in the bottom-left corner.

Without `--port` the app reads the port settings from `app/data/config.json`. The default is `port_mode=auto`, which lets the system pick a free port; a fixed port that is already taken makes the app exit with an error instead of silently switching. `--no-browser` still works but is deprecated and behaves like `--no-window`.

## First-run guide

The first launch walks you through two steps:

1. Language: pick from the list with live preview. Some initial presets (element templates, custom sections, default record names, map row/column names) are generated and saved in that language; switching languages later does not rewrite them.
2. API settings: choose a provider preset or enter a custom OpenAI-compatible URL, fill in the API key, fetch or type the model list, then pick a default model and reasoning effort.

You can go back a step. The API step can be skipped and reopened later from Settings → Setup wizard.

## Daily use

- The left sidebar can be collapsed: a handle sticks out from the middle of its right edge. After collapsing, the sidebar disappears and the handle sits on the left window edge; clicking it again expands the sidebar and the arrow flips. The choice is remembered.

### Library

- Novels are shown as portrait cover cards with the title and author only. Click a card to open the novel; right-click for "Edit info / Delete" — open, rename and delete buttons are gone from the card.
- Without a cover image, each novel gets a generated geometric cover with a hue derived from its id, so the palette stays stable across reloads and sorting.
- "Edit info" can set, replace or remove the cover: pick an image and it opens a framing dialog where you can drag, scroll or use the slider to zoom, always filling the frame; on confirm it is cropped to a 3:4 cover. PNG / JPEG / WebP, up to 24 MB. The file is stored in the novel's own data folder and goes to the recycle bin with it when the novel is deleted.
- Search and sorting (last edited / created) still work; the active novel carries an "Active" badge on its cover.

### Creating a novel

- Pick a starting mode, which decides how many setting sections and fields you face at first:
  - **Simple**: characters only, with a minimal field set (role, personality, background, relationships).
  - **Normal**: characters plus world settings, with trimmed field templates.
  - **Expert**: every setting section, still with trimmed templates to expand as needed.
- The mode only affects the initial layout; open more sections or edit templates later in "Setting management". Existing novels are untouched.

### Settings

There is exactly one entry point: the gear button in the bottom-left corner. **API, key, models and appearance are global** — switching novels never switches the model.

- Choose DeepSeek, OpenAI, OpenRouter, SiliconFlow, Moonshot/Kimi, Alibaba Bailian, Zhipu GLM or a custom endpoint.
- URL and key can both be typed manually; custom or local endpoints may leave the key empty.
- "Fetch available models" reads `/models` from the current URL; you can also maintain the list by hand.
- The DeepSeek preset currently offers `deepseek-flash` and `deepseek-v4-pro`.
- Set the default model, reasoning effort and timeout.
- **Port**: choose automatic or fixed in Settings → App; it takes effect on the next start. `--port` overrides it once.
- "Test connection" sends one very short request and never writes to history.

### AI workstation (novel management assistant)

The workstation is not a writing desk but an **operator console for the setting library**: say what you want, and the assistant looks things up, tidies them and writes them into the right section; if it gets something wrong, roll the whole round back.

- **One prompt, no modes**: no more writing-mode picker — a single long system prompt, just say what you want.
- **Edits settings directly**: list, read, create, modify and delete entries, and list chapter titles to check the timeline; several lookups and edits can happen in one round.
- **Visible actions**: the operations of the round are listed above the reply (look up / create / modify …) and can be expanded for per-step details; once the reply appears they fold into a one-line summary, failed operations are not shown, and "N changes this round" is displayed.
- **Whole-round rollback**: snapshots are written to `data/novels/<id>/assistant_journal.json`; "Undo this round" reverses them — created entries are deleted, edits restored, deletions written back.
- **No prose**: the prompt forbids writing novel prose; drafting belongs to the manuscript panel.
- **Settings and requirements**: the drawer lets you pick the setting entries and attachments for this request and add extra instructions; the actual request and "Preview what will be sent" use the same material. If an attachment cannot be read, sending stops and names the file.
- Conversations live on the left of the page: "+" starts a new one (reusing the current empty one), clicking a history entry switches to it, "⋯" renames or deletes it. On narrow screens the list becomes a row of cards above the page.
- The composer sends with Ctrl+Enter; the model and reasoning menus sit next to "Send". Each conversation keeps an unsent draft and carries up to 8 complete rounds (60,000 characters total) of context.
- While generating, "Send" becomes "Stop" and stays visible from other pages; after stopping, this round's changes can still be undone.

### Settings and import

- Setting pages now show tabs for open settings, navigable with the wheel and left/right arrows. The "Settings directory" button opens a window with every setting in the current section: category index, search, drag-to-reorder, and the multi-select move for Other settings. Closed tabs can be reopened from the directory. Character inventory and map region pickers keep the top strip.
- Information groups inside a record (e.g. "identity", "appearance") can be reordered by dragging the handle or with Alt + ↑/↓; the button on the right deletes the current group. Deleted groups can be restored ("restore last" or "restore all"), keeping values, nesting and position, until you leave the section, switch novels or reload.
- "New" creates and selects an entry immediately so you can rename it. New entries use the section's full element template; edits never touch other entries or the template. The character section's "New character" first asks for a source: a blank character, or an entry imported from a global character card.
- The editor has four tabs — Content / Images / Networks / More: category, tags, notes and template info on Content; the body is the "other / supplementary" text. The Images tab is a gallery for setting images, supporting multi-file upload, per-image names and per-image removal; a character avatar is added there under the default name "Portrait", and old avatars / single reference images migrate into the gallery on open. When a character is imported from a card, its card image is copied into the novel and displays normally. The Networks tab lists the networks that contain the entry and lets you open or create one; More keeps source, structure editing, moving and deleting. Item tags support filtering; categories are managed from the page header, and deleting a category leaves its entries uncategorized.
- Setting titles show only the name; identity notes (the old bracket text) become small chips in the directory and are omitted from relationship-network nodes and thought-map setting blocks.
- Markdown bodies support cross-block selection: drag from one line to another, Shift-click the first and last lines, or press Ctrl+A, then Backspace removes all selected blocks at once.
- Faction members still have their own list with search, inline creation, role notes and two-way navigation; character–faction links are drawn as nodes and links in the relationship networks. Legacy free-text relations are kept as-is and are not converted by name.
- Element metadata (the old template) moved to Setting management → section → Edit, next to the section name and description. Field groups can be added, removed, nested, reordered, toggled, exported as template JSON, and used to backfill missing fields in existing entries without overwriting values.
- JSON import lives under Setting management → Import settings: choose the target section, then pick a file from the import folder or from disk. Map JSON is imported there too.
- Markdown / TXT (case-insensitive extensions) can be imported into "Other settings" from disk or from the current novel's import folder. A file without headings is imported whole; empty files create nothing.
- Map JSON requires `rows`, `cols`, `cells` and `regions`. Entries with the same name are merged; the format is documented in the in-app "?" help.
- New bodies, summaries, character-faction relations and network links feed the AI context; legacy element fields and notes are preserved, and import/export supports the new body and summary.

- Left sidebar setting items can be renamed and dragged (a section with children moves together); names and order are stored in the same section config used by Setting management.
- A new novel's initial sections come from the creation mode: simple = characters, normal = characters + world, expert = everything, all with trimmed templates. Hiding a section is independent per section and can be changed later; old novels keep their previous layout.
- Imports are parsed server-side against the current novel's workspace, and a `backup_<timestamp>/` snapshot of the export folder is written first; failures roll back. Duplicate export names are numbered, overwriting an external path needs confirmation and keeps one `.bak`.
- The workstation lets you pick model and reasoning effort per request; "target length" can be limited or unlimited and is not sent when unlimited.

### Relationship networks

The "Relationship network" entry at the bottom of the **Settings** group replaces the old single-graph relationship network: one novel can hold any number of named networks (for example "Liu Ruyan's friends" and "Liu Ruyan's colleagues"), each with its own nodes, links and layout.

- Nodes are either setting entries picked from characters, factions, items, world settings and so on, or "text notes" that belong to that network only. One entry can appear in several networks; characters such as a friend A or a colleague B who have no independent setting can be represented by text notes.
- Drag nodes to move them, drag the background to pan, scroll to zoom. "Add node" adds a setting entry or a new text note. "Connect" then click the start node and the target node; name the relationship, pick a direction and add a note. Click a link to edit it, right-click a link or a node to edit or delete it. Deleting a node also removes its links; the setting entry itself stays. A deleted setting is shown as "Deleted entry" so you can clean the network up.
- The left list holds every network: create, rename, duplicate and delete, and it collapses to an edge handle. Double-click a setting node to open that record.
- The network page fills the right-hand workspace (the left list can collapse); there is no extra bordered rounded panel inside the page. Node titles use the setting name without identity notes.
- The Relations tab of an entry is now its relationship networks: it lists the networks that contain the entry, lets you switch between them to see the entry's direct links in each network, and offers "New network around this entry". That is only a creation default — the node is placed in the centre and named after the entry; the network is not bound to it afterwards.
- Old "Add relation" data is not lost: the first time an old novel is opened, the links in `relations.json` are converted into one ordinary network. The old network page, the add-relation dialog and the old relation graph are no longer shown; faction members stay as they are.
- Data lives per novel in `data/novels/<id>/networks.json`: every network owns its node positions, text notes and links. Deleting or hiding a setting section never deletes a network, and structurally invalid links are dropped when saving. The AI context now reads the networks: each selected entry lists, per network, the entries directly linked to it (name, direction, type, note), without expanding the other side's body.

### Thought map

"Thought map" under the **Writing** group is a separate feature, independent of the relationship networks: it plans the story from above with two-dimensional, Scratch-like puzzle blocks that snap events, scenes, constraints and hints into story lines. The two features share neither data nor page code.

- One novel can hold several named maps (for example "Main line", "Foreshadowing"), switched from the left list. Blocks have tabs on their right and bottom sides and notches on their left and top sides, so any side can join. Drag a group, long-press one block to detach it (or Ctrl+click, ⌘+click on macOS), and drag it near another group: the matching edges highlight when aligned, and releasing snaps and merges them. Use each group's + to add more blocks. The page fills the right-hand workspace, and setting block titles omit identity notes.
- Block types Event / Scene / Constraint / Hint / Note are presets, and you can also enter any custom type. Blocks can be edited, deleted or start a group of their own, and Link connects any two blocks or whole groups with a direction and note.
- Any top-level block can hold several setting entries (characters, factions, items, world settings and so on) — for example showing which characters are in that scene, or which factions an event involves. The insert action lives only in a block's context menu and its details panel. A setting block's title and category always come from the setting entry itself; only its supplement is stored in the map. Setting blocks are isolated from the relationship networks: they reference settings and never change the setting library or `networks.json`.
- The map list supports create, rename, duplicate and delete, and collapses to an edge handle. Data lives in `data/novels/<id>/thoughtmap.json`, completely independent from `networks.json`. Old card or horizontal-group maps from earlier development builds upgrade automatically on read.
- The AI novel-management assistant can list, read and operate thought maps (create maps, add blocks with custom types, insert settings, move, link and unlink), and its map changes can be undone together with setting changes for the whole turn.

### Global character cards

- Character cards live below the library on the home page and work without any novel. They support name, gender, role, age, tags, summary and notes, with search and sorting.
- A portrait card shows the image in its top 3/5 and the basics in the bottom 2/5; click to view and edit on the right, Esc to close, and deletion asks for confirmation with focus on Cancel.
- Data is fixed at `app/data/cards.json` and images at `app/data/card_images/`; cards store only the file name. PNG/JPEG/WebP up to 2 MB; a built-in default image is shown when nothing is set.
- Cards are not tied to a novel, do not participate in the novel's AI context, and are not implicitly synced with novel characters. Snapshots are written to `app/data/card_backups/` before editing; images are kept after deletion so snapshots can be restored.
- "New character" in a novel can import from a card: name, gender, age, role, summary, tags and notes are copied into the novel's character entry (gender, age and role fill matching template fields; the rest goes into the supplementary description). Import is one-way — the two sides never sync afterwards.

### Manuscript panel

The manuscript panel belongs to the **current novel** and has nothing to do with workstation conversations. Drafts, revision sessions and bound files are stored per novel.

- Layout is "text left, agent right": the right panel behaves like a polishing agent wired into the editor and shows the current revision session when opened.
- The chapter strip on top is collapsed by default; click the title to expand. Each chapter is a portrait card and long names wrap to three lines at most. "+" on the right creates a blank chapter (default name "Chapter N") at the end and opens it, no AI needed. Chapters produced by a full writing run appear there too, with "from conversation" to jump back to that session. Right-click to rename; only the drag handle in the card's top-left reorders (Alt + ← / → also works), so pressing the card does not start a drag. The order lives in `.chapters.json` in the output folder.
- "Text tools" gathers cleanup and find/replace; with a selection they act on the selection, otherwise on the whole chapter. Editing, cleanup and replacement support undo/redo.
- The toolbar has AI assist, undo/redo, save, save-as-TXT, "Export whole book" and "Import into chapters"; chapters save their raw text and duplicate names are numbered. The draft is autosaved; once bound to a file it is written to disk 1.5 s after you stop typing, and on leaving the page. The footer excludes empty lines from the line/paragraph counts.
- "Export whole book" merges the chapters in their current order into one file: TXT, Markdown or Word (.docx). It generates a title page (title, author, summary), chapter headings (`001-title` becomes "Chapter 1 Title") and indented paragraphs; in Word each chapter starts on a new page. Files go to the export folder and duplicate names are numbered. Headings and the author line follow the current UI language.
- The AI panel is taller than before and the text column grows to match. Drag the grip at the bottom of the panel to resize (down = taller), use ↑/↓ when focused, or double-click to reset; the height is stored in the draft.
- AI assist is the polishing agent, with no separate "quick rewrite": describe the change in the input box. With a selection it edits the selection, otherwise the current chapter. The input grows to about 180 px as you type.
- The agent first returns a requirement card and a plan, then rewrites one sample paragraph for approval; after approval it rewrites in batches, highlighting changes in green while the text stays read-only. Failed review triggers a targeted rewrite until it converges or hits the round limit.
- You decide the final version: "Keep this / Try another / Revert". Keeping records an undo point. A new revision cannot start before the current one is confirmed, and both the session and the pending diff survive a reload.
- Model and reasoning menus are shared with the workstation and apply to the next request; stopping leaves the text untouched. The manuscript panel never writes into the workstation history.
- Results generated in the workstation can be appended to the end of the draft; when a file is bound it is saved as usual.

### Polishing agent

AI assist has exactly one mode, moving through "wish → requirement card → sample → batch → review → confirm" and suited to situations where you would rather not spell out every rule.

- **Wish-style input**: "Make the opening of this chapter tenser" is enough. The system writes a one-line requirement card (scope, goal, style, keep, forbid) and asks at most one multiple-choice question when the wish is too vague. A selection is edited when present, otherwise the current chapter.
- **Sample first**: only one representative paragraph is rewritten and diffed; press "Looks right, continue" to go batch, or ask for "more colloquial", "another direction" or skip the sample.
- **Paragraph protocol**: every paragraph has a `paragraph_id` and a source hash; **one newline is one paragraph** and blank lines are just spacing. Later rounds only accept structured edits for target paragraphs; full-text replies, non-target paragraphs and out-of-range content are dropped with a warning, and hash mismatches are rejected. Missing paragraphs, empty replies or bad JSON are retried once, then flagged for manual review without blocking other paragraphs.
- **Layered review**: local (does it follow the direction), consistency (characters, names, settings, timeline, flow) and global (voice and goal fulfilment, enabled for short pieces or explicit requests), producing a structured issue list and a `next_instruction` that drives the next round's targeted edits.
- **Rounds and convergence**: soft limit 3, hard limit 5 by default. It stops when issues stay unchanged for two rounds, the diff is tiny, or A→B→A oscillation appears, offering "accept current", "change strategy" or "keep the issue list". Round 5 never continues automatically.
- **Confirm and roll back**: after review the full diff is shown and you choose "keep / try another / revert to previous / revert by paragraph / ask for more". Sessions survive reloads and restarts. "Just change it, no confirmation" skips the sample and step-by-step approval but still keeps the final diff and rollback.
- **Context control**: short and medium pieces may start with the full text; later rounds use a stable append-only summary, the target paragraph's neighbourhood and global constraints. Long works never send the full text.
- **Configuration**: `config.revision` controls `sample_first`, `soft_rounds`, `hard_rounds` (1–5), `global_review` (`auto` / `always` / `off`), `full_text_limit`, `max_targets` and more. Sessions are stored per novel under `data/novels/<id>/revisions/` with every round's diff, issue list, candidates and rollback snapshots.

## Data and logs

When running from source, the first start creates:

```text
app/
├── data/
│   ├── config.json       global config and active novel id
│   └── novels/           per-novel settings, modes, history, config and sessions
├── workspace/
│   └── novels/           per-novel import, export, text and manuscript workspace
└── ...
log/
└── novelhelper.log       operations, AI traffic and errors
```

When running the EXE, the folders sit next to the EXE:

```text
NovelHelper.exe
├── data/
│   ├── config.json       global config and active novel id
│   └── novels/           per-novel data, config and sessions
├── workspace/
│   └── novels/           per-novel import, export, text and manuscript workspace
└── log/                  operations, AI traffic and errors
```

PyInstaller unpacks program files into a system temp folder, but data is never written there, so every start continues with the same library. Use `NOVELHELPER_HOME` to move the whole runtime folder, or `NOVELHELPER_DATA` to move only the data directory.

Each start creates `log/novelhelper_YYYYMMDD_HHMMSS.log` and keeps the 10 newest files. API keys are never written to logs.

Conversation history stores only pointers to setting entry IDs rather than full copies; dangling pointers are skipped when reading.

## Developer debug mode

Debug mode can only be started from the command line. It uses a separate `app/debug/` (next to the EXE for the packaged build) for data, output and logs, never sharing with the normal build, and shows a `DEBUG` badge in the UI.

```bat
run.bat --debug
run.bat --debug --port 8790
```

This is equivalent to `.venv\Scripts\python.exe app\run.py --debug` (using `run.bat` saves you from remembering the virtual-environment path).

Debug mode also uses automatic port allocation by default; `--port` picks a fixed port for the run. Remove everything debug mode produced with:

```bat
.venv\Scripts\python.exe app\run.py --clean-debug
```

`app/debug/` is in `.gitignore`.

## Self-test

```bat
.venv\Scripts\python.exe app\selftest.py
```

The self-test uses a temporary directory, does not touch the network and leaves real data alone.

## Building the Windows EXE

This project keeps exactly one packaging route: a single-file [PyInstaller](https://pyinstaller.org/) build described by `NovelHelper.spec`. It bundles Python, the `openai` and `pywebview`/pythonnet dependencies, icons, the splash screen and web assets into one `NovelHelper.exe`. The EXE uses the window subsystem (`console=False`), so double-clicking never shows a console. The only batch file in the repository is `run.bat`, the source launcher described in [Run from source](#run-from-source); no other packager config is maintained.

### Local build

Requires Windows 10/11 x64 and Python 3.10 or newer, run from the repository root. Windows EXEs must be built on Windows — cross-building from Linux/macOS is not supported.

A clean virtual environment is recommended so unrelated packages on the build machine cannot trigger PyInstaller hooks:

```powershell
# 1. create the environment and install runtime + build dependencies
python -m venv .venv
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r app\requirements.txt -r requirements-build.txt

# 2. build the single-file EXE
.venv\Scripts\python.exe -m PyInstaller --clean --noconfirm NovelHelper.spec

# 3. verify the result
.\dist\NovelHelper.exe --check
.venv\Scripts\python.exe scripts\exe_smoke_test.py .\dist\NovelHelper.exe
```

The result is `dist\NovelHelper.exe`, ready to copy to another Windows machine. `build/` and `dist/` are in `.gitignore` and never committed.

Start the window manually once more to confirm the splash shows for about a second, the window is centered and fits the screen, the icon is right, the home page loads, WebView2 works and the process exits when the window closes:

```powershell
.\dist\NovelHelper.exe
```

`--check` and `exe_smoke_test.py` verify bundled resources, version, service mode, and config/history persistence; the smoke test uses a temporary directory and leaves real data alone. If WebView2 is missing the app prompts to install the runtime instead of falling back to a browser.

Because the EXE is a windowed program, PowerShell may return before `--check` finishes. To wait and read the exit code:

```powershell
$check = Start-Process .\dist\NovelHelper.exe -ArgumentList '--check' -Wait -NoNewWindow -PassThru
$check.ExitCode
```

If an unrelated third-party hook breaks the build, delete `.venv` and rebuild the clean environment as above; if an EXE in `dist` is running, close it and rebuild.

If it fails at runtime with `Could not create temporary directory!`, the ACL of the EXE folder does not allow PyInstaller to create its temp unpack folder. Copy the EXE to a normal writable folder (e.g. `D:\Temp`) and retry — the build itself is fine.

If it shows "Unable to load the pywebview desktop component. Please reinstall dependencies (pip install -r app/requirements.txt)", the Python used for the build did not have pywebview, so the EXE simply contains no desktop component. The folder you copy the EXE to is irrelevant: a one-file EXE unpacks its dependencies into a temp folder. Make sure `pyinstaller` comes from `.venv` (`where.exe pyinstaller` should point inside `.venv\Scripts\`, not your global Python) and rebuild with `.venv\Scripts\python.exe -m PyInstaller --clean --noconfirm NovelHelper.spec`. The spec now aborts the build when pywebview/pythonnet are missing instead of quietly producing a broken EXE.

### Automated builds on GitHub Actions

`.github/workflows/build-windows.yml` builds:

- on manual `workflow_dispatch`;
- for pull requests touching `app/`, `scripts/`, the spec or the workflow (artifacts only);
- on `v*` tags, where it creates a GitHub Release with the EXE and a SHA-256 file.

Locally you can run `python scripts/exe_smoke_test.py dist\NovelHelper.exe` for an isolated EXE smoke test (`--check`, version, service mode, config persistence and restart).

Releasing a version:

```bash
git tag -a v2612.3 -m "v2612.3"
git push origin v2612.3
```

The workflow first verifies that the tag matches `novelhelper._version.APP_VERSION` (it fails otherwise), then runs the desktop/port tests, the self-test and the EXE `--check` / `--no-window` smoke tests before uploading artifacts and creating the release.

Finished builds are downloadable as `NovelHelper-windows-x64` under Actions → Artifacts, or directly as `NovelHelper.exe` from Releases.

## Privacy

- The service listens on the local machine only by default. Do not expose it to the internet without protection.
- API keys are stored only in the local `config.json` (`app/data/config.json` when running from source, `data/config.json` next to the EXE for the packaged build).
- `app/data/`, `app/workspace/` and `app/log/` are in `.gitignore`.

## License

This project is licensed under the [GNU General Public License v3.0 or later](LICENSE) (GPL-3.0-or-later).

- Copyright: Copyright (C) 2026 DreamInsight24 and NovelHelper contributors.
- You may use, copy, modify and redistribute the project under the terms of GPL-3.0: keep the copyright and license notices, mark your changes with dates, publish modified versions under the same license, and provide the corresponding source when distributing binaries such as `NovelHelper.exe`.
- The project is provided "as is", without warranty of any kind. See [LICENSE](LICENSE) for the full text.

### Corresponding Source

Under GPL-3.0 section 6, the corresponding source distributed with the binaries is this repository:

- Source: <https://github.com/DreamInsight24/Novel-Helper>
- Build config: `NovelHelper.spec`; build workflow: `.github/workflows/build-windows.yml`
- For the source matching a specific released `NovelHelper.exe`, check out this repository at that release's tag.
