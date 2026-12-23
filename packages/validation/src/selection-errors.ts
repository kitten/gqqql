// @ref LLP 0008#validation-api
type Step<T> =
  | { readonly error: T }
  | { readonly claim: Summary<T> }
  | { readonly expand: Summary<T> };

export interface Summary<T> {
  readonly steps: Step<T>[];
  reports?: boolean;
  parents?: this[];
}

export function summarize<S, T, R extends Summary<T>>(
  root: S,
  operation: R & Summary<T>,
  scan: (
    set: S,
    summary: R,
    inline: (set: S) => void,
    spread: (child: R, set?: S) => void,
    error: (value: T) => void,
  ) => void,
  merge?: (parent: R, child: R) => boolean,
) {
  const work: { set: S; summary: R }[] = [{ set: root, summary: operation }];
  const changed: R[] = [];
  const pending: ({ set: S } | { expand: R })[] = [];
  let summary: R;

  function inline(set: S) {
    pending.push({ set });
  }
  function spread(child: R, set?: S) {
    if (set !== undefined) work.push({ set, summary: child });
    // NOTE(@kitten): A parent scans all its inline selections before the next parent.
    if (child.parents?.at(-1) === summary) return;
    if (!child.parents) {
      child.parents = [];
      changed.push(child);
    }
    child.parents.push(summary);
    summary.steps.push({ claim: child });
    pending.push({ expand: child });
  }
  function error(value: T) {
    summary.reports = true;
    summary.steps.push({ error: value });
  }

  for (const item of work) {
    summary = item.summary;
    scan(item.set, summary, inline, spread, error);
    while (pending.length) {
      const next = pending.pop()!;
      if ('expand' in next) summary.steps.push(next);
      else scan(next.set, summary, inline, spread, error);
    }
  }

  for (const child of changed) {
    for (const parent of child.parents!) {
      let update = merge?.(parent, child);
      if (child.reports && !parent.reports) {
        parent.reports = true;
        update = true;
      }
      if (update && parent.parents) changed.push(parent);
    }
  }

  for (const child of changed) child.parents = undefined;

  for (const { summary } of work) {
    if (!summary.reports) {
      summary.steps.length = 0;
      continue;
    }
    let kept = 0;
    for (const step of summary.steps) {
      if (!('error' in step)) {
        const child = 'claim' in step ? step.claim : step.expand;
        if (!child.reports) continue;
      }
      summary.steps[kept++] = step;
    }
    summary.steps.length = kept;
  }
}

export function replay<T>(operation: Summary<T>, report: (value: T) => void) {
  if (!operation.reports) return;
  const owners = new Map<Summary<T>, Summary<T>>();
  const stack = [{ summary: operation, index: 0 }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const step = frame.summary.steps[frame.index++];
    if (!step) stack.pop();
    else if ('error' in step) report(step.error);
    else if ('claim' in step) {
      if (!owners.has(step.claim)) owners.set(step.claim, frame.summary);
    } else if (owners.get(step.expand) === frame.summary) {
      stack.push({ summary: step.expand, index: 0 });
    }
  }
}
