// --- src/utils/debounce.ts ---
// Per-key trailing debounce used to tame high-frequency Obsidian events.
//
// Events like `vault-modify` / `metadata-changed` fire in bursts while a note
// is being typed into. Spawning one Python process per burst event wastes
// resources and causes re-entrancy chaos in scripts. A DebounceMap collapses
// bursts into ONE trigger per key after the configured quiet period.

/**
 * Generic keyed trailing-debounce scheduler.
 */
export class DebounceMap {
  private timers: Map<string, ReturnType<typeof setTimeout>> = new Map();

  /**
   * @param defaultDelayMs Quiet period applied when no per-key override exists.
   * @param getDelayMs Optional resolver for per-key delays (wins over default).
   */
  constructor(
    private readonly defaultDelayMs: number,
    private readonly getDelayMs?: (key: string) => number | undefined
  ) {}

  /**
   * (Re-)arms the timer for `key`. Any previously pending invocation for this
   * key is cancelled — only the LAST call within the window fires.
   *
   * @param key Debounce bucket key (e.g. event name or "event\0script").
   * @param fn The callback to run once the window expires.
   */
  schedule(key: string, fn: () => void): void {
    this.cancel(key);
    const override = this.getDelayMs?.(key);
    const delay =
      typeof override === 'number' && override >= 0
        ? override
        : this.defaultDelayMs;
    // delay === 0 → still async (next tick) but effectively immediate.
    const timer = setTimeout(() => {
      this.timers.delete(key);
      try {
        fn();
      } catch (error) {
        // Never let a debounced callback crash the host process.
        console.error(`DebounceMap: callback for '${key}' threw:`, error);
      }
    }, delay);
    // Do not hold the process open just for a pending debounce.
    if (typeof timer.unref === 'function') timer.unref();
    this.timers.set(key, timer);
  }

  /** Cancels any pending invocation for a key. */
  cancel(key: string): void {
    const existing = this.timers.get(key);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(key);
    }
  }

  /** True when an invocation is currently pending for the key. */
  isPending(key: string): boolean {
    return this.timers.has(key);
  }

  /** Cancels everything (used on plugin unload). */
  clearAll(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}
