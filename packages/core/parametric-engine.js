// EduShield v7.2 — Safe Parametric Question Template Engine (0 eval, 0 external deps)
// Ho tro sinh hang chuc bien the doi so chinh xac 100% cho Toan / KHTN / Tin

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) { const t = y; y = x % y; x = t; }
  return x || 1;
}

const SAFE_FUNCS = {
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  round: (x, d = 0) => { const p = 10 ** Math.round(d); return Math.round(x * p) / p; },
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  pow: (a, b) => a ** b,
  gcd: (a, b) => gcd(a, b),
  lcm: (a, b) => Math.abs(Math.round(a * b)) / gcd(a, b)
};

function tokenizeExpr(expr) {
  const s = String(expr || "");
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const num = Number(s.slice(i, j));
      if (!Number.isFinite(num)) throw new Error("Invalid number: " + s.slice(i, j));
      out.push({ t: "num", v: num });
      i = j; continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-zA-Z0-9_]/.test(s[j])) j++;
      out.push({ t: "id", v: s.slice(i, j) });
      i = j; continue;
    }
    if ("+-*/^(),".includes(ch)) {
      out.push({ t: "op", v: ch });
      i++; continue;
    }
    throw new Error("Unsupported token in parametric expr: " + ch);
  }
  return out;
}

export function evalSafeFormula(expr, vars = {}) {
  const tokens = tokenizeExpr(expr);
  let pos = 0;
  const peek = () => tokens[pos] || null;
  const eat = () => tokens[pos++];

  function parseExpr() {
    let left = parseTerm();
    while (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
      const op = eat().v;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }
  function parseTerm() {
    let left = parsePower();
    while (peek() && peek().t === "op" && (peek().v === "*" || peek().v === "/")) {
      const op = eat().v;
      const right = parsePower();
      if (op === "/" && right === 0) throw new Error("Division by zero");
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }
  function parsePower() {
    let base = parseUnary();
    if (peek() && peek().t === "op" && peek().v === "^") {
      eat();
      const exp = parsePower();
      return base ** exp;
    }
    return base;
  }
  function parseUnary() {
    if (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
      const op = eat().v;
      const val = parseUnary();
      return op === "-" ? -val : val;
    }
    return parsePrimary();
  }
  function parsePrimary() {
    const tk = peek();
    if (!tk) throw new Error("Unexpected end of expression");
    if (tk.t === "num") { eat(); return tk.v; }
    if (tk.t === "op" && tk.v === "(") {
      eat();
      const val = parseExpr();
      if (!peek() || peek().v !== ")") throw new Error("Missing closing ')'");
      eat();
      return val;
    }
    if (tk.t === "id") {
      eat();
      if (peek() && peek().t === "op" && peek().v === "(") {
        eat();
        const args = [];
        if (peek() && peek().v !== ")") {
          args.push(parseExpr());
          while (peek() && peek().v === ",") { eat(); args.push(parseExpr()); }
        }
        if (!peek() || peek().v !== ")") throw new Error("Missing ')' after function call");
        eat();
        const fn = SAFE_FUNCS[tk.v];
        if (!fn) throw new Error("Forbidden function: " + tk.v);
        return fn(...args);
      }
      if (Object.prototype.hasOwnProperty.call(vars, tk.v)) return Number(vars[tk.v]);
      throw new Error("Unknown variable: " + tk.v);
    }
    throw new Error("Unexpected token: " + tk.v);
  }

  const result = parseExpr();
  if (pos < tokens.length) throw new Error("Trailing tokens in expression");
  return Number(Number(result).toFixed(6));
}

function checkConstraint(condStr, vars) {
  const m = String(condStr || "").match(/^(.+?)(==|!=|>=|<=|>|<)(.+)$/);
  if (!m) return true;
  const lhs = evalSafeFormula(m[1], vars);
  const rhs = evalSafeFormula(m[3], vars);
  switch (m[2]) {
    case "==": return Math.abs(lhs - rhs) < 1e-6;
    case "!=": return Math.abs(lhs - rhs) >= 1e-6;
    case ">=": return lhs >= rhs - 1e-6;
    case "<=": return lhs <= rhs + 1e-6;
    case ">":  return lhs > rhs + 1e-6;
    case "<":  return lhs < rhs - 1e-6;
    default:   return true;
  }
}

function interpolateTpl(tplStr, vars) {
  return String(tplStr || "").replace(/\{\{([^}]+)\}\}/g, (_, expr) => {
    const v = evalSafeFormula(expr, vars);
    return Number.isInteger(v) ? String(v) : String(v);
  });
}

function expandDomain(spec) {
  if (Array.isArray(spec)) return spec.slice();
  const min = Number(spec.min ?? 1);
  const max = Number(spec.max ?? 10);
  const step = Math.max(0.0001, Number(spec.step ?? 1));
  const vals = [];
  for (let x = min; x <= max + 1e-9; x += step) {
    vals.push(Number(x.toFixed(6)));
  }
  return vals;
}

export function generateParametricVariants(template, count = 10, seed = 2026) {
  if (!template || !template.template_id || !template.variables) {
    throw new Error("Invalid parametric template");
  }
  const rng = mulberry32(Number(seed) >>> 0);
  const varNames = Object.keys(template.variables);
  const domains = Object.fromEntries(varNames.map(k => [k, expandDomain(template.variables[k])]));
  const constraints = Array.isArray(template.constraints) ? template.constraints : [];

  const seenKeys = new Set();
  const variants = [];
  const maxAttempts = Math.max(200, count * 60);

  for (let attempt = 0; attempt < maxAttempts && variants.length < count; attempt++) {
    const vars = {};
    for (const k of varNames) {
      const dom = domains[k];
      vars[k] = dom[Math.floor(rng() * dom.length)];
    }
    const tupleKey = varNames.map(k => `${k}=${vars[k]}`).join("|");
    if (seenKeys.has(tupleKey)) continue;

    let ok = true;
    try {
      for (const c of constraints) {
        if (!checkConstraint(c, vars)) { ok = false; break; }
      }
      if (!ok) continue;

      const stem_html = interpolateTpl(template.stem_tpl, vars);
      const hdg = interpolateTpl(template.hdg_tpl || "", vars);
      const item = {
        type: template.q_type || "mc",
        level: template.level || "TH",
        folder_path: template.folder_path || ["Chung"],
        parametric_tpl_id: template.template_id,
        variant_group_id: `PARAM_${template.template_id}`,
        params_used: vars,
        stem_html,
        hdg
      };

      if (item.type === "mc") {
        const opts = (template.options_tpl || []).map(o => interpolateTpl(o, vars));
        // Dam bao 4 phuong an khong bi trung gia tri sau khi thay so
        if (new Set(opts).size !== opts.length) continue;
        item.options = opts;
        item.correct_index = Number(template.correct_index ?? 0);
      } else if (item.type === "short") {
        item.short_answer = interpolateTpl(template.short_answer_tpl, vars);
      }

      seenKeys.add(tupleKey);
      variants.push(item);
    } catch {
      continue;
    }
  }
  return variants;
}