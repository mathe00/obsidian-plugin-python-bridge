// src/constants.ts
import * as os from 'os';
import * as path from 'path';

/** Default HTTP port if not configured or invalid */
export const DEFAULT_PORT = 27123;

/** Timeout in ms for discovering script settings */
export const SETTINGS_DISCOVERY_TIMEOUT = 5000; // 5 seconds

export const PYTHON_LIBRARY_FILENAME = 'ObsidianPluginDevPythonToJS.py';

// ---------------------------------------------------------------------------
// HTTP server hardening
// ---------------------------------------------------------------------------

/**
 * Maximum accepted request body size (10 MB). Requests exceeding this are
 * destroyed early and answered with 413 — protects against unbounded
 * `body += chunk` memory growth from any local process.
 */
export const MAX_BODY_BYTES = 10 * 1024 * 1024;

/** Number of random bytes in a generated auth token (→ 64 hex chars). */
export const TOKEN_BYTES = 32;

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/**
 * Default debounce windows (ms) per event name. High-frequency events get
 * collapsed so typing in a note does not spawn one Python process per keystroke.
 * Users can override per-event via settings.eventDebounceMs.
 */
export const DEFAULT_EVENT_DEBOUNCE_MS: Record<string, number> = {
  'vault-modify': 500,
  'metadata-changed': 500,
  'layout-change': 300,
  'active-leaf-change': 200,
  'vault-delete': 0,
  'vault-rename': 0,
};

/** Fallback debounce window for events not listed above. */
export const FALLBACK_EVENT_DEBOUNCE_MS = 0;

/** Maximum events buffered per script for wait_for_event long-polling. */
export const EVENT_QUEUE_MAX_PER_SCRIPT = 100;

/** Upper bound (ms) accepted for a single wait_for_event long-poll. */
export const EVENT_WAIT_MAX_MS = 60000;

/** Poll interval (ms) while waiting inside wait_for_event. */
export const EVENT_WAIT_POLL_MS = 150;

// ---------------------------------------------------------------------------
// MCP endpoint
// ---------------------------------------------------------------------------

/** Route served by the embedded MCP server (POST only; GET/DELETE → 405). */
export const MCP_ROUTE = '/mcp';

/**
 * Latest MCP protocol version this build speaks (stateless era).
 * Spec 2026-07-28: no initialize handshake, no sessions; every request is
 * self-contained with its version + client info in `_meta`, and MUST carry
 * `MCP-Protocol-Version` (+ `Mcp-Method` / `Mcp-Name`) headers.
 */
export const MCP_PROTOCOL_VERSION = '2026-07-28';

/** Legacy protocol versions accepted on the same endpoint (session era). */
export const MCP_LEGACY_VERSIONS = [
  '2025-03-26',
  '2025-06-18',
  '2025-11-25',
] as const;

/** Every version advertised in UnsupportedProtocolVersionError payloads. */
export const MCP_SUPPORTED_VERSIONS = [
  MCP_PROTOCOL_VERSION,
  ...MCP_LEGACY_VERSIONS,
];

/**
 * Requests WITHOUT an MCP-Protocol-Version header are treated as this legacy
 * version (permitted by the 2026-07-28 backward-compatibility rules).
 */
export const MCP_DEFAULT_FALLBACK_VERSION = '2025-06-18';

// ---------------------------------------------------------------------------
// URI triggers
// ---------------------------------------------------------------------------

/** Custom protocol handled when settings.allowUriTriggers is enabled. */
export const BRIDGE_PROTOCOL = 'python-bridge';

// ---------------------------------------------------------------------------
// Multi-vault discovery
// ---------------------------------------------------------------------------

/**
 * Shared registry of running bridge instances, written on every plugin load:
 * { "<port>": { "vaultPath": …, "vaultName": …, "updated": iso8601 } }
 * Lives under the user's home directory so external Python processes can
 * discover every vault without hardcoding ports.
 */
export function instancesRegistryPath(): string {
  return path.join(os.homedir(), '.obsidian-python-bridge', 'instances.json');
}

// ---------------------------------------------------------------------------
// AST-based settings discovery (safe mode)
// ---------------------------------------------------------------------------

/**
 * Python snippet executed as `python -c SNIPPET <script.py>` to extract the
 * literal argument of define_settings([...]) WITHOUT executing user code.
 *
 * Strategy: walk the AST, find `define_settings(...)` and literal-evaluate
 * the argument. A direct list literal is evaluated in place; a bare variable
 * name (e.g. `define_settings(MY_SETTINGS)`) is resolved through its
 * module-level assignment — still a pure static read, no user code runs.
 * Anything else dynamic (calls, comprehensions) fails gracefully → empty
 * list. This is what makes discovery safe by construction.
 */
export const AST_DISCOVERY_SNIPPET = `
import ast, json, sys

def _resolve_module_literal(tree, name):
    """Return the literal value assigned to a module-level variable."""
    for node in tree.body:
        targets = []
        if isinstance(node, ast.Assign):
            targets = node.targets
        elif isinstance(node, ast.AnnAssign) and node.value is not None:
            targets = [node.target]
        for target in targets:
            if isinstance(target, ast.Name) and target.id == name:
                try:
                    return ast.literal_eval(node.value)
                except Exception:
                    return None
    return None

def _find_define_settings(tree):
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Name) and func.id == 'define_settings':
                return node
            if isinstance(func, ast.Attribute) and func.attr == 'define_settings':
                return node
    return None

def main():
    path = sys.argv[1]
    try:
        with open(path, 'r', encoding='utf-8') as fh:
            source = fh.read()
        tree = ast.parse(source, filename=path)
    except Exception as exc:  # unreadable or unparsable file -> no settings
        print(json.dumps({"__ast_error__": str(exc)}))
        return
    call = _find_define_settings(tree)
    if call is None or not call.args:
        print('[]')
        return
    arg = call.args[0]
    # Bare variable reference (documented pattern: define_settings(MY_SETTINGS))
    if isinstance(arg, ast.Name):
        resolved = _resolve_module_literal(tree, arg.id)
        if isinstance(resolved, list):
            print(json.dumps(resolved))
            return
        print(json.dumps({"__ast_dynamic__": True}))
        return
    try:
        value = ast.literal_eval(arg)
    except Exception:
        # Dynamic argument: cannot evaluate statically. Signal explicitly so
        # the caller can decide whether to fall back to exec-mode discovery.
        print(json.dumps({"__ast_dynamic__": True}))
        return
    if not isinstance(value, list):
        print(json.dumps({"__ast_error__": "define_settings argument is not a list"}))
        return
    print(json.dumps(value))

main()
`.trim();
