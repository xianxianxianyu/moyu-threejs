/**
 * Axis 3 · Signal Temporal Logic quantitative robustness monitor (eval §B.3, Donzé–Maler space robustness).
 *
 * Offline evaluation over a fixed-dt trace: robustness ρ(φ, x, i) is computed bottom-up for every sample i, so
 * bounded temporal operators are exact window min/max over the sampled grid (windows truncate at the trace end).
 * The report gives ρ at t = 0, the critical timestamp t* and the offending atomic signal value (witness descent).
 */
import type { StlFormulaSpec } from '../../src/assets/dynamic/dynamicContract';

export interface StlTrace {
  readonly dt: number;
  readonly length: number;
  readonly signals: ReadonlyMap<string, Float64Array>;
}

export interface StlWitness {
  readonly index: number;
  readonly t: number;
  readonly signal: string;
  readonly value: number;
  readonly cmp: string;
  readonly bound: number;
}

export interface StlResult {
  readonly rho: number;
  readonly pass: boolean;
  readonly witness: StlWitness;
}

interface Node {
  readonly spec: StlFormulaSpec;
  readonly rho: Float64Array;
  readonly kids: readonly Node[];
}

function getSignal(trace: StlTrace, name: string): Float64Array {
  const s = trace.signals.get(name);
  if (!s) throw new Error(`STL: signal "${name}" missing from trace`);
  if (s.length !== trace.length) throw new Error(`STL: signal "${name}" length ${s.length} != ${trace.length}`);
  return s;
}

function windowOp(src: Float64Array, a: number, b: number, dt: number, isMin: boolean): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  const ia = Math.round(a / dt);
  const ib = Math.round(b / dt);
  for (let i = 0; i < n; i++) {
    const lo = i + ia;
    const hi = Math.min(n - 1, i + ib);
    let v = isMin ? Infinity : -Infinity;
    if (lo > n - 1) {
      // Empty window at the trace end: G is vacuously true (+∞), F vacuously false (−∞). Clamp to the last sample.
      out[i] = src[n - 1];
      continue;
    }
    for (let j = lo; j <= hi; j++) {
      const x = src[j];
      if (isMin ? x < v : x > v) v = x;
    }
    out[i] = v;
  }
  return out;
}

function build(spec: StlFormulaSpec, trace: StlTrace): Node {
  const n = trace.length;
  switch (spec.op) {
    case 'atom': {
      const x = getSignal(trace, spec.signal);
      const r = new Float64Array(n);
      for (let i = 0; i < n; i++) r[i] = spec.cmp === '<=' ? spec.bound - x[i] : x[i] - spec.bound;
      return { spec, rho: r, kids: [] };
    }
    case 'not': {
      const k = build(spec.arg, trace);
      return { spec, rho: k.rho.map((v) => -v), kids: [k] };
    }
    case 'and':
    case 'or': {
      const kids = spec.args.map((a) => build(a, trace));
      const r = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let v = spec.op === 'and' ? Infinity : -Infinity;
        for (const k of kids) v = spec.op === 'and' ? Math.min(v, k.rho[i]) : Math.max(v, k.rho[i]);
        r[i] = v;
      }
      return { spec, rho: r, kids };
    }
    case 'implies': {
      const l = build(spec.lhs, trace);
      const rr = build(spec.rhs, trace);
      const r = new Float64Array(n);
      for (let i = 0; i < n; i++) r[i] = Math.max(-l.rho[i], rr.rho[i]);
      return { spec, rho: r, kids: [l, rr] };
    }
    case 'always':
    case 'eventually': {
      const k = build(spec.arg, trace);
      return { spec, rho: windowOp(k.rho, spec.a, spec.b, trace.dt, spec.op === 'always'), kids: [k] };
    }
  }
}

