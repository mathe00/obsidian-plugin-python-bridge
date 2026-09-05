# 🔬 SOTA Audit 2026 — Obsidian Python Bridge

> **Mode**: PROJECT (whole repo vs the "scripting bridges for Obsidian" category)
> **Date**: 2026-08-26 · **Method**: exhaustive live research (17 solutions, FOSS + proprietary, 3 forges) + source-code mining (`[C]` = verified in cloned code, `[V]` = verified via docs/issues, `[R]` = unverified signal)
> **Global verdict**: the bridge is the **only complete Python bridge** in the ecosystem and has real differentiators (per-script UI settings, i18n 36 languages, audit log, uv/PEP 723). But it lags on **3 axes that became standard in 2025-2026**: authentication, MCP/agentic AI, persistent execution — and it carries a quality debt (zero tests, zero CI, ~14 identified bugs/weak logics).

---

## 1. Competitive landscape (17 audited solutions)

| #   | Solution                                                                                                            | Forge                | License     | Activity                     | Positioning                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Official Obsidian CLI** + Headless                                                                                | obsidian.md/help/cli | proprietary | 🔥 v1.12.4+ (2026)           | "Everything Obsidian can do, from the terminal" — `eval` JS, screenshots, `plugin:reload`, diff/versioning, bases, tasks, sync/publish                                                                                   |
| 2   | **Local REST API + MCP** ([coddingtonbear](https://github.com/coddingtonbear/obsidian-local-rest-api))              | GitHub               | MIT         | 🔥 v5.1.0 (2026-08-01)       | REST **HTTPS + bearer token**, **built-in MCP server**, **markdown-patch 2.0** (surgical patch by headings/blocks/frontmatter `[C]`), JsonLogic search, **versioned public extension interface** for other plugins `[C]` |
| 3   | **Templater** ([SilentVoid13](https://github.com/silentvoid13/Templater))                                           | GitHub               | MIT         | 🔥 v2.25.0 (2026-08-05)      | Templates + CommonJS JS user scripts, TSDoc → intellisense, direct `app` access                                                                                                                                          |
| 4   | **QuickAdd** ([chhoumann](https://github.com/chhoumann/quickadd))                                                   | GitHub               | AGPL?       | 🔥 v2.23.0 (2026-08-24)      | Chained macros, user scripts with **settings schema + encrypted secrets** `[C]`, AI Assistant, canvas capture, massive test suite `[C]`                                                                                  |
| 5   | **Shell commands** ([Taitava](https://github.com/Taitava/obsidian-shellcommands))                                   | GitHub               | MIT         | ⚠️ dormant (0.23.0, 11/2024) | Shell commands + variables + **~20 events with debouncing** `[C]` + output channels + preactions/prompts + URI scheme                                                                                                    |
| 6   | **Execute Code** ([twibiral](https://github.com/twibiral/obsidian-execute-code))                                    | GitHub               | GPL         | 🐢 v2.1.2 (03/2025)          | 30+ languages in code blocks, magic commands, matplotlib plots, notebook mode                                                                                                                                            |
| 7   | **Code Suite** ([felixleopold](https://github.com/felixleopold/obsidian-code-suite))                                | GitHub               | MIT         | 🔥 v1.18.0 (2026-08-09)      | Plain-Markdown notebooks: Shiki 65 themes, **live stdout streaming**, interactive stdin, cancel, cross-language shared variables, **.ipynb import/export**, HTML/PDF export                                              |
| 8   | **CodeScript Toolkit** ([mnaoumov](https://github.com/mnaoumov/obsidian-codescript-toolkit))                        | GitHub               | MIT         | 🔥🔥 released **today**      | Modern TS/ESM, `requireAsync()` on **mobile**, invocable scripts, URI scheme `obsidian://CodeScriptToolkit?code=…`, **docs = interactive demo vault**                                                                    |
| 9   | **Python Scripter** ([nickrallison](https://github.com/nickrallison/obsidian-python-scripter))                      | GitHub               | MIT         | 💀 dormant (01/2025)         | Minimalist Python competitor: scripts → commands, args = vault/file paths                                                                                                                                                |
| 10  | **Interactivity** ([ichichikin](https://github.com/ichichikin/obsidian-plugin-interactivity))                       | GitHub               | MIT         | active                       | **Persistent inline REPL** (`@2+2` inside notes), chat.py ChatGPT, plots, Excel tables                                                                                                                                   |
| 11  | **Execute Python** ([williamechols](https://github.com/williamechols/obsidian-execute-python))                      | GitHub               | MIT         | slow                         | Python snippets with runtime inputs inside the note                                                                                                                                                                      |
| 12  | **Dataview/Datacore**                                                                                               | GitHub               | MIT         | 🔥                           | dataviewjs = query scripting                                                                                                                                                                                             |
| 13  | **py-wrapper-for-obsidian-cli** ([MadnessOverflow](https://github.com/MadnessOverflow/py-wrapper-for-obsidian-cli)) | GitHub               | —           | new                          | Typed Python wrapper for the official CLI — proves "Python ↔ Obsidian" demand                                                                                                                                            |
| 14  | **Notion** (API + hosted MCP)                                                                                       | notion.com           | proprietary | 🔥                           | Versioned REST, webhooks, OAuth MCP — the proprietary agentic reference                                                                                                                                                  |
| 15  | **Craft** (+ Apple Shortcuts, craft-cli)                                                                            | craft.do             | proprietary | 🔥                           | Native Shortcuts; craft-cli reads local SQLite ~3600× faster than its API                                                                                                                                                |
| 16  | **Logseq** plugins                                                                                                  | GitHub               | AGPL        | active                       | ClojureScript plugins, indirect comparison                                                                                                                                                                               |
| 17  | **Advanced URI**                                                                                                    | GitHub               | MIT         | stable                       | `obsidian://` deep-linking — external trigger pattern                                                                                                                                                                    |

**Major market signals**:

- **The official CLI (late 2025/2026) absorbs part of the category**: read/write/search/tasks/properties/backlinks/diff/plugin reload/eval are now native. A Python bridge must position itself as a **complement** (modal UI, events, state, rich library), not as an inferior CLI duplicate.
- **MCP is the de facto standard** for agentic vault access (Local REST API has it, Notion too). A bridge without MCP is invisible to Claude/Cursor/opencode.
- Active leaders (QuickAdd, Code Suite, CST, Local REST API) all have: **CI + large test suites** `[C]`. The bridge: zero.

---

## 2. Capability superset (best-of-everything merge)

### A. Execution

| Capability                                   | Best-in-class                             | Bridge                   |
| -------------------------------------------- | ----------------------------------------- | ------------------------ |
| Manual run (palette/hotkey/command)          | all                                       | ✅                       |
| Auto-start with delay                        | bridge (unique + delay), QuickAdd startup | ✅ leader                |
| Obsidian event triggers                      | SC (~20 events, debouncing `[C]`)         | ⚠️ 6 events, no debounce |
| URI-scheme triggers                          | SC, CST, Advanced URI                     | ❌                       |
| Persistent process / kernel mode             | Interactivity, code-runner, execute-code  | ❌ one-shot only         |
| Live stdout streaming + cancel               | Code Suite                                | ❌                       |
| Interactive stdin during execution           | Code Suite, Execute Python                | ⚠️ modal only            |
| Shared state across runs (notebook)          | Code Suite, execute-code                  | ❌                       |
| Inline matplotlib/plotly plots               | Code Suite, execute-code, Interactivity   | ❌                       |
| Jupyter `.ipynb` import/export               | Code Suite                                | ❌                       |
| Inline dependency declaration (PEP 723 + uv) | **bridge only**                           | ✅✅ differentiator      |

### B. Obsidian control API

| Capability                                                         | SOTA reference                           | Bridge                                  |
| ------------------------------------------------------------------ | ---------------------------------------- | --------------------------------------- |
| Read/write notes                                                   | official CLI, LRA                        | ✅ but write = full-content replacement |
| **Surgical patch** (heading/block-ref/frontmatter, append/prepend) | LRA markdown-patch 2.0 `[C]`, CLI        | ❌                                      |
| Vault search (full-text + JsonLogic/DQL)                           | LRA, CLI                                 | ❌                                      |
| Tasks list/toggle                                                  | CLI `tasks`/`task ref= toggle`           | ❌                                      |
| Granular properties                                                | CLI `property:set/read/remove`           | ⚠️ manage_properties_key/value          |
| Graph analysis (orphans, unresolved, deadends)                     | CLI                                      | ⚠️ links/backlinks only                 |
| Bases `.base` query/export                                         | CLI `base:query format=json\|csv`        | ❌                                      |
| Bookmarks/workspace/tabs                                           | CLI                                      | ❌                                      |
| File history / diff / restore                                      | CLI `diff`, `history:restore`            | ❌                                      |
| Plugin management (install/enable/reload)                          | CLI `plugin:*`                           | ❌                                      |
| run_obsidian_command by ID                                         | all                                      | ✅                                      |
| Graphic input modal from script                                    | **bridge** (text/number/range/date/bool) | ✅ Python leader                        |
| Rich prompts (suggester, checkbox, multi-field forms)              | QuickAdd `quickAddApi`                   | ⚠️ single field                         |

### C. Security

| Capability                                          | SOTA reference                                       | Bridge                                   |
| --------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------- |
| Localhost bind                                      | all                                                  | ✅                                       |
| **Authentication** (bearer token, HTTPS)            | LRA (API key + self-signed TLS)                      | ❌ **no auth at all**                    |
| Disabled-by-default scripts + activation modal      | **bridge**                                           | ✅✅ leader                              |
| Audit log with rotation                             | **bridge**                                           | ✅✅ near-unique                         |
| **Encrypted secrets** for script settings           | QuickAdd (`__quickaddSecret` + secure storage) `[C]` | ❌ plaintext data.json                   |
| Settings discovery **without executing** the script | nobody                                               | ❌ (executes with `--get-settings-json`) |

### D. DX / quality

| Capability                                      | SOTA reference                                           | Bridge                   |
| ----------------------------------------------- | -------------------------------------------------------- | ------------------------ |
| Per-script settings declared in user's language | bridge `define_settings` (Python) / QA (JS object)       | ✅✅ leader              |
| Automated test suite                            | QuickAdd (100+ files `[C]`), LRA (151 KB of tests `[C]`) | ❌ **zero**              |
| CI/CD (automatic releases)                      | all leaders (`.github/workflows`)                        | ❌ **no .github folder** |
| Interactive docs (demo vault)                   | CodeScript Toolkit                                       | ❌ 773-line README       |
| Self-documented API spec (OpenAPI)              | LRA                                                      | ❌                       |
| i18n (36 languages incl. RTL)                   | **bridge alone**                                         | ✅✅ absolute leader     |
| Mobile                                          | CST requireAsync, Templater, QA                          | ❌ isDesktopOnly         |

### E. Agentic / AI

| Capability                                     | SOTA reference                               | Bridge |
| ---------------------------------------------- | -------------------------------------------- | ------ |
| Built-in MCP server                            | LRA `/mcp/` Streamable HTTP `[C]`            | ❌     |
| Agent-first tooling (eval, errors, screenshot) | official CLI `dev:*`                         | ❌     |
| AI blocks inside notes                         | QuickAdd AI Assistant, Interactivity chat.py | ❌     |

---

## 3. Quantified gap analysis

Superset coverage (~55 capabilities): **≈ 40%**. Within its own perimeter ("drive Obsidian from Python"), the bridge covers ≈ 70%.

### Differentiators (the bridge has them, the market does not)

1. Only **Python** bridge with a complete typed client library (50+ methods)
2. **Per-script settings declared in Python**, rendered as native Obsidian UI
3. **Native uv support** → PEP 723 inline per-script dependencies (`# /// script`)
4. **Audit log** with file rotation
5. Proactive security: disabled-by-default + activation warning modal
6. **i18n 36 languages including RTL**
7. Interactive one-line installers

### Top gaps by leverage

| #   | Gap                                                                                       | Severity       | Effort     |
| --- | ----------------------------------------------------------------------------------------- | -------------- | ---------- |
| G1  | **HTTP server with no authentication whatsoever** — any local process can drive the vault | 🔴 critical    | low        |
| G2  | **Zero tests, zero CI** — untenable for a plugin that executes third-party code           | 🔴 critical    | medium     |
| G3  | **No MCP** — invisible to the 2026 AI ecosystem                                           | 🔴 strategic   | medium     |
| G4  | Note writes = full content replacement (race conditions; no append/prepend/patch)         | 🟠 major       | medium     |
| G5  | Potential secrets (API keys) in plaintext data.json                                       | 🟠 major       | low-med    |
| G6  | Events without debounce → spawn storms on vault-modify/metadata-changed                   | 🟠 major       | low        |
| G7  | Listeners not persisted → silently lost on restart (each script must re-register itself)  | 🟠 weak design | medium     |
| G8  | No persistent execution/streaming/cancel                                                  | 🟡 important   | high       |
| G9  | No URI scheme, no vault search                                                            | 🟡 important   | low-med    |
| G10 | Community store review pending since **Oct 2024** (PR #6315)                              | 🟡 strategic   | relational |

---

## 4. Weak logics & bugs identified (code reading, Aug 2026)

| #   | Issue                                                                                                                       | File                             | Proposed fix                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------- |
| B1  | `logInfo()` calls `console.warn` (wrong level)                                                                              | main.ts:73                       | → `console.info`                                                                            |
| B2  | `requestUserInput` **never resolves** if the user cancels → the Python fetch hangs until timeout                            | main.ts:500-527 + UserInputModal | resolve with a dedicated sentinel/error `user_cancelled`; return a proper error server-side |
| B3  | Python `test_connection` treats a non-JSON 4xx body as success                                                              | \_transport.py:69-74             | use `_test_connection_ping` (already in the registry!) and require `'pong'`                 |
| B4  | Typo `curl/wwget`                                                                                                           | install.sh:251                   | fix                                                                                         |
| B5  | Divergent versions: pyproject 2.0.0 vs package.json/manifest 2.0.1                                                          | pyproject.toml                   | sync via bump-version flow                                                                  |
| B6  | Dual legacy variant `modify_note_content` (absolute path) + `modify_note_content_by_path`                                   | action_registry.ts:336-384       | keep both (compat) but mark legacy in types + docs                                          |
| B7  | `JSON.stringify(...)` comparisons to detect definition changes (fragile against key order)                                  | python_executor.ts:338,444       | canonical comparison (sorted keys) or stable hash                                           |
| B8  | `eventListeners` memory-only → silently lost on restart                                                                     | main.ts:62                       | **persist into data.json** and restore on load; keep script-side opt-out via `unregister`   |
| B9  | Stale dynamic commands: internal Map cleaned but Obsidian keeps the command registered until reload                         | python_executor.ts:1008-1021     | attempt `(app.commands as any).removeCommand?.(id)` guarded                                 |
| B10 | `runAllPythonScripts` sequential `await`: one blocking script stalls the whole series                                       | python_executor.ts:777-781       | optional per-run execution timeout                                                          |
| B11 | HTTP server: no body size limit, no rate limit, unbounded `body += chunk` accumulation                                      | main.ts:392-395                  | cap (e.g. 10 MB) + 413                                                                      |
| B12 | Settings discovery **executes** every enabled script (arbitrary code on refresh)                                            | python_executor.ts               | see Future-SOTA F1 (AST-based discovery without execution)                                  |
| B13 | `logApiAction` extracts `sourceScript` from `payload.scriptPath` but most payloads use `path`/nothing → audit barely useful | action_handler.ts:28             | normalize a request `_meta.source_script` set by the Python client                          |
| B14 | `getScriptsFolderPath` returns `''` as BOTH sentinel and potentially-valid value                                            | python_executor.ts:25            | return `string \| null`                                                                     |

---

## 5. The "Python Bridge SOTA" blueprint (merge of everything best)

If we combined the best of each solution into the bridge:

1. **Secure transport** _(LRA)_: bearer token generated at install, injected client-side via env var `OBSIDIAN_BRIDGE_TOKEN`; optional self-signed HTTPS; constant-time compare.
2. **MCP surface** _(LRA)_: MCP Streamable HTTP endpoint where **every enabled Python script becomes an MCP tool** — `define_settings` doubles as the argument schema (name, description, types). Claude/Cursor discover and invoke your scripts directly.
3. **Surgical writes** _(LRA)_: new actions `append_note`, `prepend_note`, `replace_in_note(path, heading?, block_id?, old_string, new_string)`, `set_frontmatter_key(path, key, value)` — eliminates full-replace race conditions.
4. **Search** _(CLI/LRA)_: `search_vault(query)` (Obsidian full-text) + simplified metadata filters.
5. **Robust events** _(SC)_: configurable debounce per event (default 500 ms on vault-modify/metadata-changed) + **listener persistence** in data.json.
6. **Advanced execution** _(Code Suite/code-runner)_: optional `daemon` mode — a long-lived Python process connected over a local WebSocket receiving events and streaming stdout; Cancel button in a notice.
7. **URI triggers** _(SC/CST)_: `obsidian://python-bridge?run=<script>&args=…` (behind a setting, disabled by default).
8. **Rich prompts** _(QuickAdd)_: `request_user_choice(options[], multi?)`, `request_form(fields[])` — suggester + checkboxes + multi-field forms.
9. **Secrets** _(QuickAdd)_: `"secret"` setting type stored outside data.json, never returned in logs.
10. **Quality** _(QuickAdd/LRA)_: vitest/jest suites (action registry, validators, Python transport mocked), GitHub Actions: lint (eslint+ruff+tsc), tests, build, **automatic release** (main.js + manifest + .py lib assets).
11. **Living docs** _(CST)_: demo vault `examples/` installable in one command, each note documenting a capability with a runnable script.
12. **Official-CLI complementarity**: detect the CLI, optional `cli_command(command)` action + docs "when to use which".

---

## 6. Future SOTA — directions that do not exist today

| #      | Idea                                     | What & why                                                                                                                                                                                                        | Proof of absence                                                        | Impact | Effort   |
| ------ | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------ | -------- |
| **F1** | **AST-based settings discovery**         | Parse `define_settings([...])` with `ast` (stdlib) WITHOUT executing the script → zero code execution on refresh, even for unknown scripts. Changes the security posture: discovery becomes safe by construction. | Everyone executes (bridge `--get-settings-json`, QA imports the module) | 🌋     | medium   |
| **F2** | **Every script = auto-exposed MCP tool** | `define_settings` → MCP schema; the script becomes invocable by any AI agent. First bridge ever turning user scripts into MCP tools. None of the 17 solutions transforms _user_ scripts into MCP tools.           | LRA exposes _fixed_ tools; no project exposes the _user's own_ scripts  | 🌋🌋   | medium   |
| **F3** | **WebSocket daemon mode**                | Long-lived Python process subscribes to events (push, not re-spawn) → real-time watchers (ML indexing, smart sync, auto-tagging).                                                                                 | Nobody: SC re-spawns, bridge re-spawns                                  | 🌋     | high     |
| **F4** | **`python-bridge` notebook cells**       | Executable blocks inside notes with persisted output + shared state, powered by the bridge (plots included). Code Suite × bridge fusion.                                                                          | Code Suite does it as a bare subprocess, without vault API or settings  | 🌋     | high     |
| **F5** | **Per-script permission profiles**       | Declarative manifest (`permissions: [vault.read, network]`) enforced server-side: out-of-scope actions get 403. First true granular sandbox in the category.                                                      | Nobody sandboxes for real                                               | 🌋     | med-high |
| **F6** | **Python REPL panel inside Obsidian**    | Side panel IPython speaking to the bridge (autocompletion on the API, vault inspection). Interactivity does it inline-in-note; nobody offers a dedicated typed-API panel.                                         | —                                                                       | 🌋     | high     |
| **F7** | **Multi-vault orchestration**            | The Python client discovers all active ports/vaults (shared handshake file) and drives N vaults from one script.                                                                                                  | Multiple ports documented but no discovery                              | 🌘     | low      |

---

## 7. Prioritized proposed roadmap

### Wave 1 — Clean up (quick wins, ~1 week)

- [x→now] B1-B5, B7, B14 (trivial bugs)
- [ ] B2: clean cancellation of `requestUserInput`
- [ ] B11: body size cap + 413
- [ ] B8: persist event listeners in data.json
- [ ] G1: bearer token (env var + header, 401 otherwise)
- [ ] G6: configurable event debounce
- [ ] Align versions (pyproject ← package.json)
- [ ] Minimal CI: GitHub Actions (lint + tsc + ruff + build)

### Wave 2 — Test & extend the API (2-3 weeks)

- [ ] Test suites: action registry + validators (vitest), Python client (pytest + `responses`)
- [ ] Actions: `append_to_note`, `prepend_to_note`, `search_notes`, `set_frontmatter_key`, `delete_frontmatter_key`, `replace_in_section`
- [ ] Rich prompts: `request_user_choice` (suggester/checkbox), `request_form`
- [ ] `secret` setting type (stored outside data.json)
- [ ] URI scheme `obsidian://python-bridge?run=` (disabled by default)
- [ ] GH Action automatic release (assets: main.js, manifest, zip, ObsidianPluginDevPythonToJS.py)

### Wave 3 — SOTA (1-2 months)

- [ ] **MCP server**: fixed tools (read/write/search/list) + **F2 scripts-as-tools**
- [ ] **F1 AST-based discovery** (safe by default, execution opt-in)
- [ ] Heading-scoped surgical replace (markdown-patch style)
- [ ] Runnable documentation demo vault
- [ ] Store review re-submission backed by the new quality story (tests+CI)

### Wave 4 — Transcend (moonshots)

- [ ] F3 WebSocket daemon, F4 notebook cells, F5 permission profiles, F7 multi-vaults

---

## Main sources

- Repo: https://github.com/mathe00/obsidian-plugin-python-bridge (121 ⭐, store PR #6315)
- Official CLI: https://obsidian.md/cli · https://help.obsidian.md/cli (Obsidian 1.12.4+)
- Local REST API + MCP: https://github.com/coddingtonbear/obsidian-local-rest-api
- QuickAdd (secrets, script settings): https://quickadd.obsidian.guide/docs/UserScripts/
- Shell commands: https://publish.obsidian.md/shellcommands
- Execute Code: https://github.com/twibiral/obsidian-execute-code
- Code Suite: https://github.com/felixleopold/obsidian-code-suite
- CodeScript Toolkit: https://github.com/mnaoumov/obsidian-codescript-toolkit
- Templater user scripts: https://silentvoid13.github.io/Templater/user-functions/script-user-functions.html
- Python Scripter: https://github.com/nickrallison/obsidian-python-scripter
- Interactivity: https://community.obsidian.md/plugins/interactivity
- Official CLI wrapper: https://github.com/MadnessOverflow/py-wrapper-for-obsidian-cli
- Notion MCP vs API: https://www.scalekit.com/blog/notion-mcp-vs-api
