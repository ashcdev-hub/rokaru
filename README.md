<p align="center">
  <img src="assets/rokaru.png" alt="rokaru" width="420">
</p>

<h3 align="center">A local-first TUI for <a href="https://github.com/jundot/omlx">oMLX</a></h3>

<p align="center">
  <img alt="platform" src="https://img.shields.io/badge/platform-macOS-black?style=flat-square">
  <img alt="runtime" src="https://img.shields.io/badge/runtime-Bun-f472b6?style=flat-square">
  <img alt="serves" src="https://img.shields.io/badge/serves-oMLX-7c5cff?style=flat-square">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-3b82f6?style=flat-square">
</p>

Rokaru turns a model served by **oMLX** into a privacy focused coding interface. It
reads and edits files, runs commands and plans work.

## Highlights

- **Local-first.** The default path is a local oMLX model: prompts, files and
  edits never leave your machine. Cloud models are opt-in and off by default.
- **Cloud when you want it.** Add an OpenAI-compatible model from the startup
  form; keys stay in environment variables, and remote endpoints must use
  HTTPS.
- **Optimised for oMLX.** Tuned for oMLX's streaming protocol, prefix caching and
  memory-guard behaviour.
- **Sandboxed.** Shell commands run with **network denied by default** (toggle
  it for the session with `/net`) and writes
  confined to your workspace; sensitive paths are refused in both modes.
- **Resumable sessions.** Transcripts are saved per working directory and can be resumed with `/sessions`; secrets are redacted at rest. Set `sessions.persist: false` for a RAM-only session.
- **Self-tuning.** A private, content-free scorecard learns which model works
  best per task and suggests better choices.
- **Compact conversations.** Related tool calls share a summary line. Click
  to inspect commands, output and diffs, or press `ctrl+o` to expand all tools.
  Errors stay visible. Horizontal task meters update in place as the agent
  reports progress. A dot marks active tasks without a measurable total.
- **Inline images.** Preview screenshots, renders, attachments and images from
  MCP tools directly in chat. Click an image to enlarge it or its caption to
  collapse it. For local `view_image` results, macOS also offers Preview,
  Finder and Copy path. Ask for a preview-only comparison of two local files
  to see them side by side when space allows. `previewOnly` keeps the image
  out of model input; saved sessions may still contain recent previews.

## Quick start

