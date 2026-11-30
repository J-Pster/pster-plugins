// Dependency graph over services.json: cycle detection, start order and the dependency closure
// of a request. Pure functions over [{ name, dependsOn }]; declaration order breaks ties so the
// same file always yields the same order.

/** Returns the first dependency cycle as a list of names (first name repeated at the end), or null. */
export function findCycle(services) {
  const byName = new Map(services.map((s) => [s.name, s]));
  const state = new Map(); // name -> 'visiting' | 'done'
  const stack = [];

  function visit(name) {
    state.set(name, 'visiting');
    stack.push(name);
    for (const dep of byName.get(name)?.dependsOn ?? []) {
      if (state.get(dep) === 'visiting') return [...stack.slice(stack.indexOf(dep)), dep];
      if (!state.has(dep) && byName.has(dep)) {
        const cycle = visit(dep);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    state.set(name, 'done');
    return null;
  }

  for (const s of services) {
    if (!state.has(s.name)) {
      const cycle = visit(s.name);
      if (cycle) return cycle;
    }
  }
  return null;
}

/** Every service name, dependencies before dependents. Throws on a cycle. */
export function topoOrder(services) {
  const cycle = findCycle(services);
  if (cycle) throw new Error(`dependency cycle: ${cycle.join(' -> ')}`);
  const byName = new Map(services.map((s) => [s.name, s]));
  const order = [];
  const placed = new Set();
  function place(name) {
    if (placed.has(name)) return;
    for (const dep of byName.get(name).dependsOn) place(dep);
    placed.add(name);
    order.push(name);
  }
  for (const s of services) place(s.name);
  return order;
}

/**
 * The requested names plus everything they depend on (transitively), in start order.
 * Throws on an unknown name.
 */
export function startPlan(services, requested) {
  const byName = new Map(services.map((s) => [s.name, s]));
  const unknown = requested.filter((n) => !byName.has(n));
  if (unknown.length > 0) throw new Error(`unknown service(s): ${unknown.join(', ')}`);
  const needed = new Set();
  const collect = (name) => {
    if (needed.has(name)) return;
    needed.add(name);
    for (const dep of byName.get(name).dependsOn) collect(dep);
  };
  for (const name of requested) collect(name);
  return topoOrder(services).filter((n) => needed.has(n));
}

/** The requested names in stop order (dependents before their dependencies). */
export function stopOrder(services, requested) {
  const set = new Set(requested);
  return topoOrder(services)
    .filter((n) => set.has(n))
    .reverse();
}

/** Names of services that depend on `name`, directly or transitively. */
export function dependentsOf(services, name) {
  const out = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of services) {
      if (out.has(s.name)) continue;
      if (s.dependsOn.some((d) => d === name || out.has(d))) {
        out.add(s.name);
        grew = true;
      }
    }
  }
  return [...out];
}
