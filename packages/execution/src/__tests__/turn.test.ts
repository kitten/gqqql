import { expect, it, vi } from 'vitest';
import { FlushSchedule, yieldToHost } from '../turn';

it('yields across a host turn', async () => {
  let microtaskRan = false;
  queueMicrotask(() => {
    microtaskRan = true;
  });
  await yieldToHost();
  expect(microtaskRan).toBe(true);
});

it('coalesces microtask flushes and cancels without firing', async () => {
  const onFlush = vi.fn();
  const schedule = new FlushSchedule(onFlush);
  schedule.scheduleMicrotask();
  schedule.scheduleMicrotask();
  expect(schedule.scheduled).toBe(true);
  schedule.cancel();
  expect(schedule.scheduled).toBe(false);
  await Promise.resolve();
  expect(onFlush).not.toHaveBeenCalled();

  schedule.scheduleMicrotask();
  await Promise.resolve();
  expect(onFlush).toHaveBeenCalledTimes(1);
  expect(schedule.scheduled).toBe(false);
});

it('cancels timed flush windows and supports immediate flushNow', async () => {
  vi.useFakeTimers();
  try {
    const onFlush = vi.fn();
    const schedule = new FlushSchedule(onFlush);
    schedule.scheduleWindow(25);
    expect(vi.getTimerCount()).toBe(1);
    schedule.cancel();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(50);
    expect(onFlush).not.toHaveBeenCalled();

    schedule.scheduleWindow(25);
    expect(vi.getTimerCount()).toBe(1);
    schedule.flushNow();
    expect(vi.getTimerCount()).toBe(0);
    expect(onFlush).toHaveBeenCalledTimes(1);

    schedule.scheduleWindow(10);
    await vi.advanceTimersByTimeAsync(9);
    expect(onFlush).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(onFlush).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('falls back to setTimeout when setImmediate is unavailable', async () => {
  vi.useFakeTimers();
  const original = globalThis.setImmediate;
  const originalClear = globalThis.clearImmediate;
  try {
    Object.defineProperty(globalThis, 'setImmediate', { value: undefined, configurable: true });
    Object.defineProperty(globalThis, 'clearImmediate', { value: undefined, configurable: true });
    const onFlush = vi.fn();
    const schedule = new FlushSchedule(onFlush);
    schedule.scheduleWindow(0);
    expect(vi.getTimerCount()).toBe(1);
    schedule.cancel();
    expect(vi.getTimerCount()).toBe(0);

    schedule.scheduleTurn();
    await vi.advanceTimersByTimeAsync(0);
    expect(onFlush).toHaveBeenCalledTimes(1);
  } finally {
    Object.defineProperty(globalThis, 'setImmediate', { value: original, configurable: true });
    Object.defineProperty(globalThis, 'clearImmediate', {
      value: originalClear,
      configurable: true,
    });
    vi.useRealTimers();
  }
});

it('guards against stale queued microtasks after cancel and reschedule', async () => {
  const calls: number[] = [];
  const schedule = new FlushSchedule(() => {
    calls.push(calls.length + 1);
  });
  schedule.scheduleMicrotask();
  schedule.cancel();
  schedule.scheduleMicrotask();
  await Promise.resolve();
  await Promise.resolve();
  expect(calls).toEqual([1]);
});
