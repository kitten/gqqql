type Branch<I, C> = { items: readonly I[]; context: C };

export function foldLists<I, C, O>(
  input: I,
  context: C,
  read: (input: I, context: C, inList: boolean) => Branch<I, C> | { value: O } | undefined,
  finish: (items: O[], source: I) => O,
): O | undefined {
  const stack: (Branch<I, C> & { source: I; output: O[] })[] = [];
  for (;;) {
    const step = read(input, context, stack.length !== 0);
    if (!step) return;

    let result: O;
    if ('value' in step) result = step.value;
    else if (!step.items.length) result = finish([], input);
    else {
      stack.push({ items: step.items, context: step.context, source: input, output: [] });
      context = step.context;
      input = step.items[0];
      continue;
    }
    while (stack.length) {
      const parent = stack[stack.length - 1];
      const index = parent.output.push(result);
      if (index < parent.items.length) {
        input = parent.items[index];
        context = parent.context;
        break;
      }
      stack.pop();
      result = finish(parent.output, parent.source);
    }

    if (!stack.length) return result;
  }
}
