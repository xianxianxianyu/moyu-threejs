/**
 * Axis 3 · Offline exhaustive FSM model checker (eval §B.2).
 *
 * Explicit-state BFS over the product (state × guard valuation). Guards are free Booleans (finite abstraction),
 * events are environment-controlled, and transition resolution follows the kernel exactly: for (state, event) take
 * the highest-priority transition whose guard holds. `timeout` is enabled only in timed states.
 *
 * Properties: P1 deadlock-free · P1b recovery to initial · P2 reachability · P3 mutex invariants · P3b grip
 * required while attacking · P4 interrupt releases hitbox & keeps grip · P6 initial holds no locks · P7 no Zeno
 * timers · P8 deterministic priorities. Every violation carries the shortest event trace from the initial state.
 */
import type { FsmDefinition, FsmFlagName, FsmStateSpec } from '../../src/assets/dynamic/dynamicContract';

export type FsmPropertyId =
  | 'schema'
  | 'P1_deadlock_free'
  | 'P1b_recovery_to_initial'
  | 'P2_reachability'
  | 'P3_mutex_invariant'
  | 'P3b_grip_required'
  | 'P4_interrupt_lock_release'
  | 'P6_initial_holds_no_locks'
  | 'P7_no_zeno_timers'
  | 'P8_deterministic_priority';

export interface FsmViolation {
  readonly property: FsmPropertyId;
  readonly state: string;
  readonly detail: string;
  /** Shortest event trace from the initial state to the offending state (`event[guard=…]`). */
  readonly counterexample: readonly string[];
}

export interface FsmCheckResult {
  readonly fsmId: string;
  readonly states: number;
  readonly reachableStates: number;
  readonly transitions: number;
  readonly events: number;
  readonly guardValuations: number;
  readonly productStatesExplored: number;
  readonly properties: Readonly<Record<FsmPropertyId, boolean>>;
  readonly violations: readonly FsmViolation[];
  readonly pass: boolean;
  readonly ms: number;
}

const INTERRUPT_KINDS = new Set(['hitstun', 'dodge', 'stagger']);
const LOCK_FLAGS: readonly FsmFlagName[] = ['locksHitbox', 'attacking'];