**Requirements:** macOS on Apple Silicon and [Bun](https://bun.sh). For local
models you need an [oMLX](https://github.com/jundot/omlx) server already running
with a model loaded; cloud models need an OpenAI-compatible endpoint and an API
key in the environment. rokaru is tested against oMLX 0.8.9 and degrades
gracefully on older builds: fields and endpoints added in 0.8 are used when
present, and the previous behaviour is kept when they aren't.

### Let your agent install it

Paste this into your coding agent (Claude Code, opencode, Cursor, …):

```text
Install rokaru from https://github.com/ashcdev-hub/rokaru.git:
- clone it to ~/dev/rokaru
- symlink ~/dev/rokaru/bin/rokaru into a directory on my PATH (e.g. /usr/local/bin)
- check that Bun and an oMLX server (with a model loaded) are available, or configure a cloud model
- run `rokaru` once to confirm it launches
```

### Or install it manually

```sh
git clone https://github.com/ashcdev-hub/rokaru.git ~/dev/rokaru
ln -sfn ~/dev/rokaru/bin/rokaru /usr/local/bin/rokaru
```

Run it from any project directory (that directory becomes the workspace). On
launch, choose **local** to use oMLX or **cloud** to pick a configured
OpenAI-compatible model:

```sh
cd ~/some/project
rokaru
```

## Terminal compatibility

Rokaru automatically detects your terminal's graphics capabilities. It uses
the Kitty Graphics Protocol in compatible terminals such as Ghostty and Kitty.
Rokaru also supports Sixel when
the terminal reports its pixel dimensions. In tmux or when neither protocol
is available, previews use lower-resolution coloured Unicode blocks.

## Modes

| Mode | What the model may do |
| --- | --- |
| **build** (default) | Read, search, edit files and run commands. |
| **plan** | Read-only; writing and exec tools aren't even offered. |

Switch with `/plan` and `/build`, or the **Tab** key. The current mode is
always visible: the prompt box border is coloured by mode, with a
`build`/`plan · <model>` line inside the bottom of the box.

## Commands

Type `/` for a menu (**Tab** completes) or **Ctrl+P** for the palette.
Menus and panels stay usable while the agent is working: slash commands run
immediately, and panels float over the live chat and sidebar. Press **Enter**
to queue a follow-up, including attachments. The agent takes one follow-up
after the current tool batch or starts a new turn if the reply finishes.
Stopping manually clears pending follow-ups. While the agent is
working, **esc** opens the interrupt chooser (**esc** again stops now) even if
a panel is open; **esc** during a permission prompt denies it and stops the
turn.

| Command | Description |
| --- | --- |
| `/model [name]` | Switch model mid-session: local models are re-fetched from oMLX (only chat-capable ones are listed), configured cloud models are listed alongside them, and `＋ add cloud model` saves a new one on the spot. |
| `/plan` · `/build` | Toggle read-only planning / full editing. |
| `/image <path>` | Insert an image as an inline `[Image N]` tag at the cursor. Dragging an image file onto the terminal does the same. |
| `/sidebar` | Toggle the sidebar (`ctrl+b`). It opens by default at 80 columns or wider and needs at least 72 columns. |
| `/queue` · `/queue clear` | Review or discard pending follow-ups. |
| `/compact` | Summarise the conversation to reclaim context. |
| `/undo` · `/redo` | Revert / re-apply the model's last file edit. |
| `/changes` | Review the files changed this session and revert one. |
| `/retry` | Re-run your last message and regenerate the reply. |
| `/tune` · `/good` · `/bad` | Self-tuning scoreboard and turn labels. |
| `/find <text>` | Jump through conversation matches. |
| `/sessions` | Resume a saved session from this directory (or delete one). |
| `/mcp` | Enable/disable MCP servers (all at once or one by one). |
| `/net [on\|off]` | Toggle network access for `bash` commands this session (off by default; the state is saved with the session and restored on resume). |
| `/skills` | List available skills. |
| `/purge-cache` | Delete oMLX session KV-cache (server must be stopped). |
| `/privacy-check` | Send a canary and scan oMLX for any on-disk trace. |
| `/themes` | Switch colour theme (alias `/theme`): `↑`/`↓` preview each theme live on the chat behind the panel, **enter** applies, **esc** reverts. |
| `/clear` · `/new` | Start a new session (the old one stays on disk). |
| `/help` · `/exit` | List commands / quit (the session is saved). |

**Keys:** `enter` send · `shift+enter` newline · `tab` plan/build · `esc`
interrupt · `pgup`/`pgdn` scroll · `ctrl+r` reasoning · `ctrl+o` toggle tools ·
`ctrl+y` copy reply · `ctrl+a` copy the whole session · `ctrl+b` sidebar ·
`ctrl+x` cancel the running tool · `ctrl+p` palette.

## Models

At startup rokaru offers **local** or **cloud**:

- **Local** asks oMLX which models it has and lists only the ones that can serve
  chat (LLMs and VLMs). Aliases — including oMLX 0.8.9's additional aliases —
  and exposed profiles (`model:profile`) are resolved to their underlying
  model when warming it, so the first prompt is already loaded. A reply cut
  off at the output limit (`finish_reason: "length"`) whose tool calls are
  incomplete is discarded without running them, with a notice suggesting a
  larger `sampling.maxTokens`. The sidebar shows the connected oMLX version, and the context
  meter follows the model's effective `max_context_window` when the server
  reports one.
- **Cloud** lists the entries in `cloud.models`. If none are configured, the
  startup screen opens an in-app form for the name, base URL, model id, API key
  and optional context window, connects immediately, and saves the API key in
  the **macOS Keychain**. The same form is available with `a` from the cloud
  picker. Cloud is opt-in: nothing remote is contacted unless you choose a cloud
  model. The key is never written to config; an `apiKeyEnv` variable can still
  override it for scripting. You can also switch between local and cloud models
  mid-session with `/model` — including adding a new cloud model from the
  picker. The picker can be opened mid-turn; the switch itself applies once
  no turn is running.

## Optional features

- **Web access (off by default).** `web_search` finds pages, `web_fetch` reads
  one as text, and `web_download` saves a file into your workspace. Nothing is
  ever sent to an arbitrary host, private/loopback/metadata addresses are
  refused, and every redirect is re-checked.
- **MCP servers (stdio).** Local MCP servers start disabled each launch and are
  toggled per session from `/mcp`.
- **Skills.** Reusable instruction packs the model loads on demand from
  `~/.config/rokaru/skills/`, `.rokaru/skills/`, or `skills.sources`.
- **Themes.** `/themes` opens a picker over the chat for the built-in palettes
  or a custom one. `↑`/`↓` preview each palette live on the chat behind the
  panel; **enter** applies and remembers the choice between sessions, **esc**
  restores the theme you had before opening it.

## Privacy & security

- **Local sessions.** Transcripts are saved under
  `~/.local/share/rokaru/sessions/<project>/` (or `$ROKARU_DATA_DIR`), scoped to
  the exact working directory. Directories are `0700`, files `0600`, and writes
  are atomic. The saved UI transcript is redacted at rest (text, reasoning, tool
  arguments/results and diffs). The model-facing history is kept exact so a
  resumed turn has the same context, which means secrets you typed or that a
  tool returned can still be present there. `/clear` and `/new` keep the old
  snapshot; `/sessions` can delete it. Retention defaults to 50 sessions per
  project and no age limit (`sessions.maxPerProject`, `sessions.maxAgeDays`).
- **Local by default.** Unless you choose a cloud model, the oMLX connection is
  checked against `127.0.0.1` / `::1` / `localhost`; anything else is refused,
  and proxy env vars are stripped.
- **Cloud is explicit.** Cloud endpoints must use HTTPS (plain HTTP is allowed
  only for loopback), and the API key comes from the macOS Keychain or an
  environment override. Choosing a
  cloud model sends your prompts, selected files and tool output to that
  provider; review its retention policy before using it with sensitive code.
- **Sandboxed tools.** `bash` runs under `sandbox-exec` with network denied by
  default and writes confined to the workspace + temp. File writes are
  workspace-confined. `/net on` lifts only the network deny for the session —
  the on/off state is saved with the session snapshot and restored on resume.
  Write confinement and sensitive-path denies still apply, bash permission
  prompts work as usual while it's on (remembered approvals and auto-approve
  apply as elsewhere), and the prompt box shows 🌐 while it's on. Git remotes
  authenticate through your ssh-agent (`SSH_AUTH_SOCK` is passed through only while on) or your
  configured credential helper via the Keychain; `~/.ssh` stays denied.
- **Protected paths.** Tools and the sandbox refuse to read `~/.ssh`, `~/.aws`,
  keychains, browser data, the oMLX config and other secret locations.
- **Secrets.** The local oMLX key and cloud API keys come from env or the macOS
  Keychain. Neither is written to config; config is `0700`/`0600`. Session
  redaction is best-effort, not a guarantee: review
  `~/.local/share/rokaru/sessions/` if you paste credentials.
  No telemetry.

Caveat: local prompts still pass through oMLX, which keeps its own KV cache and
usage DB. Cloud prompts leave your machine for the selected provider. Run
**`/privacy-check`** to confirm what oMLX actually left on disk (local only).

## Configuration

`~/.config/rokaru/config.json` (created on first run):

```json
{
  "baseURL": "http://127.0.0.1:8000/v1",
  "inputHeight": 10,
  "agent": { "thinkingTimeoutMs": 90000 },
  "sampling": { "temperature": 0.7, "topP": 0.95, "topK": 20, "maxTokens": 4096 },
  "web": { "enabled": false },
  "sandbox": { "network": false },
  "mcp": { "servers": {} },
  "cloud": {
    "models": [
      {
        "name": "GPT",
        "baseURL": "https://api.openai.com/v1",
        "model": "gpt-4.1",
        "apiKeyEnv": "OPENAI_API_KEY",
        "maxModelLen": 128000
      }
    ]
  },
  "sessions": { "persist": true, "maxPerProject": 50, "maxAgeDays": 0 },
  "ui": {
    "reduceMotion": false, "highContrast": false, "theme": "onyx",
    "compactOperations": true, "groupOperations": true,
    "inlineProgress": true, "inlineImages": "auto",
    "showOperationDuration": true, "autoExpandErrors": true
  }
}
```

`sampling` sets defaults for every model; override per model by id under
`modelSampling`. `repetitionPenalty` above `1.0` helps models that loop.
`agent.thinkingTimeoutMs` bounds how long a stream may spend thinking before
its first visible reply or tool call (reasoning doesn't extend it): on expiry
the stream is cut off and the model is asked to answer now, up to twice per
turn, after which the turn stops with a notice. Raise it for slow deliberating
models, or set `0` to disable. The
`omlx` block tunes warm-up, prefill progress and token counting. The `cloud`
block lists OpenAI-compatible models for the startup picker; you can add entries
from the startup form, or edit them here. The form stores the key in the macOS
Keychain; `apiKeyEnv` optionally names an environment variable that overrides it
(default `ROKARU_CLOUD_KEY`), and `maxModelLen` is optional context-window
metadata for the meter. The `sessions`
block controls local snapshots: set `dir` to move them, `persist: false` for a
RAM-only session, or tune the per-project/age retention. `sandbox.network`
sets whether launches start with bash network on (default off; `/net` toggles
it per session, and writes stay confined either way). Set `NO_COLOR` to force
reduced motion and high contrast. See [`src/config.ts`](src/config.ts) for every
field and its default.

## Development

rokaru is a Bun + [@opentui/solid](https://github.com/anomalyco/opentui)
(TypeScript/TSX) app. Run it from source with `bun run dev`; run the suite with
`bun run test`. See [**CONTRIBUTING.md**](CONTRIBUTING.md) for the architecture,
project layout, testing and release process.

## Acknowledgements

rokaru's look, feel and feature set are partly inspired by
[**opencode**](https://github.com/anomalyco/opencode), and it's built on
[**@opentui**](https://github.com/anomalyco/opentui). This is an independent
implementation; neither project's code is used here.

## License

[MIT](LICENSE) © 2026 Ash Eskrett
