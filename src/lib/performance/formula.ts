// A tiny, safe arithmetic evaluator for custom calculated metrics.
// Supports numbers, platform metric names, + - * /, parentheses and min/max/avg/abs/round.
// No property access, no function calls other than the whitelist, nothing is ever eval'd.

const FUNCS: Record<string, (args: number[]) => number> = {
  min: (a) => Math.min(...a),
  max: (a) => Math.max(...a),
  avg: (a) => a.reduce((s, x) => s + x, 0) / a.length,
  abs: (a) => Math.abs(a[0]),
  round: (a) => Math.round(a[0] * 10 ** (a[1] ?? 0)) / 10 ** (a[1] ?? 0),
};

type Token = { t: "num"; v: number } | { t: "id"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const v = Number(src.slice(i, j));
      if (!isFinite(v)) throw new Error(`Invalid number "${src.slice(i, j)}"`);
      out.push({ t: "num", v });
      i = j;
      continue;
    }
    if (/[a-z_]/i.test(c)) {
      let j = i;
      while (j < src.length && /[a-z0-9_]/i.test(src[j])) j++;
      out.push({ t: "id", v: src.slice(i, j) });
      i = j;
      continue;
    }
    if ("+-*/(),".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    throw new Error(`Unexpected character "${c}"`);
  }
  return out;
}

export interface FormulaResult {
  value: number | null;
  refs: string[];
}

/**
 * Checks a formula and lists the names it uses. Throws a readable error when it is invalid
 * or refers to a name that isn't in `allowed`.
 */
export function parseFormula(src: string, allowed: string[]): string[] {
  const refs = new Set<string>();
  evaluate(src, Object.fromEntries(allowed.map((k) => [k, 1])), refs, true);
  return [...refs];
}

/** Evaluates a formula. Returns null when a referenced value is missing or the result isn't finite. */
export function evaluateFormula(src: string, values: Record<string, number | null | undefined>): FormulaResult {
  const refs = new Set<string>();
  const value = evaluate(src, values, refs, false);
  return { value: value === null || !isFinite(value) ? null : value, refs: [...refs] };
}

function evaluate(
  src: string,
  values: Record<string, number | null | undefined>,
  refs: Set<string>,
  strictNames: boolean,
): number | null {
  if (!src || !src.trim()) throw new Error("Formula is empty");
  if (src.length > 500) throw new Error("Formula is too long");
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`Expected "${v}"`);
    pos++;
  };

  // null propagates: any missing input makes the whole result missing.
  const bin = (a: number | null, b: number | null, f: (x: number, y: number) => number) =>
    a === null || b === null ? null : f(a, b);

  function expr(): number | null {
    let v = term();
    while (isOp("+") || isOp("-")) {
      const op = tokens[pos++].v;
      const r = term();
      v = bin(v, r, op === "+" ? (x, y) => x + y : (x, y) => x - y);
    }
    return v;
  }
  function term(): number | null {
    let v = factor();
    while (isOp("*") || isOp("/")) {
      const op = tokens[pos++].v;
      const r = factor();
      v = bin(v, r, op === "*" ? (x, y) => x * y : (x, y) => (y === 0 ? NaN : x / y));
    }
    return v;
  }
  function factor(): number | null {
    const tok = peek();
    if (!tok) throw new Error("Formula ends unexpectedly");
    if (tok.t === "num") { pos++; return tok.v; }
    if (tok.t === "op" && tok.v === "-") { pos++; const v = factor(); return v === null ? null : -v; }
    if (tok.t === "op" && tok.v === "(") { pos++; const v = expr(); expect(")"); return v; }
    if (tok.t === "id") {
      pos++;
      const name = tok.v.toLowerCase();
      if (isOp("(")) {
        const fn = FUNCS[name];
        if (!fn) throw new Error(`Unknown function "${tok.v}"`);
        pos++;
        const args: (number | null)[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (isOp(",")) { pos++; args.push(expr()); }
        }
        expect(")");
        if (!args.length) throw new Error(`${name}() needs at least one value`);
        return args.some((a) => a === null) ? null : fn(args as number[]);
      }
      if (strictNames && !(tok.v in values)) throw new Error(`Unknown metric "${tok.v}"`);
      refs.add(tok.v);
      const v = values[tok.v];
      return v === undefined || v === null ? null : v;
    }
    throw new Error(`Unexpected "${tok.v}"`);
  }

  const result = expr();
  if (pos < tokens.length) throw new Error(`Unexpected "${tokens[pos].v}"`);
  return result;
}
