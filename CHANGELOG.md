# Changelog

All notable changes to rokaru. Version is shown on the start screen and in the
sidebar.

## [0.23.1] - 2027-01-02

### Changed

- Clarified that Ghostty is optional and documented how inline images use
  Kitty graphics, Sixel or coloured Unicode blocks depending on the terminal.

## [0.23.0] - 2027-01-02

### Added

- Inline image previews, galleries and before/after comparisons. `view_image`
  accepts `previewOnly` and `compareWith` for local images. Recent previews
  can be restored from saved sessions, subject to size limits.
- Horizontal task meters with per-turn history, optional subtask counts and
  blocked or failed states. Multi-operation turns show a summary.
- `/sidebar`, `/queue`, `/queue clear` and a clickable **Jump to latest** link.

### Changed

- Tool output starts collapsed. Related calls share one line; click to inspect
  details or use `ctrl+o` for all tools. Failures remain visible by default.
- Enter during a turn queues follow-ups and attachments for the next model
  round or turn. Stopping manually discards pending follow-ups.
- The sidebar opens by default at 80 columns instead of 120. New `ui` options
  control grouping, expansion, timings, error details, previews and meters.

## [0.22.4] - 2026-12-31

### Fixed

- **esc reliably interrupts a working turn.** Pressing **esc** while the agent
  is working now opens the interrupt chooser ahead of any open overlay panel,
  palette or find navigation (previously the first esc(s) just closed the
  panel), and a second **esc** stops the turn. **Esc** during a permission
  prompt now denies it *and* stops the turn (previously it only denied that
  one prompt, so a model issuing repeated tool calls could outlast esc).
  Submitting plain text while busy now shows a "busy — esc to interrupt"
  toast instead of silently doing nothing (the draft is kept).

### Added

- **Thinking timeout (`agent.thinkingTimeoutMs`, default 90s).** A stream may
  spend at most this long before its first visible content or tool call —
  reasoning and prefill progress don't extend the deadline. On expiry the
  stream is aborted, an "answer now" note is injected and the request retried
  (up to twice per turn); if the model still hasn't responded the turn stops
  cleanly with a notice. Set `0` to disable, or raise it for models that
  legitimately deliberate longer.

## [0.22.3] - 2026-12-30

### Fixed

- **oMLX 0.8.9 compatibility.** Truncated tool calls are now handled safely:
  oMLX 0.8.9 reports a tool call cut off by `max_tokens` with
  `finish_reason: "length"`, and rokaru discards the whole batch (never
  executing partial-JSON arguments or entering it in history) with a clear
  "raise `sampling.maxTokens`" notice instead of running it. Invalid sampling
  parameters (HTTP 400 in oMLX 0.8.9) are surfaced immediately with a
  config-pointing message instead of being retried. Both fixes apply to cloud
  models too. oMLX 0.8.9's new per-model `additional_aliases` are now
  recognised everywhere a primary alias is (model warm-up, sidebar residency,
  session resume, context-limit lookup); older oMLX servers are unaffected.

## [0.22.2] - 2026-12-20

### Fixed

- **Resumed sessions keep their `/net` state.** The network toggle is now
  saved in the session snapshot and restored on resume (the resume toast
  notes `🌐 network on`), instead of silently reverting to the config seed
  after a relaunch — sandboxed bash previously lost network with a bare
  `(deny network*)` profile (instant curl DNS failures) even though the
  user had granted full tool permissions. Snapshots written before this
  field existed load with network off until `/net on` is run once.

## [0.22.1] - 2026-12-20

### Fixed

- **`/net on` no longer prompts for every bash command.** The session network
  toggle is now a capability toggle only: it lifts the sandbox network deny,
  and bash permission approvals work as usual while it's on — a remembered
  "always allow" or `/allow-all` now sticks instead of being overridden on
  every call (including purely local follow-ups such as grepping a downloaded
  file). The permission prompt's "will ask every time" banner and the
  always-allow option's "(won't apply while 🌐 net is on)" suffix are gone.

## [0.22.0] - 2026-12-19

### Added

- **Session network toggle (`/net`).** Bash commands have no network by
  default; `/net on` (or `sandbox.network: true` in config) enables it for
  the session — the prompt footer shows 🌐 net — so the agent can `git push`,
  `curl` or install packages. Every networked command prompts for approval:
  remembered approvals and `/allow-all` never cover them, and the permission
  prompt warns that the command can reach the internet. Git remotes
  authenticate through your ssh-agent (`SSH_AUTH_SOCK` passes through only
  while network is on) or your credential helper via the Keychain; `~/.ssh`
  stays denied. Write confinement and sensitive-path denies apply unchanged
  in both modes.

### Changed

- **Post-edit diagnostics run sandboxed.** The project check after edits
  previously spawned unsandboxed with the full environment; it now uses the
  same sandbox profile and scrubbed env as the bash tool (respecting `/net`).

## [0.21.2] - 2026-12-19

### Changed

- **Panels overlay the chat.** The model picker, `Ctrl+P` palette, sessions,
  MCP, skills, themes and changes panels now float over the still-visible
  chat and sidebar (which keep streaming underneath) instead of replacing
  the whole screen.
- **Menus stay usable while the agent works.** Slash commands run
  immediately mid-turn and the `/` menu can be navigated while busy; plain
  prompts typed mid-turn are still queued. Disruptive actions (applying a
  model, resuming a session, compact, retry, privacy-check) still wait
  until the turn ends. **Esc** closes an open panel before opening the
  interrupt chooser.

### Added

- **Live theme preview.** In `/themes`, `↑`/`↓` recolour the chat behind the
  panel instantly so each palette can be judged against the real UI.
  **Enter** applies and saves the theme; **esc** restores the theme that was
  active before the panel opened.

## [0.21.1] - 2026-12-19

### Fixed

