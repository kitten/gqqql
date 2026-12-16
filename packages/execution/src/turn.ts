// @ref LLP 0010#execution-and-validation-decisions

export function yieldToHost(): Promise<void> {
  return new Promise(resolve => (globalThis.setImmediate ?? setTimeout)(resolve));
}

export class FlushSchedule {
  private timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  private immediateHandle: ReturnType<typeof setImmediate> | undefined;
  private microtask = false;
  private active = false;
  private generation = 0;

  constructor(private readonly onFlush: () => void) {}

  get scheduled(): boolean {
    return this.active;
  }

  scheduleMicrotask(): void {
    if (this.active) return;
    this.active = true;
    this.microtask = true;
    const generation = ++this.generation;
    queueMicrotask(() => this.fireMicrotask(generation));
  }

  scheduleTurn(): void {
    if (this.active) {
      if (!this.microtask) return;
      this.microtask = false;
    }
    this.active = true;
    this.generation++;
    if (typeof globalThis.setImmediate === 'function') {
      this.immediateHandle = globalThis.setImmediate(this.fireHost);
    } else {
      this.timeoutHandle = setTimeout(this.fireHost, 0);
    }
  }

  scheduleWindow(ms: number): void {
    if (ms === 0) {
      this.scheduleTurn();
      return;
    }
    if (this.active) {
      if (!this.microtask) return;
      this.microtask = false;
    }
    this.active = true;
    this.generation++;
    this.timeoutHandle = setTimeout(this.fireHost, ms);
  }

  cancel(): void {
    this.active = false;
    this.microtask = false;
    this.generation++;
    if (this.immediateHandle !== undefined) {
      const handle = this.immediateHandle;
      this.immediateHandle = undefined;
      globalThis.clearImmediate?.(handle);
    }
    if (this.timeoutHandle !== undefined) {
      const handle = this.timeoutHandle;
      this.timeoutHandle = undefined;
      clearTimeout(handle);
    }
  }

  flushNow(): void {
    if (!this.active) return;
    this.cancel();
    this.onFlush();
  }

  private fireMicrotask(generation: number): void {
    if (!this.active || !this.microtask || generation !== this.generation) return;
    this.active = false;
    this.microtask = false;
    this.onFlush();
  }

  private readonly fireHost = (): void => {
    if (!this.active || this.microtask) return;
    this.active = false;
    this.immediateHandle = undefined;
    this.timeoutHandle = undefined;
    this.onFlush();
  };
}
