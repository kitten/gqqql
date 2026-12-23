/*
 * LLP 0008 and LLP 0012. Models traversal control in
 * packages/visitor/src/index.ts for the composed validator (Spec §5).
 * The callbacks are abstract rules. See README.md for the model bounds.
 */

type Visit = { node: number; entering: boolean };
type Frame = { visit: Visit; depth: number };
type Trigger = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
type Interrupt = 'Skip' | 'Break';
type Control = { trigger: Trigger; interrupt: Interrupt };
type RuleState = { suspended: number; trace: Visit[] };
type Outcome = { broken: boolean; trace: Visit[] };

const root = 1;
const branch = 2;
const leaf = 3;
const sibling = 4;
const active = 0;
const stopped = -1;

let reverseSiblings!: boolean;
let firstTrigger!: Trigger;
let firstInterrupt!: Interrupt;
let secondTrigger!: Trigger;
let secondInterrupt!: Interrupt;

const children = (node: number): number[] =>
  node === root ? (reverseSiblings ? [sibling, branch] : [branch, sibling])
    : node === branch ? [leaf] : [];

const controls = (): Control[] => [
  { trigger: firstTrigger, interrupt: firstInterrupt },
  { trigger: secondTrigger, interrupt: secondInterrupt },
];
const flow = (visit: Visit, control: Control) =>
  control.trigger === 2 * visit.node - (visit.entering ? 1 : 0)
    ? control.interrupt : 'Next';

const enter = (node: number, depth: number): Frame => ({ visit: { node, entering: true }, depth });
const empty: RuleState = { suspended: active, trace: [] };
let rules: RuleState[] = [empty, empty];
let pending: Frame[] = [enter(root, 1)];
let previousDepth = 1;

const deliver = (frame: Frame, rule: RuleState, control: Control): RuleState => {
  if (rule.suspended !== active) {
    const resume = !frame.visit.entering && rule.suspended === frame.depth;
    return { suspended: resume ? active : rule.suspended, trace: rule.trace };
  }
  const decision = flow(frame.visit, control);
  const suspended = decision === 'Break' ? stopped
    : decision === 'Skip' && frame.visit.entering ? frame.depth : active;
  return { suspended, trace: [...rule.trace, frame.visit] };
};

export const advance = () => {
  if (pending.length === 0) return;
  const frame = pending[0];
  const nextRules = rules.map((rule, index) => deliver(frame, rule, controls()[index]));
  const descend = nextRules.some((rule) => rule.suspended === active);
  const allStopped = nextRules.every((rule) => rule.suspended === stopped);
  const rest = pending.slice(1);
  const leave: Frame = { visit: { node: frame.visit.node, entering: false }, depth: frame.depth };
  const descendants = frame.visit.entering && descend
    ? children(frame.visit.node).map((node) => enter(node, frame.depth + 1))
    : [];

  rules = nextRules;
  previousDepth = frame.depth;
  pending = allStopped ? [] : frame.visit.entering ? [...descendants, leave, ...rest] : rest;
};

/** @terminating */
export const finished = () => pending.length === 0;

// A standalone traversal prunes by returning from the current subtree.
// Break propagates up through parents, bypassing their leave and later siblings.
const walkIndependently = (nodes: number[], control: Control): Outcome => {
  if (nodes.length === 0) return { broken: false, trace: [] };
  const node = nodes[0];
  const entry: Visit = { node, entering: true };
  const onEnter = flow(entry, control);
  if (onEnter === 'Break') return { broken: true, trace: [entry] };
  if (onEnter === 'Skip') {
    const later = walkIndependently(nodes.slice(1), control);
    return { broken: later.broken, trace: [entry, ...later.trace] };
  }

  const inside = walkIndependently(children(node), control);
  if (inside.broken) return { broken: true, trace: [entry, ...inside.trace] };

  const exit: Visit = { node, entering: false };
  const trace = [entry, ...inside.trace, exit];
  if (flow(exit, control) === 'Break') return { broken: true, trace };

  const later = walkIndependently(nodes.slice(1), control);
  return { broken: later.broken, trace: [...trace, ...later.trace] };
};

/* @ref LLP 0023#validation-traversal */
export const ruleTracesAgree = () =>
  !finished() || controls().every((control, index) =>
    rules[index].trace === walkIndependently([root], control).trace);

/* @ref LLP 0023#validation-traversal */
export const descentHasActiveRule = () =>
  finished() || pending[0].depth <= previousDepth || rules.some((rule) => rule.suspended === active);
