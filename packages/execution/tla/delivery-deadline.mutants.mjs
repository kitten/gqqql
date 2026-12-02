export default [
  { name: 'include subscription idle time in its event deadline', property: 'deadlineAfterStart',
    find: 'ticks - startedAt < 2', replace: 'ticks < 2' },
  { name: 'restart the deadline after the initial payload', property: 'keepsOriginDeadline',
    find: 'initial = true;', replace: 'initial = true;\n  startedAt = ticks;' },
  { name: 'discard timeout without a terminal error', property: 'deadlineEmitsTimeout',
    find: 'timedOut = true;', replace: 'timedOut = false;' },
  { name: 'emit a settled result after timeout or disconnect', property: 'noLateDelivery',
    find: "if (state !== 'active' || mode === 'incremental' && !initial) return;",
    replace: "if (state !== 'active') { if ((expired || disconnect) && emitted === cutoff) emitted += 1; return; }\n  if (mode === 'incremental' && !initial) return;" },
  { name: 'skip teardown on a deadline', property: 'closesOnce',
    find: "cutoff = emitted;\n  state = 'closed';\n  closes += 1;\n};\n\nexport const complete",
    replace: "cutoff = emitted;\n  state = 'closed';\n};\n\nexport const complete" },
];
