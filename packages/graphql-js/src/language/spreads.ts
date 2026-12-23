import type { FragmentSpreadNode, SelectionSetNode } from './ast';
import { Kind } from './kinds';

export function visitFragmentSpreads(
  set: SelectionSetNode,
  accept: (spread: FragmentSpreadNode) => void,
): void {
  for (const selection of set.selections) {
    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      accept(selection);
    } else if (selection.selectionSet) {
      visitFragmentSpreads(selection.selectionSet, accept);
    }
  }
}