- **Inline image tags.** Dragging an image file onto the terminal (or pasting
  its path) now inserts a highlighted `[Image N]` tag at the cursor inside the
  text box instead of the raw path, matching OpenCode. The image is sent with
  the message when you submit, and deleting the tag detaches it. `/image
  <path>` now inserts the same inline tag. Removed the pending-image chips
  above the prompt.

## [0.21.0] - 2026-12-15

### Added

- **Custom answers in the question tool.** The question panel now has an inline
  custom-answer editor for both single-select and multi-select questions
  (multi-select can accumulate custom answers). Typing jumps straight into the
  editor, rows support mouse clicks, and Enter/Esc semantics are fixed.

### Changed

- **OpenCode-style session screen.** Turns and tools no longer collapse by
  default: read-only tool groups stay as one-line summaries and `Ctrl+O` toggles
  expansion. Pill headers, emoji-style glyphs and boxed tool cards are replaced
  with inline tool rows, flat diff blocks and borderless reasoning/todos. The
  sidebar is now borderless sections but keeps its colour-coded values: the
  context meter grades green→amber→red with usage, and TTFT/TPS values are
  coloured by health.
- **Native markdown, code and diff rendering.** Assistant text, code and diffs
  now use OpenTUI's native renderers with a theme-derived `SyntaxStyle`; the
  custom Markdown/Code/syntax/highlight renderers are removed. Ordered lists,
  links and tables render natively, and diffs switch to a split view on wide
  terminals.
- **Muted semantic theme layer.** A semantic theme layer derives the UI palette;
  the default `onyx` theme is retuned, and custom themes remain compatible.
- **Prompt panel and single-row statusline.** The prompt box border is coloured
  by mode (muted amber for build, blue for plan) with a `build`/`plan · model`
  footer inside the box, so the active mode is always visible. The statusline
  below shows workspace/activity on the left and context/branch/perf on the
  right. The sidebar auto-hides below 120 columns, and startup is toned down.

### Fixed

- **Statusline overflow at narrow widths.** The right side drops the `ctrl+p`
  hint below 80 columns, while the left activity/prefill/workspace text
  truncates to fit, so it no longer overlaps the right side.
- **Selection fill stuck on question/permission rows.** Rows the cursor had
  visited stayed filled with the selection colour (muted text on olive was
  unreadable). Deselected rows now explicitly clear their background.
- **Assistant messages inside a bordered box.** The unconditional border style
  drew a full border around assistant messages despite `border={false}`; only
  user messages get their left accent bar now.

## [0.20.3] - 2026-12-08

### Fixed

- **Mangled transcript lines.** Carriage return, vertical tab and form feed in
  captured terminal output are now turned into newlines instead of being
  deleted, so progress/overwrite output (e.g. `10%\r55%\rdone`) no longer
  collapses onto a single mashed line.
- **Long tool output overflowing the panel.** Tool results are wrapped to the
  transcript's actual width before rendering, so very long lines are no longer
  under-measured by the renderer and can't overlap the next element or spill
  past the card.

## [0.20.2] - 2026-12-08

### Fixed

- **Native render crash on transcripts containing control bytes.** Upgraded
  `@opentui/core` and `@opentui/solid` to `0.5.17`, which includes the upstream
  fix for the glyph-at-column-−1 out-of-bounds crash in the text buffer.
  rokaru also strips raw escape sequences, NULs and other C0 control bytes from
  tool output and from loaded transcripts before they reach the renderer, so a
  captured terminal frame or crash dump in a tool result can no longer take the
  UI down.

## [0.20.1] - 2026-12-04

### Added

- **Cloud model switching mid-session.** `/model` (and the `ctrl+p` palette
  action) now opens a unified picker that lists local oMLX models and the
  configured cloud models together, with a `＋ add cloud model` row that runs
  the setup form on the spot and switches to the saved model immediately.
  Switching back to a local model clears the cloud provider and re-warms the
  oMLX model as before.
- **`/model <name>` resolves across providers.** An argument matches cloud
  model ids and display names first, then local ids (exact, then
  case-insensitive substring), so one command switches either kind.

### Changed

- Switching models mid-session is still refused while a turn is running
  ("busy — switch models when idle"), now for cloud models too. Switching to a
  cloud model without a resolvable API key (env or Keychain) is refused with a
  toast naming the env variable instead of failing mid-turn.
- The "cloud model switching is not available yet" notices are gone; the
  sidebar's `☁ <model>` line and session provider recording now also reflect
  mid-session switches.

## [0.20.0] - 2026-12-04

### Added

- **Local or cloud at startup.** rokaru now opens with a provider picker:
  **local** keeps the existing oMLX model flow, while **cloud** lists the
  OpenAI-compatible models configured in `cloud.models`.
- **In-app cloud setup.** With no cloud models configured, the startup screen
  opens a form for name, base URL, model id, API key and optional context
  window, connects immediately, and saves the key in the macOS Keychain. `a` in
  the picker adds another model, so no hand-editing is required.
- **`cloud.models` config.** Each entry has a display `name`, `baseURL`,
  `model`, optional `apiKeyEnv` and optional `maxModelLen` for the context
  meter. Keys live in the macOS Keychain; `apiKeyEnv` is an optional env
  override. Keys are never stored in config.
- **Remote provider transport.** The HTTP client can opt in to remote endpoints
  for cloud calls, using standard OpenAI-compatible sampling fields and no
  oMLX-only options. Remote endpoints must use HTTPS; plain HTTP is still
  allowed only for loopback.

### Changed

- **Cloud sessions resume.** Saved sessions record the provider, so a cloud
  session can be resumed from `/sessions` when its model is still configured.
  If the model was removed, the resume is refused with a warning.
