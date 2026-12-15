<!-- README.md -->

# 🐍 Python Bridge — archived

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![Status: Archived](https://img.shields.io/badge/status-archived-lightgrey?style=flat-square)](https://github.com/mathe00/obsidian-plugin-python-bridge)

> Run Python scripts inside Obsidian — read and modify notes, react to vault
> events, show native modals, and declare settings that render as native UI.
> **This repository is archived and no longer maintained.**

> [!WARNING]
> **Archived (December 2026).** No further development, releases, or security
> fixes are planned. The final code on `main` remains available as-is under
> the MIT license — see [Forking](#forking) for the license terms.

---

<a id="tldr"></a>

## TL;DR

- **What it was:** an Obsidian desktop plugin + a Python client library that
  let you extend your vault with `.py` scripts instead of writing
  TypeScript — dynamic commands, per-script settings UI, event listeners,
  graphical input modals, and (in the final version) an MCP server.
- **Why it is archived:** the world it was built for has changed. Coding
  agents now write, build, and _really test_ Obsidian plugins in
  TypeScript for the cost of a prompt, drive Obsidian through MCP and other
  plugins, and operate on the vault directly through the filesystem. The
  problem this plugin solved — "I am a Python developer who does not want
  to touch JS/TS" — has mostly evaporated. See
  [The maintainer's note](#the-maintainers-note) below.
- **If you still need it for a special use case:** the code remains
  available under MIT — fork, copy, clone, or reimplement it if you wish.
  That is a license permission, not an invitation: no maintenance or
  support should be expected from this repository.

---

## The maintainer's note

I built Python Bridge starting in September 2024, with heavy AI assistance,
because I am comfortable in Python and knew nothing about JavaScript or
TypeScript. At the time, that trade was obvious: without the bridge,
extending Obsidian meant learning a new ecosystem, scaffolding a plugin
project, and shipping JavaScript.

That trade no longer holds. In 2026, software — and verified software — is
very cheap to produce:

- an agent writes a complete TypeScript Obsidian plugin from a prompt;
- agents drive Obsidian as _users_, through MCP servers (including other
  Obsidian plugins that expose the vault) and through scripts;
- agents test plugins for real: they build them, launch Obsidian, click
  through the UI with CDP or screenshots, and inspect the DOM and console —
  the equivalent of a human test pass, produced on demand.

Against that, what remains specific to Python Bridge is narrow: executing
the Python ecosystem itself (existing scripts, data-processing and ML
libraries) from inside the vault, attached to Obsidian's live context —
active note, editor, modals, events, commands. That niche is real, but it
is not wide enough to justify the maintenance cost of a solo project:
desktop-only, Python/`uv` installation friction for every user, a
community-store review still pending since 2024, and a codebase that
grew faster than its test coverage.

So I prefer to archive this repository cleanly, with an honest README,
rather than let it rot silently. The code stays available under MIT:
anyone with a special use case may fork, clone, copy, or reimplement
parts of it — at their own initiative and maintenance cost. I am not
encouraging forks; I am simply not standing in anyone's way.

---

## History

| Period       | Milestone                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sep 2024     | First commits: TypeScript plugin + Python client library over a Unix socket; graphical `input()` modals arrive within weeks.                                                                                                                                                                                                                                                                                                                                           |
| Oct 2024     | Submitted to the Obsidian community plugin list (review pending ever since, PR obsidian-releases#6315).                                                                                                                                                                                                                                                                                                                                                                |
| Apr–May 2025 | v1.0.0 → v2.0.0: HTTP on `127.0.0.1` replaces the socket (Windows/macOS/Linux), automatic Python detection, **`uv` support**, full i18n (30+ languages, RTL), theme control.                                                                                                                                                                                                                                                                                           |
| Sep 2025     | `obsidian_api.ts` modularized into small `src/api/*` modules.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Nov 2025     | Security & compliance sprint: scripts disabled by default, activation warning modal, audit log with rotation, store-review fixes (sentence case, lint), prettier/eslint everywhere.                                                                                                                                                                                                                                                                                    |
| Dec 2025     | Automatic UI language detection (manual override removed).                                                                                                                                                                                                                                                                                                                                                                                                             |
| Apr 2026     | Toolchain overhaul: npm → **bun**, Husky gates, `requirements.txt` replaced by `pyproject.toml`/`uv.lock`, the monolithic Python file decomposed into the `obsidian_python_bridge/` package, action registry extracted, `obsidian` pinned after a Dependabot CVE.                                                                                                                                                                                                      |
| Aug 2026     | One-line interactive installers for Linux/macOS/Windows (`install.sh`, `install.ps1`, `install.bat`).                                                                                                                                                                                                                                                                                                                                                                  |
| Sep 2026     | v2.1.0: **bearer-token auth** on the local HTTP server, **MCP server** (curated `vault_*` tools + every enabled script exposed as `pyb_script_*`), surgical writes (`append_to_note`, `replace_in_section`, granular frontmatter keys), AST-based settings discovery that never executes user code, secret settings stored outside `data.json`, persisted + debounced event listeners, rich prompts (`request_user_choice`, `request_user_form`), opt-in URI triggers. |
| Dec 2026     | **Repository archived.** Final commit adds a bundling smoke check to `validate` — fittingly, the lesson of PR #32, where a dead-code scanner deleted `esbuild.config.mjs` because nothing _imports_ a config file: both build scripts still called it, and the build died. A small parable of the era described above.                                                                                                                                                 |

---

## What the final version does

For existing users and future forkers, the frozen code provides:

| Capability          | Notes                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 49 vault actions    | Notes CRUD, frontmatter, links/backlinks, tags, folders, editor ops (cursor, lines, ranges, scroll), theme, commands, notifications                                                  |
| Surgical writes     | `append_to_note`, `prepend_to_note`, `replace_in_section`, `set_frontmatter_key` — atomic via `vault.process()` / `processFrontMatter`, no full-content races                        |
| Per-script settings | `define_settings()` in Python renders native Obsidian settings UI; `secret` type stored outside `data.json` and redacted from logs                                                   |
| Events              | Vault/Obsidian events spawn listener scripts, with per-event debounce, persisted registrations, and `wait_for_event` long-polling for daemon-style scripts                           |
| Dynamic commands    | One Obsidian command per enabled script — drop a `.py` file, get a shortcut                                                                                                          |
| MCP server          | Stateless JSON-RPC on `/mcp`; curated vault tools + user scripts as tools, dispatched through the same action registry (auth, permissions, audit)                                    |
| Safety              | Localhost-only, bearer token required (generated on first run, injected into spawned scripts), disabled-by-default scripts, optional per-script `# obsidian-permissions:`, audit log |
| Installers          | One-line interactive installers (Linux/macOS/Windows) plus manual release archives                                                                                                   |

Full API documentation for script authors lives in
[`docs/PYTHON_LIBRARY_DOCS.md`](docs/PYTHON_LIBRARY_DOCS.md); the competitive
analysis that motivated v2.1.0 is in
[`docs/SOTA_AUDIT_2026.md`](docs/SOTA_AUDIT_2026.md).

> [!IMPORTANT]
> Running the final version: only execute Python scripts you trust and have
> read. The plugin runs whatever you enable — that was true on day one and
> remains true in the archive. There will be no security updates.

---

## Living alternatives

If you came here to give an AI agent access to Obsidian, you no longer need
this plugin for that. The maintained routes in December 2026 are:

| Route                                           | Pick                                                                                                                                                                                                                                   | Notes                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Official CLI (shell-capable agent, app running) | [Obsidian CLI](https://obsidian.md/cli) + [obsidianmd/obsidian-skills](https://github.com/obsidianmd/obsidian-skills)                                                                                                                  | Official since Feb 2026 (Obsidian 1.12). Live indexes, commands, `eval`, screenshots. Enable in Settings (1.12.7+ installer); packaged as agent _skills_, not MCP — the agent host must run local commands, and the desktop app must be running.                                                                                                                         |
| MCP inside Obsidian (live app state)            | [Local REST API with MCP](https://github.com/coddingtonbear/obsidian-local-rest-api) · [Semantic Notes Vault MCP](https://github.com/aaronsb/obsidian-mcp-plugin) · [MCP Connector](https://github.com/istefox/obsidian-mcp-connector) | Community-store plugins hosting an MCP server. Local REST API is the most adopted — **use 5.6.0 or later** (2026 path-traversal/RCE advisories patched there). Semantic Notes adds Dataview/Bases/graph with granular permissions; MCP Connector adds per-client revocable tokens. Smaller alternative: [Vault as MCP](https://github.com/ebullient/obsidian-vault-mcp). |
| MCP on the filesystem (app closed)              | [MCPVault](https://github.com/bitbonsai/mcpvault) · [StevenStavrakis obsidian-mcp](https://github.com/StevenStavrakis/obsidian-mcp)                                                                                                    | Standalone stdio servers, no plugin or API key needed. MCPVault offers a read-only mode and AST-aware frontmatter; StevenStavrakis offers transactional edits with conflict detection and multi-vault support. No live app state, and filesystem renames do **not** rewrite wikilinks.                                                                                   |
| No MCP at all                                   | A coding agent run inside your vault folder                                                                                                                                                                                            | The most common practitioner setup of 2025–2026: the agent reads/writes `.md` files directly, one less moving part.                                                                                                                                                                                                                                                      |

Older tutorials still point at `MarkusPfundstein/mcp-obsidian` and the
`jacksteamdev` MCP Tools plugin; both are superseded (the latter archived
in May 2026) — check dates before following them.

> [!CAUTION]
> Whatever route you pick, treat write access seriously — practitioner
> consensus is unanimous on this: put the vault under git (or another
> backup) _before_ enabling writes and keep that history outside the
> agent's reach; start read-only, on a copy, or scoped to one folder;
> treat API tokens as vault passwords, keep the plugin updated, and stay
> on loopback; remember note content is untrusted input for a model
> (prompt injection), and that whole-vault reads get expensive fast on
> large vaults.

---

## Forking

Forking is permitted by the MIT license — not encouraged by this
repository, simply not prevented. If you have a special use case in mind,
the mechanics are unremarkable:

1. Fork or clone this repository on GitHub (license: MIT, see [License](#license)), or copy/reimplement whatever parts you need.
2. Remove or replace this archival notice and adapt the name/description.
3. If you intend to publish to the Obsidian community store, give the
   plugin a **unique manifest `id`** and re-run the store review process —
   the historical submission (obsidian-releases#6315) was never merged.
4. Consider adding what this project never got: a real test suite and CI.
   The `validate` script gained a bundling smoke check in the final commit;
   everything beyond that is yours to build.

The MIT attribution terms in [LICENSE](LICENSE) apply. Nothing here
creates an expectation of review, support, or maintenance from the
original author.

---

## License

MIT — see [LICENSE](LICENSE). Freedom and open source, as on day one.

---

_Built solo with heavy AI assistance (ChatGPT 4o, o1-preview, Gemini 2.5 Pro
and successors) by a Python developer who knew no JavaScript — which is,
in the end, exactly why this project existed, and exactly why it can now
be archived. Thank you to everyone who starred, reported, translated,
and reviewed. 🐍_
