export default [
  {
    name: 'publish the later event as soon as it completes',
    property: 'orderedResponses',
    find: 'id !== emitted.length + 1 || !ready.has(id)',
    replace: '!ready.has(id)',
  },
  {
    name: 'read the latest accepted event payload for every completion',
    property: 'eventResultsIsolated',
    find: 'ready.set(id, payloadOf(id));',
    replace: 'ready.set(id, accepted * 10);',
  },
  {
    name: 'leave active event execution running at unsubscribe',
    property: 'inFlightCancelled',
    find: 'cancelled = running;',
    replace: 'cancelled = new Set<EventId>();',
  },
  {
    name: 'flush a completed buffered event after unsubscribe',
    property: 'noEmissionAfterClose',
    find: 'if (open) emitted.push(response);',
    replace: 'emitted.push(response);',
  },
  {
    name: 'start an event from a pending pull after unsubscribe',
    property: 'noEventAfterClose',
    find: 'if (!open) return;\n  accepted += 1;',
    replace: 'accepted += 1;',
  },
];
