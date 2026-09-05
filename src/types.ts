// --- src/types.ts ---
// Contains shared type definitions for the Obsidian Python Bridge plugin.

// Type for dropdown options in settings
export type DropdownOption = string | { value: string; display: string };

// Definition for a single setting discovered from a Python script
export interface ScriptSettingDefinition {
  key: string;
  /**
   * "secret" behaves like text but the value is stored OUTSIDE data.json
   * (in the app's localStorage-backed secret store) and is redacted in logs.
   */
  type:
    | 'text'
    | 'textarea'
    | 'number'
    | 'toggle'
    | 'dropdown'
    | 'slider'
    | 'secret';
  label: string;
  description: string;
  default: string | number | boolean;
  options?: DropdownOption[]; // Only used for 'dropdown' type
  min?: number; // Used for 'number' and 'slider' types
  max?: number; // Used for 'number' and 'slider' types
  step?: number; // Used for 'number' and 'slider' types
}

// Structure for the plugin's overall settings
export interface PythonBridgeSettings {
  pythonScriptsFolder: string;
  httpPort: number;
  disablePyCache: boolean;
  pythonExecutablePath: string; // Path to custom Python/uv executable
  /** Cache of settings definitions discovered from Python scripts. Key: relative script path */
  scriptSettingsDefinitions: Record<string, ScriptSettingDefinition[]>;
  /** User-configured values for script settings. Key: relative script path, Value: { settingKey: value } */
  scriptSettingsValues: Record<
    string,
    Record<string, string | number | boolean>
  >;
  /** User-configured activation status for scripts. Key: relative script path, Value: boolean (true=active, false=inactive) */
  scriptActivationStatus: Record<string, boolean>;
  /** User-configured auto-start status for scripts. Key: relative script path, Value: boolean (true=auto-start) */
  scriptAutoStartStatus: Record<string, boolean>;
  /** User-configured auto-start delay (in seconds) for scripts. Key: relative script path, Value: number */
  scriptAutoStartDelay: Record<string, number>;
  autoSetPYTHONPATH: boolean; // Setting to control automatic PYTHONPATH modification
  /**
   * Bearer token required on every HTTP request (Authorization header).
   * Empty string disables auth entirely (legacy mode — NOT recommended).
   * Generated automatically on first load when missing.
   */
  authToken: string;
  /** Per-event debounce windows in milliseconds. Key = event name. */
  eventDebounceMs: Record<string, number>;
  /**
   * Persisted event-listener registrations so scripts survive Obsidian
   * restarts without re-registering themselves. Key = event name,
   * Value = list of script relative paths.
   */
  registeredListeners: Record<string, string[]>;
  /**
   * How settings definitions are discovered:
   *  - "ast"  (default): parse define_settings() statically — the script is
   *    NEVER executed during discovery. Safe by construction.
   *  - "exec": legacy behavior — runs each enabled script with
   *    --get-settings-json. Needed only for dynamically-computed settings.
   */
  settingsDiscoveryMode: 'ast' | 'exec';
  /** Allow triggering scripts via obsidian://python-bridge?run=… URIs. */
  allowUriTriggers: boolean;
  /**
   * Declared permission categories per script (parsed from a
   * `# obsidian-permissions:` comment). Key = relative script path.
   */
  scriptPermissions: Record<string, string[]>;
  /**
   * When true, an action whose category is not declared by the calling
   * script is rejected with a permission error. When false (default),
   * permissions are advisory only (logged, not enforced).
   */
  enforceScriptPermissions: boolean;
  /**
   * Optional kill-switch for script execution, in seconds. 0 disables.
   * Applies to manual/auto-start/event runs (not settings discovery).
   */
  scriptExecutionTimeout: number;
  /** Audit log settings */
  auditLog: {
    enabled: boolean;
    logFilePath?: string;
    maxLogFileSize?: number; // in bytes
    maxLogFiles?: number;
  };
}

// Structure for JSON responses sent TO the Python client
export interface JsonResponse {
  status: 'success' | 'error';
  data?: unknown;
  error?: string;
}

// Structure for JSON requests received FROM the Python client
export interface JsonRequest {
  action: string;
  payload?: {
    absolute?: boolean; // For get_all_note_paths
    return_format?: string; // For get_active_note_content
    // Add other potential payload structures here as a union if they become more defined
    [key: string]: unknown; // Allow other arbitrary keys for now
  };
  /**
   * Request metadata set by the official Python client:
   * identifies WHICH script issued this API call. Used for permission
   * enforcement and meaningful audit trails.
   */
  _meta?: {
    source_script?: string;
    client_version?: string;
    [key: string]: unknown;
  };
}

/**
 * A single queued event delivered to a waiting listener via wait_for_event.
 */
export interface EventEnvelope {
  eventName: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

/**
 * Permission categories an action may require. Scripts declare the ones they
 * need via `# obsidian-permissions:` comments; the dispatcher checks them
 * when enforceScriptPermissions is enabled.
 */
export type PermissionCategory =
  | 'vault.read'
  | 'vault.write'
  | 'search'
  | 'ui'
  | 'events'
  | 'system';

// Audit log entry structure
export interface AuditLogEntry {
  timestamp: string;
  type: 'script_execution' | 'api_action';
  action?: string;
  scriptName?: string;
  triggerType?: string;
  exitCode?: number;
  status?: 'success' | 'error';
  error?: string;
  sourceScript?: string;
  /** Request payload, redacted before writing (never contains secrets). */
  payload?: Record<string, unknown>;
}