function witness(node: Node, i: number, trace: StlTrace): StlWitness {
  const s = node.spec;
  switch (s.op) {
    case 'atom': {
      const x = getSignal(trace, s.signal);
      return { index: i, t: i * trace.dt, signal: s.signal, value: x[i], cmp: s.cmp, bound: s.bound };
    }
    case 'not':
      return witness(node.kids[0], i, trace);
    case 'and':
    case 'or': {
      let best = 0;
      for (let k = 1; k < node.kids.length; k++) {
        const better = s.op === 'and' ? node.kids[k].rho[i] < node.kids[best].rho[i] : node.kids[k].rho[i] > node.kids[best].rho[i];
        if (better) best = k;
      }
      return witness(node.kids[best], i, trace);
    }
    case 'implies': {
      // On a violation the antecedent holds and the consequent is the bound actually broken: report the consequent.
      if (node.rho[i] < 0) return witness(node.kids[1], i, trace);
      const negL = -node.kids[0].rho[i];
      return negL >= node.kids[1].rho[i] ? witness(node.kids[0], i, trace) : witness(node.kids[1], i, trace);
    }
    case 'always':
    case 'eventually': {
      const n = trace.length;
      const lo = Math.min(n - 1, i + Math.round(s.a / trace.dt));
      const hi = Math.min(n - 1, i + Math.round(s.b / trace.dt));
      const r = node.kids[0].rho;
      let j = lo;
      for (let q = lo; q <= hi; q++) if (s.op === 'always' ? r[q] < r[j] : r[q] > r[j]) j = q;
      return witness(node.kids[0], j, trace);
    }
  }
}

export function evaluateStl(spec: StlFormulaSpec, trace: StlTrace): StlResult {
  const root = build(spec, trace);
  const rho = root.rho[0];
  return { rho, pass: rho > 0, witness: witness(root, 0, trace) };
}

/** Per-sample robustness series (for plotting / HUD parity checks). */
export function robustnessSeries(spec: StlFormulaSpec, trace: StlTrace): Float64Array {
  return build(spec, trace).rho;
}

/**
 * Negative self-test: a clean synthetic 10 s / 120 Hz trace with a 15 mm penetration spike at t = 4.000 s and a
 * 0.5 m/s grounded foot-skate glitch at t = 6.500 s. Both rules must report ρ < 0 with t* at the injected tick.
 */
export function stlNegativeSelfTest(
  penetrationRule: StlFormulaSpec,
  footSkateRule: StlFormulaSpec,
  footSignalPrefixes: readonly string[],
): { pass: boolean; penetration: StlResult; footSkate: StlResult; detail: string } {
  const dt = 1 / 120;
  const n = 1201;
  const sig = new Map<string, Float64Array>();
  const pen = new Float64Array(n);
  const iPen = Math.round(4.0 / dt);
  pen[iPen] = 0.015;
  sig.set('maxPenetrationM', pen);
  const iSkate = Math.round(6.5 / dt);
  for (const p of footSignalPrefixes) {
    const h = new Float64Array(n);
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      // Alternating gait: grounded and still half of the time, airborne and fast the other half.
      const swing = Math.floor(i / 30) % 2 === 1;
      h[i] = swing ? 0.08 : 0;
      v[i] = swing ? 3.0 : 0;
    }
    sig.set(`${p}.h`, h);
    sig.set(`${p}.v`, v);
  }
  // Inject the glitch on the first foot only, during a grounded phase.
  const p0 = footSignalPrefixes[0];
  (sig.get(`${p0}.h`) as Float64Array)[iSkate] = 0.0;
  (sig.get(`${p0}.v`) as Float64Array)[iSkate] = 0.5;
  const trace: StlTrace = { dt, length: n, signals: sig };
  const a = evaluateStl(penetrationRule, trace);
  const b = evaluateStl(footSkateRule, trace);
  const penOk = a.rho < 0 && a.witness.index === iPen && Math.abs(a.rho - (0.002 - 0.015)) < 1e-12;
  const skateOk = b.rho < 0 && b.witness.index === iSkate && b.witness.signal === `${p0}.v` && b.witness.value === 0.5;
  return {
    pass: penOk && skateOk,
    penetration: a,
    footSkate: b,
    detail: `penetration ρ=${a.rho.toFixed(4)} m @ t*=${a.witness.t.toFixed(3)}s (${a.witness.signal}=${a.witness.value}); foot-skate ρ=${b.rho.toFixed(4)} m/s @ t*=${b.witness.t.toFixed(3)}s (${b.witness.signal}=${b.witness.value})`,
  };
}