export function checkFsm(def: FsmDefinition): FsmCheckResult {
  const t0 = performance.now();
  const violations: FsmViolation[] = [];
  const S = def.states;
  const idx = new Map<string, number>();
  S.forEach((s, i) => idx.set(s.id, i));
  const evIdx = new Map<string, number>();
  def.events.forEach((e, i) => evIdx.set(e, i));
  const nG = def.guards.length;
  const nV = 1 << nG;
  let reachableCount = 0;

  // Schema validation
  for (const t of def.transitions) {
    if (!idx.has(t.from)) violations.push({ property: 'schema', state: t.from, detail: `transition from unknown state ${t.from}`, counterexample: [] });
    if (!idx.has(t.to)) violations.push({ property: 'schema', state: t.to, detail: `transition to unknown state ${t.to}`, counterexample: [] });
    if (!evIdx.has(t.event)) violations.push({ property: 'schema', state: t.from, detail: `unknown event ${t.event}`, counterexample: [] });
    if (t.guardName && !def.guards.includes(t.guardName)) violations.push({ property: 'schema', state: t.from, detail: `unknown guard ${t.guardName}`, counterexample: [] });
  }
  const init = idx.get(def.initialState);
  if (init === undefined) {
    violations.push({ property: 'schema', state: def.initialState, detail: 'initial state not declared', counterexample: [] });
    return finish();
  }

  // Transition table sorted like the kernel (priority desc, then target index).
  const table: { to: number; guard: number; priority: number }[][][] = S.map(() => def.events.map(() => []));
  for (const t of def.transitions) {
    const f = idx.get(t.from), to = idx.get(t.to), e = evIdx.get(t.event);
    if (f === undefined || to === undefined || e === undefined) continue;
    table[f][e].push({ to, guard: t.guardName ? def.guards.indexOf(t.guardName) : -1, priority: t.priority });
  }
  for (const row of table) for (const l of row) l.sort((a, b) => b.priority - a.priority || a.to - b.to);
  const timeoutEv = evIdx.get('timeout') ?? -1;

  const timed = (s: FsmStateSpec) => s.durationS !== undefined;
  const step = (s: number, v: number, e: number): number => {
    if (e === timeoutEv && !timed(S[s])) return -1;
    for (const tr of table[s][e]) if (tr.guard < 0 || (v >> tr.guard) & 1) return tr.to;
    return -1;
  };
  const label = (e: number, v: number) => {
    const g = def.guards.filter((_, i) => (v >> i) & 1);
    return g.length ? `${def.events[e]}[${g.join('&')}]` : def.events[e];
  };

  // BFS (states; guard valuations explored per state) with parent pointers for shortest counterexamples.
  const parent = new Int32Array(S.length).fill(-2);
  const parentLabel: string[] = new Array(S.length).fill('');
  parent[init] = -1;
  const queue = [init];
  let explored = 0;
  while (queue.length) {
    const s = queue.shift() as number;
    for (let v = 0; v < nV; v++) {
      explored++;
      for (let e = 0; e < def.events.length; e++) {
        const to = step(s, v, e);
        if (to >= 0 && parent[to] === -2) {
          parent[to] = s;
          parentLabel[to] = label(e, v);
          queue.push(to);
        }
      }
    }
  }
  const trace = (s: number): string[] => {
    const out: string[] = [];
    let c = s;
    while (c >= 0 && parent[c] !== -1) {
      out.push(parentLabel[c]);
      c = parent[c];
    }
    return out.reverse();
  };
  const reachable = S.map((_, i) => parent[i] !== -2);
  reachableCount = reachable.filter(Boolean).length;

  // P2 reachability
  S.forEach((s, i) => {
    if (!reachable[i]) violations.push({ property: 'P2_reachability', state: s.id, detail: 'unreachable from initial state', counterexample: [] });
  });

  // Reverse reachability to initial (P1b), guards free.
  const canReachInit = new Array<boolean>(S.length).fill(false);
  canReachInit[init] = true;
  for (let changed = true; changed; ) {
    changed = false;
    for (let s = 0; s < S.length; s++) {
      if (canReachInit[s]) continue;
      outer: for (let v = 0; v < nV; v++) {
        for (let e = 0; e < def.events.length; e++) {
          const to = step(s, v, e);
          if (to >= 0 && canReachInit[to]) {
            canReachInit[s] = true;
            changed = true;
            break outer;
          }
        }
      }
    }
  }

  S.forEach((st, s) => {
    if (!reachable[s]) return;
    const cx = trace(s);
    // P1: under every guard valuation at least one event is enabled; timed clips must be able to end.
    for (let v = 0; v < nV; v++) {
      let any = false;
      for (let e = 0; e < def.events.length && !any; e++) any = step(s, v, e) >= 0;
      if (!any) {
        const g = def.guards.filter((_, i) => (v >> i) & 1);
        violations.push({ property: 'P1_deadlock_free', state: st.id, detail: `no enabled transition under guards {${g.join(',') || '∅'}}`, counterexample: cx });
        break;
      }
    }
    if (timed(st) && (timeoutEv < 0 || table[s][timeoutEv].length === 0) && !st.terminal) {
      violations.push({ property: 'P1_deadlock_free', state: st.id, detail: `timed clip (${st.durationS}s) has no timeout exit: freezes on its last frame`, counterexample: cx });
    }
    if (!canReachInit[s]) {
      violations.push({ property: 'P1b_recovery_to_initial', state: st.id, detail: `no path back to ${def.initialState}`, counterexample: cx });
    }
    // P3 mutex
    for (const [a, b] of def.forbiddenFlagPairs) {
      if (st.flags[a] && st.flags[b]) {
        violations.push({ property: 'P3_mutex_invariant', state: st.id, detail: `flags ${a} ∧ ${b} both active`, counterexample: cx });
      }
    }
    // P3b grip while attacking/parrying
    for (const f of def.gripRequiredFlags) {
      if (st.flags[f] && st.gripMode === 'none') {
        violations.push({ property: 'P3b_grip_required', state: st.id, detail: `${f} with gripMode none`, counterexample: cx });
      }
    }
    // P7 Zeno: timed states need positive dwell
    if (timed(st) && !((st.durationS as number) > 0)) {
      violations.push({ property: 'P7_no_zeno_timers', state: st.id, detail: `non-positive duration ${st.durationS}`, counterexample: cx });
    }
  });

  // P4 interrupt lock release: every transition into an interrupt state lands in a state with no hitbox lock and a valid grip.
  for (const t of def.transitions) {
    const to = idx.get(t.to);
    const from = idx.get(t.from);
    if (to === undefined || from === undefined) continue;
    const ts = S[to];
    if (!ts.interruptKind || !INTERRUPT_KINDS.has(ts.interruptKind)) continue;
    const held = LOCK_FLAGS.filter((f) => ts.flags[f]);
    if (held.length > 0 || ts.gripMode === 'none') {
      violations.push({
        property: 'P4_interrupt_lock_release',
        state: ts.id,
        detail: `${t.from} -${t.event}-> ${t.to} (${ts.interruptKind}) keeps ${held.join(',') || 'no grip'}`,
        counterexample: reachable[from] ? [...trace(from), t.event] : [],
      });
    }
  }

  // P6 initial state holds no locks
  {
    const s0 = S[init];
    const held = LOCK_FLAGS.filter((f) => s0.flags[f]);
    if (held.length > 0 || s0.flags.hitstun || s0.flags.staggered) {
      violations.push({ property: 'P6_initial_holds_no_locks', state: s0.id, detail: `initial holds ${held.join(',')}`, counterexample: [] });
    }
  }

  // P8 deterministic priorities: no two transitions share (from, event, priority).
  {
    const seen = new Map<string, string>();
    for (const t of def.transitions) {
      const key = `${t.from}|${t.event}|${t.priority}`;
      const prev = seen.get(key);
      if (prev !== undefined && prev !== t.to) {
        violations.push({ property: 'P8_deterministic_priority', state: t.from, detail: `${t.event}@${t.priority} → {${prev}, ${t.to}}`, counterexample: [] });
      }
      seen.set(key, t.to);
    }
  }

  return finish();

  function finish(): FsmCheckResult {
    const ids: FsmPropertyId[] = [
      'schema',
      'P1_deadlock_free',
      'P1b_recovery_to_initial',
      'P2_reachability',
      'P3_mutex_invariant',
      'P3b_grip_required',
      'P4_interrupt_lock_release',
      'P6_initial_holds_no_locks',
      'P7_no_zeno_timers',
      'P8_deterministic_priority',
    ];
    const properties = Object.fromEntries(ids.map((id) => [id, !violations.some((v) => v.property === id)])) as Record<FsmPropertyId, boolean>;
    return {
      fsmId: def.id,
      states: S.length,
      reachableStates: reachableCount,
      transitions: def.transitions.length,
      events: def.events.length,
      guardValuations: nV,
      productStatesExplored: explored,
      properties,
      violations,
      pass: violations.length === 0,
      ms: Number((performance.now() - t0).toFixed(3)),
    };
  }
}

