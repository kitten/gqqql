// @ref LLP 0010#execution-and-validation-decisions

export function yieldToHost(): Promise<void> {
  return new Promise(resolve => (globalThis.setImmediate ?? setTimeout)(resolve));
}

export class FlushSchedule {
  private handle: ReturnType<typeof setTimeout> | ReturnType<typeof setImmediate> | undefined;
  private immediate = false;
  private microtask = false;
  private active = false;

  constructor(private readonly onFlush: () => void) {}

  get scheduled(): boolean {
    return this.active;
  }

  scheduleMicrotask(): void {
    if (this.active) return;
    this.active = true;
    this.microtask = true;
    queueMicrotask(this.fireMicrotask);
  }

  scheduleTurn(): void {
    if (this.active) {
      if (!this.microtask) return;
      this.microtask = false;
    }
    this.active = true;
    if (typeof globalThis.setImmediate === 'function') {
      this.immediate = true;
      this.handle = globalThis.setImmediate(this.fireHost);
    } else {
      this.immediate = false;
      this.handle = setTimeout(this.fireHost, 0);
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
    this.immediate = false;
    this.handle = setTimeout(this.fireHost, ms);
  }

  cancel(): void {
    this.active = false;
    this.microtask = false;
    if (this.handle !== undefined) {
      const handle = this.handle;
      this.handle = undefined;
      if (this.immediate && typeof globalThis.clearImmediate === 'function') {
        globalThis.clearImmediate(handle as ReturnType<typeof setImmediate>);
      } else {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      }
    }
  }

  flushNow(): void {
    if (!this.active) return;
    this.cancel();
    this.onFlush();
  }

  private readonly fireMicrotask = (): void => {
    if (!this.active || !this.microtask) return;
    this.active = false;
    this.microtask = false;
    this.onFlush();
  };

  private readonly fireHost = (): void => {
    if (!this.active) return;
    this.active = false;
    this.handle = undefined;
    this.immediate = false;
    this.onFlush();
  };
}