- **Cloud-aware chrome.** The sidebar shows `☁ <model>` and hides oMLX-only
  status when a cloud model is active. `/model` and the model picker remain
  local-only for now and explain that cloud switching is not available yet.
- **Prompt and copy** describe rokaru as local-first rather than local-only.

### Security

- **Cloud is opt-in.** Nothing remote is contacted unless a cloud model is
  chosen. Cloud prompts, attached files and tool output go to the configured
  provider; HTTPS and environment-only keys are enforced.

## [0.19.0] - 2026-12-04

### Added

- **Resumable local sessions.** Every completed turn is saved to
  `~/.local/share/rokaru/sessions/<project>/<id>/` as a `session.json` snapshot
  plus a small `meta.json` sidecar for fast listing. Sessions are scoped to the
  exact working directory. `/sessions` (and the command palette) opens a panel
  to resume or delete a snapshot; the current session is marked and can't be
  deleted while open. Startup still creates a fresh session.
- **`sessions` config block.** `persist` (on by default), `dir`, `maxPerProject`
  (50) and `maxAgeDays` (0 = keep forever). Snapshots are pruned on launch;
  the active session and very recent files are skipped.
- **Redaction at rest.** The persisted UI transcript redacts secrets in text,
  reasoning, tool arguments/results and diffs, and redacts the derived title.
  The model-facing history is stored exactly so a resumed turn has the same
  context.
- **Restored session state.** Resuming restores the transcript, model history,
  mode, metrics, context meter, prompt tokens and todo list. If the saved model
  is no longer available, rokaru keeps the current model and warns.
- **Safe file handling.** Session directories are `0700`, files `0600`, writes
  are atomic, and ids are validated before deletion.

### Changed

- **`/clear` and `/new` no longer destroy the old conversation.** They save the
  current snapshot and start a fresh session, then tell you `/sessions` can
  resume it. The old "RAM-only, unrecoverable" confirmation is gone.
- **Exiting saves the session.** `/exit`, `ctrl+c` and signals flush the current
  snapshot before the in-memory transcript is zeroised.
- **Privacy copy and sidebar** now describe local saved sessions instead of a
  RAM-only harness.

### Security

- **Best-effort redaction is not a guarantee.** Secrets you type, or that a tool
  returns, can still appear in the exact model history on disk. Set
  `sessions.persist: false` for RAM-only behaviour, and review the sessions
  directory if you paste credentials.

## [0.18.0] - 2026-12-03

### Added

- **oMLX 0.8.x compatibility.** The model picker now lists only chat-capable
  models (LLMs and VLMs), so embedding, reranker, decision, audio and markitdown
  entries can't be selected and then rejected by the chat endpoint. Older
  servers that don't report model types keep their previous full list.
- **Alias/profile-aware warm-up.** Display names (aliases) and exposed profiles
  (`model:profile`) are resolved to their physical model before load/unload, so
  warming a renamed or profiled model no longer 404s. Virtual entries (tier
  aliases and non-chat models) are skipped.
- **Connected oMLX version** is shown in the sidebar, read from `/api/status`.

### Changed

- **Context limit uses the effective window.** When oMLX reports
  `max_context_window`, rokaru uses it (falling back to `max_model_len`), so the
  context meter matches what the server will actually serve.

### Fixed

- **Switching to a large model no longer races the unload.** oMLX 0.8.x can
  return `202` and free memory asynchronously; rokaru now waits for the evicted
  model to actually leave memory before retrying the load.
- **Evictions are deduplicated.** A model and its exposed profiles are unloaded
  once, and non-chat/virtual entries are never unloaded.

## [0.17.2] - 2026-10-21

### Fixed

- **Double-esc stops the turn.** Pressing `esc` while the interrupt chooser is
  open is now "stop now" (exactly what `1` does) instead of dismissing the
  menu and letting the turn run on. The chooser hint reads `esc stop now`, and
  stopping this way — or with `1` — also discards any text queued while busy,
  so you get a clean prompt instead of the queued text auto-sending.
- **Selecting a model now actually loads it.** If the server refuses with 507
  (not enough memory — e.g. a pinned model is resident), rokaru automatically
  unloads the other resident models (with a toast) and retries once, instead
  of silently keeping the wrong model. Load failures now surface the server's
  reason. Unloading never unpins, and models that fit together stay co-resident.
- **Mid-turn model switches are refused** with "busy — switch models when
  idle" instead of risking the active turn; rapid re-selections can't
  interleave unload/load sequences.
- **Sticky "oMLX loading models…" banner fixed.** Server health is re-probed
  alongside model status, so a 503 seen at startup (pinned models preloading)
  clears once the server is healthy.

## [0.17.1] - 2026-10-14

### Fixed

- **README accuracy.** The web tools are no longer described as strictly
  read-only now that `web_download` can save files, and the "Optimised for oMLX"
  highlight is restored.

## [0.17.0] - 2026-10-14

### Added

- **`web_download` tool.** A third read-only web tool that saves a file from a
  public http(s) URL straight into the workspace, for binaries, archives and
  images `web_fetch` can't read as text. It streams the bytes to disk (never
  uploads), re-checks every redirect, and refuses private/loopback/metadata
  addresses exactly like the other web tools. Its size and time caps are separate
  from `web_fetch` (`web.downloadMaxBytes`, 256 MB; `web.downloadTimeoutMs`,
  5 min). It's destructive, so it asks for permission and is hidden in plan mode.
- **Enable/disable all MCP servers at once.** The `/mcp` panel now has an
  `all servers` row at the top: press `enter` to switch every server on, and
  `enter` again to switch them all off. Individual per-server toggling is
  unchanged.
- **Remembered theme.** The chosen palette is now saved and restored on the next
  launch, including a custom palette built in the editor (`ui.theme`,
  `ui.customTheme`).
- **`afterglow` palette**, a warm after-dark theme.

### Changed