/**
 * Negative self-test: inject a reachable dead-end state that also breaks a mutex, and require the checker to
 * report BOTH with a shortest counterexample. Returns a description of what was caught.
 */
export function fsmNegativeSelfTest(base: FsmDefinition): { pass: boolean; caught: FsmViolation[]; detail: string } {
  const broken: FsmDefinition = {
    ...base,
    id: `${base.id}+INJECTED`,
    states: [
      ...base.states,
      {
        id: 'BROKEN_LOCK',
        clipId: base.states[0].clipId,
        gripMode: 'oneHand',
        durationS: 0.3,
        flags: {
          locksHitbox: true,
          invulnerable: false,
          interruptible: false,
          canMove: false,
          attacking: true,
          hitstun: true,
          staggered: false,
          parrying: false,
        },
      },
    ],
    transitions: [...base.transitions, { from: base.initialState, to: 'BROKEN_LOCK', event: base.events[0], priority: 99 }],
  };
  const r = checkFsm(broken);
  const dead = r.violations.filter((v) => v.state === 'BROKEN_LOCK' && v.property === 'P1_deadlock_free');
  const mutex = r.violations.filter((v) => v.state === 'BROKEN_LOCK' && v.property === 'P3_mutex_invariant');
  const recovery = r.violations.filter((v) => v.state === 'BROKEN_LOCK' && v.property === 'P1b_recovery_to_initial');
  const shortest = dead.length > 0 && dead[0].counterexample.length === 1 && dead[0].counterexample[0] === base.events[0];
  const pass = dead.length > 0 && mutex.length > 0 && recovery.length > 0 && shortest && !r.pass;
  return {
    pass,
    caught: [...dead, ...mutex, ...recovery],
    detail: `deadlock=${dead.length} mutex=${mutex.length} recovery=${recovery.length} shortestTrace=[${dead[0]?.counterexample.join(' → ') ?? ''}]`,
  };
}
