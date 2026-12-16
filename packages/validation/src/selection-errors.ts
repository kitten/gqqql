// @ref LLP 0008#validation-api
type Step<T> =
  | { readonly error: T }
  | { readonly claim: Summary<T> }
  | { readonly expand: Summary<T> };

export interface Summary<T> {
  readonly steps: Step<T>[];
  reports?: boolean;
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
  const parents = new Map<R, R[]>();
  const changed = new Set<R>();
  for (const { set, summary } of work) {
    const pending: ({ set: S } | { expand: R })[] = [{ set }];
    const children = new Set<R>();
    function inline(set: S) {
      pending.push({ set });
    }
    function spread(child: R, set?: S) {
      if (set !== undefined) work.push({ set, summary: child });
      if (children.has(child)) return;
      children.add(child);
      const callers = parents.get(child);
      if (callers) callers.push(summary);
      else parents.set(child, [summary]);
      changed.add(child);
      summary.steps.push({ claim: child });
      pending.push({ expand: child });
    }
    function error(value: T) {
      summary.reports = true;
      summary.steps.push({ error: value });
    }
    while (pending.length) {
      const item = pending.pop()!;
      if ('expand' in item) summary.steps.push(item);
      else scan(item.set, summary, inline, spread, error);
    }
  }

  for (const child of changed) {
    changed.delete(child);
    for (const parent of parents.get(child) ?? []) {
      if (merge?.(parent, child)) changed.add(parent);
      if (child.reports && !parent.reports) {
        parent.reports = true;
        changed.add(parent);
      }
    }
  }

  for (const { summary } of work) {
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