- **Pasted text collapses to an inline token.** Anything longer than a couple of
  lines (or one long line) is pasted as a short, highlighted `[Pasted N lines]`
  token right where your cursor is, instead of a separate row at the top of the
  prompt. The full text is restored when you send. The highlight tracks the
  token, so deleting it leaves nothing behind.

## [0.16.2] - 2026-10-14

### Added

- **Read-tool result cache.** `read_file`, `grep` and the context reader now
  share a small in-memory cache (100 files, keyed by path and validated against
  the file's mtime), so re-reading the same file within a session skips the disk
  round-trip. The cache is invalidated on `write_file`, `edit_file`,
  `replace_in_files`, any `bash` command, `/undo`/`/redo`/`/changes` revert, and
  on `/new`. It saves I/O and latency only — the file content still goes to the
  model.

## [0.16.1] - 2026-10-14

### Fixed

- **Dismissing a question now stops the turn.** Pressing `esc` on a question
  tool pick list (delivered as an `escape` key on a double-tap) aborts the turn
  instead of letting the model continue and re-ask. A dismissed question is
  authoritative for the turn.
- **Clear "waiting" state.** While a question or permission is pending the footer
  now shows a static `⏸ waiting for your answer · answer above` (and the prompt
  hides its spinner), instead of the animated "thinking" bar — the model is
  waiting on you, not working.

## [0.16.0] - 2026-10-14

First part of the oMLX performance work: leverage the server's prefill progress,
model residency and health endpoints.

### Added

- **Prefill progress.** When oMLX supports `return_progress`, the footer shows a
  fill bar while the prompt is processed — `prefill 42% · 44k/102k tok · tok/s ·
  ~eta · cached` — instead of a blank wait. If a server rejects the flag, rokaru
  retries without it and stops asking.
- **Model warm-up + residency.** Selecting a model preloads it in the background
  (`POST /v1/models/{id}/load`), and the sidebar reads `GET /v1/models/status` to
  show `ready`/`loading`/`idle`, memory size and pinning.
- **Server capability probe.** Startup reads `GET /health` and `/v1/models/status`
  and tolerates oMLX's `503 {status:"loading"}` while pinned models preload,
  instead of treating it as an error.
- New `omlx` config block (`warmModels`, `prefillProgress`, `tokenCounting`,
  `embeddings`), all defaulting to `true`.

### Changed

- Tool schemas are emitted in a deterministic order (fixed built-ins, then
  name-sorted MCP tools) so the tools block stays byte-stable across turns and
  doesn't bust oMLX's KV/prefix cache.
- rokaru warns when a large cached prefix is lost between turns (the prompt shape
  changed), so the extra reprocessing is explained.

## [0.15.1] - 2026-10-14

### Added

- **`ctrl+a` copies the whole session** — every message, tool call and result —
  to the clipboard (also a palette action). The prompt's own `ctrl+a` binding was
  freed so the shortcut fires while typing.

### Changed

- Removed the thick left bar from the prompt; the `Build`/`Plan` badge already
  signals the mode.
- The question card title now reads **`multiple choice`** for multi-select vs
  **`question`** for single-select, with blank lines separating the options from
  the prompt text and the key legend.
- Hid the transcript scrollbar (keyboard scrolling and `/find` remain).

### Removed

- The "Roadmap / ideas" section from the README; it isn't relevant to the public
  repo and is tracked separately.

## [0.15.0] - 2026-10-14

Fourth visual/UX pass: prompt and `/` menu polish.

### Added

- **Frequent commands.** The `/` menu shows a `frequent` section of your
  most-used commands at the top (in-memory, kept for the process). The ordering
  is shared by the menu and the enter/tab handler, so the highlight and the
  chosen command always agree.
- **Prompt resize.** `ctrl+↑`/`ctrl+↓` grow/shrink the input (session-only, 4–20
  rows, never written to config).
- **Image chips.** Attached images render as filled chips on your message, and
  pending images show as chips above the prompt with a "send to attach" hint.

### Changed

- The prompt's mode (`Build`/`Plan`) is now a filled **badge** instead of plain
  coloured text.

## [0.14.0] - 2026-10-14

### Added

- **Multi-select question tool.** The `question` tool takes an optional
  `multiSelect: true`; the panel then shows checkboxes (`☑`/`☐`), an
  `N selected` count and a `✓ submit` row. `enter` toggles an option and `s`
  submits the set, which the model receives as `A: [label1, label2]`. Single
  select is unchanged.
- A **distinct fill for checked options** (the theme's `tool` colour) so the
  whole choice stands out rather than only the tick glyph.

### Fixed

- **Row highlights no longer stick.** opentui keeps a span's previous background
  when the new style passes `bg: undefined`, so previously visited rows stayed
  highlighted in the **question** and **permission** panels. Non-highlighted rows
  now set an explicit background, so the highlight follows the cursor cleanly.

## [0.13.0] - 2026-10-14

Third visual/UX pass: the transcript gains a conversation thread view and
phase-aware motion. Behaviour is unchanged.

### Added

- **Thread view.** Messages are grouped into turns; older turns collapse to a
  one-line summary (`you → agent · 3 tools · 4.2s · 812 tok`) that expands on
  click, while the newest stays open. `/find` expands every turn so matches stay
  reachable, and message anchors are preserved (scroll-to-message is by id now).
- **Thinking animation.** A three-dot pulse while thinking, switching to the
  streaming caret once text arrives.
- **Compact feedback.** `/compact` shows a "summarising conversation" indicator
  (and footer phase) while it runs.

### Changed

- The prompt shows a **spinner beside the mode label** while busy.
- **Streamed text** gets a subtle background highlight as it arrives.
- The interrupt and confirm panels **fade in**.

## [0.12.1] - 2026-10-14

### Changed

- Reverted the welcome/model picker to the original list (`choose a model …` with
  context lengths and `↑/↓ · enter`), removing the search box. The startup screen
  is back to its previous, clearer layout.

## [0.12.0] - 2026-10-14

Second visual/UX pass: panels and prompts become structured cards. Behaviour is
unchanged.

### Added

- **Searchable model picker** used by both the startup screen and `/model`: type
  to filter (`keyboard`-driven), `↑`/`↓` to move, current model marked, with a
  windowed list.
- **Error card** with a one-line suggested fix (`errorSuggestion`) and
  click-to-copy.
- **Clickable quick actions** on the empty transcript (commands, themes, compact,
  tune, find, files).
- **MCP status widget** in the sidebar: a status dot, server name and tool count.

### Changed

- The **sidebar** is now rounded, titled cards (Session Context, Model Speed, MCP,
  Todo) instead of bare label columns.
- The **permission prompt** is a card with a boxed action preview and the
  decisions as highlighted rows.
- The **question** tool is a card with checkbox rows and a custom-answer row.
- The **`@` file menu** is a floating card showing the query and match count.

## [0.11.0] - 2026-10-14

The first of four visual/UX passes: transcript and input polish plus more
palettes. Behaviour is unchanged; this is about legibility and feedback.

### Added

- **Four new palettes:** `ember` (warm amber), `blossom` (soft pastel dark),
  `daylight` (light), and `grid` (a second high-contrast option). The
  start-screen logo/rain adapt to a light background.
- **Scrollable theme picker** — the list windows around the selection and keeps
  the "new theme" row pinned, so all palettes fit any terminal.
- **Session timer** in the sidebar (`⏱ 12m`).
- **Todo completion bar** (`████░░ 2/5`) above the sidebar's todo list.
- **Live rate + estimate** in the footer while working: tokens/sec and a rough
  time-left based on the model's output cap.
- **Coloured `you`/`agent` header badges** and a per-message left rail.

### Changed

- The **context bar** fills green → amber → red as the window fills; cached
  tokens stay blue.
- **Reasoning** blocks get a left border, background tint and a brain glyph.
- **Markdown:** code blocks show the language as a badge, blockquotes get a
  background fill, and tables get a shaded header row. `~~strikethrough~~` now
  renders struck through.
- **`/find`** highlights matches on an amber background and shows the position in
  the footer (previously a line above the input).
- Turns are divided by a heavier rule.

## [0.10.0] - 2026-10-14

A TUI/UX release: a more informative, keyboard-friendly transcript, live tool
feedback, and a few safety and discoverability improvements. Everything stays
local and RAM-only.

### Added

- **Live `bash` output.** `bash` streams stdout/stderr into its tool panel while it
  runs instead of buffering until the call returns, so long builds and test runs
  show progress as they go.
- **Per-tool cancel.** `ctrl+x` cancels the currently running tool (e.g. a runaway
  `bash`) without aborting the whole turn.
- **`/retry`.** Re-run your last message and regenerate the reply (also in the
  `ctrl+p` palette).
- **`/changes`.** A panel listing every file edited this session, with a per-file
  diff preview and revert, built on the in-memory undo snapshots.
- **Interrupt chooser.** `esc` while the model is working now offers *stop now* vs
  *finish the current tool, then stop*; the partial reply is kept either way.
- **Confirmation for `/clear` and `/new`,** which wipe the (unrecoverable)
  RAM-only session.
- **Keyboard transcript scrolling** (`pgup`/`pgdn`, `shift+↑`/`shift+↓`,
  `home`/`end`), alongside the scrollbar as a position indicator.
- **Collapsible sidebar.** `ctrl+b` toggles it; it auto-hides on narrow terminals.
- **Per-turn metadata.** Each reply ends with a subtle `time · duration · tokens`
  line.
- **Reduced motion & high contrast.** `ui.reduceMotion` and `ui.highContrast`
  config, a new `contrast` palette, and `NO_COLOR` to enable both.
- **Startup retry.** A failed launch shows the oMLX URL it tried and `r` to retry.
- **Palette grouping + shortcuts.** `ctrl+p` groups actions by section and shows
  each action's key, so `ctrl+r`/`ctrl+o`/`ctrl+y` are discoverable.

### Changed

- **Grouped read-only tool calls.** Consecutive reads/searches collapse into one
  `N read-only calls` row (click to expand) instead of one bordered panel each.
- **Richer status bar.** While a turn runs, the footer shows the phase, tool round,
  running-tool count, elapsed time and output tokens; the context gauge shows
  `ctx --` when the model reports no context length.
- **Click-to-copy.** Click a `you`/`agent` label to copy that message, or a fenced
  code block to copy it.
- **Sharper `/find`.** Matches are now highlighted in reasoning and tool output
  while stepping with `n`/`p` (those areas were already searched).
- **Tool panels** show a `▸`/`▾` expander so the click-to-expand affordance is
  visible.

## [0.9.0] - 2026-10-09

### Added

- **Agent skills.** Load reusable instruction packs on demand. A skill is a
  directory containing a `SKILL.md` (with `name` and `description` in YAML
  frontmatter), or a single `.md` file. Rokaru discovers them from
  `~/.config/rokaru/skills/`, the project's `.rokaru/skills/` (workspace up to
  the git root), and any extra `skills.sources`. A skill with a description is
  advertised to the model, which loads it by calling the `skill` tool; loading
  asks first and is controllable with `skills.allow` / `skills.deny`. `/skills`
  opens a panel listing every skill found. Skills live in RAM only, and the
  discovered set is wiped on exit.

## [0.8.1] - 2026-10-08

### Added

- **Session-wide approvals.** `/allow-all` (or `A` on a permission prompt)
  auto-approves every tool for the rest of the session, with a warning shown in
  the status bar; it resets on a new session.
- **Leaner MCP prompts.** `mcp.trimDescriptions` shortens MCP tool prose while
  keeping every tool and argument, and an MCP call that returns no items now
  says so explicitly. The permission prompt also previews `mcp_call` arguments.

### Changed

- Permission checks share one registry and honour per-call destructiveness.
- A memory-guard failure is now explained as a RAM limit, kept distinct from a
  context-window overflow, and a reply cut off by the output-token limit says so.

### Fixed

- **Unbounded tool results.** Single-line results (e.g. a JSON blob from an MCP
  log or list call) weren't collapsed because the transcript only counted lines;
  collapsed panels now also cap the visible text and offer click-to-expand.
- **Duplicated question.** The `question` panel restated the question in both its
  header and its `Q: …` result line; the transcript now shows only the answer.
- **Lost prompt draft.** Opening the palette, MCP, theme or model panel
  unmounted the prompt and discarded whatever you had typed; the draft is now
  kept and restored when you return.

## [0.8.0] - 2026-10-07

### Added

- **Self-tuning agent.** A private, content-free scorecard tracks which model
  and settings work for each kind of task, and suggests better choices. `/tune`
  shows the scoreboard, `/good` and `/bad` label a turn, and `learning.persist`
  optionally keeps it across restarts (counts only, never prompts or code).

## [0.7.14] - 2026-10-07

### Added

- **Performance tweaks.** Token-aware tool-result caps (`tools.maxResultTokens`),
  transcript windowing for long sessions, and a background warm-up when a model
  is selected.

### Changed

- The plan/build mode line moved to the end of the system prompt so toggling
  modes keeps oMLX's cached prefix.

### Fixed

- The permission prompt now trims large diffs and long commands so the
  allow/deny options stay on screen.

## [0.7.13] - 2026-10-07

### Changed

- **Smoother streaming.** Tool-call arguments are now coalesced onto the same
  update cadence as streamed text, instead of patching the transcript on every
  argument token.

## [0.7.12] - 2026-10-07

### Changed

- **Friendlier errors.** Connection failures, a missing model, a rejected API
  key, timeouts and oversized prompts now show a short, actionable message
  instead of a raw oMLX error.

## [0.7.11] - 2026-10-07

### Changed

- README: document the sampling fields and per-model `modelSampling` overrides
  in the config example.

## [0.7.10] - 2026-10-07

### Added

- **Sampling control.** `sampling` gains `minP`, `repetitionPenalty` and
  `presencePenalty` (all neutral by default), plus a top-level `modelSampling`
  map for per-model overrides. Applied to every request, including subagents.

## [0.7.9] - 2026-10-07

### Fixed

- **Start screen rain overlap.** The matrix rain no longer draws over the logo
  or the model list when several models are present. Its clear area now tracks
  the content size (which grows with the model picker) instead of a fixed band.

## [0.7.8] - 2026-10-07

### Added

- **`replace_in_files` tool.** Rewrites a string across many files at once
  (literal, or a regex with `regex: true`, scoped by glob), with a diff preview
  in the permission prompt and an undo snapshot per file. Refuses when more than
  40 files match.
- **`/redo` and `/undo list`.** Undo gained a redo stack and can list the staged
  edits.
- **`@file` mentions.** Type `@` in the prompt to fuzzy-pick a workspace file;
  Tab inserts the path.

## [0.7.7] - 2026-10-07

### Changed

- README: quick start offers an "let your agent install it" prompt alongside the
  manual steps.

## [0.7.6] - 2026-10-07

### Fixed

- README: MCP server config example shown inline again instead of hidden in a
  collapsed section.

## [0.7.5] - 2026-10-07

### Changed

- README: removed em dashes for cleaner rendering.

## [0.7.4] - 2026-10-07

### Changed

- **README overhaul.** Leads with what rokaru is and why, adds badges, turns the
  command list into a table, and moves dense tooling/config detail into
  collapsible sections. Themes trimmed to a subsection. No behaviour changes.

## [0.7.3] - 2026-10-07

### Added

- **`/privacy-check` command.** Sends one canary request through oMLX, then
  scans `~/.omlx` (excluding `models/`) for the token and reports `PASS`/`FAIL`
  alongside the on-disk state (`hot_cache_only`, `usage_history`,
  `usage.sqlite3`, `stats.json`, `response-state`). Confirms no readable trace
  of a session is persisted.

## [0.7.2] - 2026-10-07

### Added

- **`/purge-cache` command.** Deletes oMLX session KV-cache shards, duplicated
  sidecars and per-session snapshots (`~/.omlx/cache`). Refuses while
  `omlx-server` is running and never touches models, settings, logs, usage
  stats or vision features.

## [0.7.1] - 2026-10-07

### Changed

- **`/find` jumps to hits.** Matches step through the transcript in place
  (`n` next, `p` prev, `esc` back to bottom) instead of printing as text.
  Typing or sending a message exits navigation and restores follow mode.
- **Palette tidy.** The duplicate `switch model` row is gone — `/model` opens
  the picker directly.

### Fixed

- `ctrl+y` separates committed text and the live tail with a newline.

## [0.7.0] - 2026-10-07

### Changed

- **Themes paint the whole terminal.** Every palette has a `background` colour
  now, and the app fills the full terminal with it — chat, overlays and the
  startup screen — so dark themes no longer sit on plain terminal black. The
  custom-theme editor exposes it as the `terminal background` role.
- **Original theme names.** The built-ins are renamed: `slate`→`onyx`
  (still the default), `github`→`graphite`, `nord`→`glacier`,
  `dracula`→`nocturne`, `solarized`→`lagoon`, `rosepine`→`plum`.

## [0.6.3] - 2026-10-07

### Fixed

- **`question` custom answers.** Picking "type your own answer" did nothing: the
  code touched the previous (already destroyed) input box, which threw and never
  switched into typing mode. The prompt now flips state first and lets the fresh
  input take focus. Palette `image`/`find` prefill had the same latent fault and
  now lands via a deferred prefill instead.

## [0.6.2] - 2026-10-07

### Added

- **`question` tool.** When the model needs a decision it takes over the prompt
  with a pick list (`↑↓`/`1-6` to choose, `enter` to answer, `esc` dismisses,
  or type your own answer) instead of asking in plain text.

### Changed

- **Prompt panel overhaul.** The input box starts compact and grows to 10
  typing rows as you type; permission prompts render inside the prompt panel
  itself; the sidebar header shows `rokaru vX` and the old bottom version line
  is gone.
- **`ctrl+p` searches.** Typing filters the palette and `enter` jumps straight
  to the action (e.g. the model picker) instead of inserting `/model`.
- **Pasted text collapses.** Pastes longer than a few lines — or anything taller
  than the box — become a `Pasted N lines` row inside the prompt and send with
  your message (`⌫` on an empty box drops them).

## [0.6.0] - 2026-10-07

### Changed

- **Smoother streaming.** Incoming tokens now collect in a small live buffer and
  are folded into the transcript only at segment boundaries (end of an answer, a
  tool call, or end of turn), instead of rebuilding the whole message list on
  every flush. Long conversations stay light and replies no longer redraw from
  scratch while they stream. A reply cut short with `esc` still commits the text
  received so far, and `ctrl+y` copies the in-progress tail.

## [0.5.0] - 2026-10-07

### Added

- **Animated start-screen background** — a dim, slow-drifting field of glyphs
  fills the space around the logo/model picker on the terminal's own background
  (no separate panel), kept clear of the centre so text stays readable; stops
  once the session starts. The glyphs are **tinted with the logo's own gradient
  palette**, which changes each launch.
- **Session-screen animations** (timeline + easing): running tools show a braille
  **spinner**, new messages **fade in**, and the sidebar context bar **animates**
  to its new value.
- **Full-width footer status line** — mode · context % · git branch · `ctrl+p`,
  plus the activity meter and `esc interrupt` while working.
- **Subagent `task` tool** — delegate a read-only investigation to a subagent
  with its own context; it returns a concise answer.
- **`AGENTS.md` auto-load** — a workspace `AGENTS.md` is injected into the system
  prompt.
- **Post-edit diagnostics** — after the model edits files, rokaru runs the
  project check (a detected `typecheck` script or local `tsc`, or
  `diagnostics.command`) once and feeds failures back for fixing.
- **`read_file` pagination** via `offset`/`limit`.
- **`ctrl+y`** copies the last agent response.
- **Code-block syntax highlighting** and a **blockquote bar** (custom markdown
  renderer replacing the library one).

### Changed

- Tool results are capped (`tools.maxResultChars`) and the agent caps tool rounds
  per turn (`tools.maxRounds`).
- **Readability pass on replies**: sections/paragraphs/list-blocks are now spaced
  out, markdown **tables are rendered** (aligned columns) instead of raw pipes,
  blockquotes get a bar, and inline `*italics*`/`**bold**` markers are stripped
  and coloured.
- **Line numbers** now show for code: fenced code blocks, `edit_file` diffs (old/
  new gutters) and `write_file` previews.
- The **footer** is a full-width two-row bar (separator + a filled status row),
  and the sidebar **Todo** panel sits below **MCP**.

### Fixed

- Tool-round cap default raised from 12 to **100** (`tools.maxRounds`; `0` =
  unlimited) — the low cap was cutting long tasks short.
- The oMLX **prefill memory-guard** rejection is now treated as context
  overflow: rokaru auto-compacts (keeping the current request) and retries,
  instead of erroring out. HTTP errors now show the server's message rather than
  a wall of JSON.
- Context overflow now auto-compacts (preserving the current request) and retries.
- MCP tool calls abort on `esc`.
- Turns longer than 5s ring the terminal bell (`notify`).
- Prompt history: `↑`/`↓` now cycle through **all** prior prompts (the textarea's
  async content-change was resetting the history cursor after the first recall).
- A tool panel turning **running** crashed rendering with
  `TextNodeRenderable only accepts strings, …` — the spinner was a `<text>` nested
  inside the header `<text>`. The header is now a row of sibling text nodes.
- Replies **flickered while streaming**: the message list keyed rows by object
  identity, so every token remounted the row and replayed its fade-in. Rows now
  update in place, so the fade runs once per message.

## [0.4.0] - 2026-10-06

### Added

- **Tool panels** show a per-category icon and colour (read blue, write amber,
  `$` bash green, web/MCP purple) and each call's **duration**; click a panel to
  expand it.
- **Permission previews** — the prompt shows what will run: a `$` code block for
  `bash`, a red/green diff for `edit_file`, content for `write_file`, else a
  summary line.
- **Richer sidebar** — two-tone context bar (cached vs new tokens) with a
  **cache-hit %**, colour-graded TTFT/TPS, turn **elapsed** time, and the current
  **git branch** (with `*` when dirty).
- **Empty-state hint** before the first message.

### Changed

- **User messages** render as a tinted block, with a separator between turns; the
  streaming caret now animates.
- **Toasts are typed** (success / info / warn / error) with matching colour/icon.
- **`/themes`** panel shows a live preview of the highlighted palette.

### Fixed

- User-message blocks had no vertical padding, so the text hugged the tinted
  box; they now have a row of padding above and below.

### Deferred

- Code-block syntax highlighting (the bundled tree-sitter client isn't in
  `@opentui/core`'s public exports) and a blockquote bar.

## [0.3.0] - 2026-10-06

### Added

- **Plan / build modes.** `/plan` is read-only (no writing or exec tools are
  offered); `/build` restores full editing. Shown in the sidebar.
- **`todo_write` tool** — the model keeps a task list, rendered as a checklist.
- **Ctrl+P command palette** and **`/find <text>`** transcript search.
- **`/undo`** — reverts the model's last file edit from in-memory snapshots.
- **Secret redaction** — credential shapes (AWS/GitHub/OpenAI keys, JWTs,
  private keys, `password=…`, URL credentials) are masked in tool output.
- **Bash permission patterns** — "always allow" remembers the leading command
  word (e.g. `git`) rather than the whole tool.
- **MCP client (local stdio).** Declare servers under `mcp.servers`. They start
  **disabled on every launch** and are opt-in per session, so a fresh start has
  no extra tool schemas. `/mcp` opens an interactive panel (`↑`/`↓`, `enter` to
  toggle, `esc`) with per-server status (connected / disabled / error + tool
  count), mirrored in the sidebar **MCP** panel. Read-only tools
  (`readOnlyHint`) run automatically, the rest ask permission; servers are shut
  down on exit and toggling isn't persisted.
- **`tab`** switches plan/build; **`/exit`** quits (alias `/quit`).
- **`/themes`** (alias `/theme`) — live colour-theme picker with six built-in
  palettes (slate, github, nord, dracula, solarized, rosepine) and a keyboard
  custom-theme editor. Session-only, like the rest of rokaru.

### Fixed

- **Web search works again.** DuckDuckGo (and then Bing) began serving
  anti-bot challenge pages, so `web_search` returns results via a keyless
  fallback chain — **Brave → Bing → DuckDuckGo** — with parsers for each and
  Bing/DDG redirect unwrapping. `searchURL` (with `{query}`) overrides the
  primary engine.

### Changed

- Prompt panel: removed the `prompt` title, added a `Build/Plan · <model>`
  footer, and put a coloured left gutter line that reflects the mode.
- Clearer colours: **build = amber**, **plan = light blue**, the progress meter
  is **purple**, and mode (identity) is kept separate from activity.
- Sidebar trimmed to Session Context and Model Speed; the mode/model line lives
  in the prompt footer, and the toast appears inside the assistant pane.
- More readable replies: body text softened from pure white, headings and
  emphasis in amber, inline code green, and numbers/dates/times/measurements
  auto-highlighted. A **Todo** panel now shows in the sidebar while the agent
  works through a task list, and the transcript labels replies **agent**.

## [0.2.0] - 2026-10-06

Substantial feature release: images, read-only web, a richer TUI, commands, and
several privacy/reliability hardening passes.

### Added

- **Image / vision support.** `/image <path>` attaches an image to your next
  message; a `view_image` tool lets the model open image files itself. Images are
  sent to oMLX as `image_url` data URLs and stay local.
- **Read-only web access** (off by default). `web_search` and `web_fetch` tools.
  Guards: `GET` only (plus a `POST` of the query to your search engine), exact
  allowlist so `web_fetch` only reads URLs returned by a `web_search`, no private
  / loopback / link-local / cloud-metadata addresses, http/https only, no
  credentials in URLs, redirects re-validated, and byte/time caps.
- **Segmented tool panels.** Each tool call renders in its own bordered panel
  with a human header (`→ Read`, `← Edit`, `$ bash`, …) and a red/green diff for
  edits. Output collapses with `ctrl+o`.
- **Clickable thinking.** Reasoning shows as a yellow `Thought: 4.8s` line,
  collapsed by default and click to expand; `ctrl+r` toggles all.
- **Progress / context bar** under the prompt. While working: an animated pulse,
  the phase, and `esc interrupt`. While idle: your folder and active model.
- **Commands.** `/model [name]`, `/image <path>`, `/compact`, `/clear`, `/new`,
  `/help`, with a `/` menu (tab completes) and prefix resolution.
- **Input UX.** Queue a prompt while the model is working, `↑`/`↓` to recall
  earlier prompts, `ctrl+o` to expand tool output.
- **Model picker and `/model` switching**, re-fetching the model list from oMLX.
- **Three-way permissions.** `allow once` / `always allow (this session)` /
  `deny`, with a session-scoped allowlist (RAM only, wiped on exit).
- **Markdown rendering** of assistant replies (headings, lists, code, tables).
- **Protected paths.** Tools and the sandbox refuse to read `~/.ssh`, `~/.aws`,
  keychains, browser data, oMLX config and other secret locations.
- **Version display** on the start screen and in the sidebar.
- **Exit hygiene.** Terminal screen and scrollback are cleared on exit and core
  dumps are disabled in the launcher.

### Changed

- Prompt box: left padding and a coloured accent line (blue idle, yellow busy),
  like opencode; fixed height is configurable via `inputHeight`.
- Sidebar moved to the right; panel content no longer overlaps on short screens.
- Startup screen is centred and shows the logo, rendered with a fresh random
  gradient each launch via `cli-ascii-logo … --random`.
- Tagline is now "private local harness for oMLX".
- System prompt no longer hard-asserts "no network"; the network capability is
  described dynamically based on whether web access is enabled.

### Fixed

- Model picker: the `↑` arrow was swallowed by the prompt-history handler when
  the input was empty, so you couldn't move back up from the bottom model.
- `esc interrupt` no longer clips at 80 columns (responsive bar width, shorter
  status labels).

### Performance

- Streaming output is throttled (~60 ms flush) instead of rebuilding the message
  list on every token.

### Reliability

- Retry with backoff when oMLX drops before any output.
- Cheap repair of malformed tool-call JSON from local models.
- Independent read-only tool calls run in parallel.
- Context gauge warns at 85% and suggests `/compact`.

## [0.1.0] - 2026-10-06

Initial release: private, ephemeral agentic TUI for a local oMLX server with
streaming chat, measured TTFT/TPS, a live context gauge, a read/write/edit/bash
toolset, a sandboxed shell, permissions, RAM-only sessions and loopback-only
networking.
