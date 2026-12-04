import vm from 'node:vm';
import { parse } from '@babel/parser';
import traverseModule from '@babel/traverse';
import * as t from '@babel/types';
import type { AttackMetrics, AuditFinding, AuditOptions, FileAuditReport } from '../types.js';
import { scanForLeaks } from '../detectors/secretScanner.js';
import { scanCryptoAndClientTrust } from '../detectors/aiAndCryptoScanner.js';
import { scoreFileReport } from '../scoring.js';

const traverse = ((traverseModule as unknown as { default?: typeof traverseModule }).default || traverseModule) as any;

const PARSER_PLUGINS: any[] = [
  'typescript',
  'jsx',
  'decorators-legacy',
  'classProperties',
  'dynamicImport',
  'optionalChaining',
  'nullishCoalescingOperator',
  'bigInt',
  'topLevelAwait'
];

const FORBIDDEN_SANDBOX_IDENTIFIERS = new Set([
  'require',
  'process',
  'fs',
  'child_process',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'window',
  'document',
  'global',
  'globalThis',
  'eval',
  'Function',
  'import',
  'Deno',
  'Bun',
  'module',
  'exports',
  '__dirname',
  '__filename',
  'Reflect',
  'Proxy',
  'Worker',
  'SharedArrayBuffer'
]);

const SAFE_SANDBOX_BUILTINS = new Set([
  'Math',
  'String',
  'Array',
  'Number',
  'Boolean',
  'Object',
  'Uint8Array',
  'Int32Array',
  'Uint32Array',
  'Float64Array',
  'parseInt',
  'parseFloat',
  'isNaN',
  'isFinite',
  'decodeURIComponent',
  'encodeURIComponent',
  'escape',
  'unescape',
  'atob',
  'btoa',
  'performance',
  'Date',
  'Error',
  'RegExp',
  'undefined',
  'NaN',
  'Infinity'
]);

const TEST_VECTORS: ReadonlyArray<[number, number]> = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
  [-1, 1],
  [0x12345678 | 0, 0x9abcdef0 | 0],
  [0x7fffffff, 0x80000000 | 0],
  [0xaaaaaaaa | 0, 0x55555555],
  [42, 1337],
  [-99999, 77777],
  [0xdeadbeef | 0, 0xcafebabe | 0],
  [255, 256],
  [65535, 65537],
  [-2, -3],
  [3, 19],
  [0x0f0f0f0f, 0xf0f0f0f0 | 0]
];

function countAstNodes(ast: t.File): number {
  let count = 0;
  traverse(ast, {
    enter() {
      count++;
    }
  });
  return count;
}

function sliceNode(code: string, node: t.Node | null | undefined): string | null {
  if (!node || typeof node.start !== 'number' || typeof node.end !== 'number') return null;
  if (node.start < 0 || node.end > code.length || node.end < node.start) return null;
  return code.slice(node.start, node.end);
}

function containsThrowStatement(node: t.Node | null | undefined): boolean {
  if (!node || typeof node !== 'object') return false;
  let found = false;
  function visit(n: any) {
    if (found || !n || typeof n !== 'object') return;
    if (n.type === 'ThrowStatement') {
      found = true;
      return;
    }
    if (Array.isArray(n)) {
      for (const item of n) visit(item);
      return;
    }
    for (const key of Object.keys(n)) {
      if (key === 'loc' || key === 'extra' || key === 'start' || key === 'end') continue;
      visit(n[key]);
    }
  }
  visit(node);
  return found;
}

function isPrimitiveValue(val: unknown): val is number | string | boolean | null {
  return (
    (typeof val === 'number' && Number.isFinite(val)) ||
    typeof val === 'string' ||
    typeof val === 'boolean' ||
    val === null
  );
}

function literalNodeToValue(node: t.Node): { ok: true; value: unknown } | { ok: false } {
  if (t.isNumericLiteral(node)) return { ok: true, value: node.value };
  if (t.isStringLiteral(node)) return { ok: true, value: node.value };
  if (t.isBooleanLiteral(node)) return { ok: true, value: node.value };
  if (t.isNullLiteral(node)) return { ok: true, value: null };
  if (t.isIdentifier(node, { name: 'undefined' })) return { ok: true, value: undefined };
  if (t.isUnaryExpression(node) && (node.operator === '-' || node.operator === '+' || node.operator === '~' || node.operator === '!')) {
    const inner = literalNodeToValue(node.argument);
    if (!inner.ok) return { ok: false };
    const v = inner.value as any;
    if (node.operator === '-') return { ok: true, value: -v };
    if (node.operator === '+') return { ok: true, value: +v };
    if (node.operator === '~') return { ok: true, value: ~v };
    if (node.operator === '!') return { ok: true, value: !v };
  }
  if (t.isArrayExpression(node)) {
    const out: unknown[] = [];
    for (const el of node.elements) {
      if (!el || t.isSpreadElement(el)) return { ok: false };
      const parsed = literalNodeToValue(el);
      if (!parsed.ok) return { ok: false };
      out.push(parsed.value);
    }
    return { ok: true, value: out };
  }
  return { ok: false };
}

function evalBinaryOp(op: string, l: any, r: any): { ok: true; value: unknown } | { ok: false } {
  switch (op) {
    case '+': return { ok: true, value: l + r };
    case '-': return { ok: true, value: l - r };
    case '*': return { ok: true, value: l * r };
    case '/': return r === 0 ? { ok: false } : { ok: true, value: l / r };
    case '%': return r === 0 ? { ok: false } : { ok: true, value: l % r };
    case '**': return { ok: true, value: l ** r };
    case '&': return { ok: true, value: l & r };
    case '|': return { ok: true, value: l | r };
    case '^': return { ok: true, value: l ^ r };
    case '<<': return { ok: true, value: l << r };
    case '>>': return { ok: true, value: l >> r };
    case '>>>': return { ok: true, value: l >>> r };
    case '==': return { ok: true, value: l == r };
    case '!=': return { ok: true, value: l != r };
    case '===': return { ok: true, value: l === r };
    case '!==': return { ok: true, value: l !== r };
    case '<': return { ok: true, value: l < r };
    case '<=': return { ok: true, value: l <= r };
    case '>': return { ok: true, value: l > r };
    case '>=': return { ok: true, value: l >= r };
    default: return { ok: false };
  }
}

function isPureSandboxNode(node: t.Node, _allowedOuterIds: Set<string>): boolean {
  function visit(cur: t.Node, parent: t.Node | null): boolean {
    switch (cur.type) {
      case 'ThisExpression':
      case 'WithStatement':
      case 'DebuggerStatement':
      case 'AwaitExpression':
      case 'YieldExpression':
      case 'Import':
        return false;
      case 'Identifier': {
        if (FORBIDDEN_SANDBOX_IDENTIFIERS.has(cur.name)) {
          if (parent && t.isMemberExpression(parent) && parent.property === cur && !parent.computed) {
            return true;
          }
          if (parent && t.isOptionalMemberExpression(parent) && parent.property === cur && !parent.computed) {
            return true;
          }
          if (parent && t.isObjectProperty(parent) && parent.key === cur && !parent.computed) {
            return true;
          }
          return false;
        }
        return true;
      }
      case 'AssignmentExpression': {
        if (t.isIdentifier(cur.left) && FORBIDDEN_SANDBOX_IDENTIFIERS.has(cur.left.name)) {
          return false;
        }
        break;
      }
    }

    const keys = (t.VISITOR_KEYS as Record<string, string[] | undefined>)[cur.type];
    if (!keys) return true;
    const rec = cur as unknown as Record<string, unknown>;
    for (const key of keys) {
      const child = rec[key];
      if (!child) continue;
      if (Array.isArray(child)) {
        for (let j = 0; j < child.length; j++) {
          const item = child[j];
          if (item && typeof item === 'object' && !visit(item as t.Node, cur)) {
            return false;
          }
        }
      } else if (typeof child === 'object' && !visit(child as t.Node, cur)) {
        return false;
      }
    }
    return true;
  }

  return visit(node, null);
}

function collectPatternNames(pattern: t.Node | null | undefined, out: Set<string>): void {
  if (!pattern) return;
  if (t.isIdentifier(pattern)) {
    out.add(pattern.name);
  } else if (t.isAssignmentPattern(pattern)) {
    collectPatternNames(pattern.left, out);
  } else if (t.isRestElement(pattern)) {
    collectPatternNames(pattern.argument, out);
  } else if (t.isArrayPattern(pattern)) {
    for (const el of pattern.elements) {
      collectPatternNames(el, out);
    }
  } else if (t.isObjectPattern(pattern)) {
    for (const prop of pattern.properties) {
      if (t.isRestElement(prop)) {
        collectPatternNames(prop.argument, out);
      } else if (t.isObjectProperty(prop)) {
        collectPatternNames(prop.value, out);
      }
    }
  }
}

function collectLocalDeclsInScope(node: t.Node, out: Set<string>): void {
  const keys = (t.VISITOR_KEYS as Record<string, string[] | undefined>)[node.type];
  if (!keys) return;
  const rec = node as unknown as Record<string, unknown>;
  for (const key of keys) {
    const child = rec[key];
    if (!child) continue;
    const items = Array.isArray(child) ? child : [child];
    for (let j = 0; j < items.length; j++) {
      const item = items[j] as t.Node | null | undefined;
      if (!item || typeof item !== 'object') continue;
      if (t.isFunctionDeclaration(item)) {
        if (item.id) out.add(item.id.name);
        continue;
      }
      if (t.isFunctionExpression(item) || t.isArrowFunctionExpression(item) || t.isObjectMethod(item) || t.isClassMethod(item)) {
        continue;
      }
      if (t.isVariableDeclarator(item)) {
        collectPatternNames(item.id, out);
      }
      collectLocalDeclsInScope(item, out);
    }
  }
}

function hasUnknownIdentifier(expr: t.Node, knownNames: Set<string>): boolean {
  function isSkippedKeyOrLabel(cur: t.Identifier, parent: t.Node | null): boolean {
    if (!parent) return false;
    if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === cur && !parent.computed) {
      return true;
    }
    if ((t.isObjectProperty(parent) || t.isObjectMethod(parent) || t.isClassMethod(parent) || t.isClassProperty(parent)) && parent.key === cur && !parent.computed) {
      return true;
    }
    if ((t.isLabeledStatement(parent) || t.isBreakStatement(parent) || t.isContinueStatement(parent)) && parent.label === cur) {
      return true;
    }
    return false;
  }

  function visit(cur: t.Node, parent: t.Node | null, locals: Set<string>): boolean {
    if (t.isIdentifier(cur)) {
      if (isSkippedKeyOrLabel(cur, parent)) return false;
      const nm = cur.name;
      if (SAFE_SANDBOX_BUILTINS.has(nm) || knownNames.has(nm) || locals.has(nm)) {
        return false;
      }
      return true;
    }

    let nextLocals = locals;
    if (
      t.isFunctionDeclaration(cur) ||
      t.isFunctionExpression(cur) ||
      t.isArrowFunctionExpression(cur) ||
      t.isObjectMethod(cur) ||
      t.isClassMethod(cur)
    ) {
      nextLocals = new Set(locals);
      if ((t.isFunctionDeclaration(cur) || t.isFunctionExpression(cur)) && cur.id) {
        nextLocals.add(cur.id.name);
      }
      for (const param of cur.params) {
        collectPatternNames(param, nextLocals);
      }
      collectLocalDeclsInScope(cur.body, nextLocals);
    } else if (t.isCatchClause(cur)) {
      nextLocals = new Set(locals);
      collectPatternNames(cur.param, nextLocals);
      collectLocalDeclsInScope(cur.body, nextLocals);
    }

    const keys = (t.VISITOR_KEYS as Record<string, string[] | undefined>)[cur.type];
    if (!keys) return false;
    const rec = cur as unknown as Record<string, unknown>;
    for (const key of keys) {
      const child = rec[key];
      if (!child) continue;
      if (Array.isArray(child)) {
        for (let j = 0; j < child.length; j++) {
          const item = child[j];
          if (item && typeof item === 'object' && visit(item as t.Node, cur, nextLocals)) {
            return true;
          }
        }
      } else if (typeof child === 'object' && visit(child as t.Node, cur, nextLocals)) {
        return true;
      }
    }
    return false;
  }

  const rootLocals = new Set<string>();
  collectLocalDeclsInScope(expr, rootLocals);
  return visit(expr, null, rootLocals);
}

function neutralizeSelfDefendingTraps(snippet: string): string {
  // Defang catastrophic ReDoS / .toString().search('(((.+)+)+)+$') traps inside sandbox execution
  return snippet
    .replace(/\(\(\(\.\+\)\+\)\+\)\+\$/g, '^$')
    .replace(/\.toString\(\)\s*\.search\([^)]*\)/g, '.toString().search("")');
}

function createIsolatedSandbox(): vm.Context {
  const sandboxGlobals = {
    Math,
    String,
    Array,
    Number,
    Boolean,
    Object,
    Symbol,
    RegExp,
    Uint8Array,
    Int32Array,
    Uint32Array,
    Float64Array,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    decodeURIComponent,
    encodeURIComponent,
    escape,
    unescape,
    atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
    btoa: (bin: string) => Buffer.from(bin, 'binary').toString('base64'),
    performance: { now: () => 0 },
    Date: { now: () => 0 }
  };
  return vm.createContext(sandboxGlobals, {
    codeGeneration: { strings: false, wasm: false }
  });
}

function getInvariantKey(node: t.Node, scope?: any): string | null {
  if (t.isIdentifier(node)) {
    const b = scope?.getBinding?.(node.name);
    const scopeId = b?.scope?.uid ?? 'global';
    return `id:${scopeId}:${node.name}`;
  }
  if (t.isBinaryExpression(node) && t.isNumericLiteral(node.right)) {
    const leftKey = getInvariantKey(node.left, scope);
    if (!leftKey) return null;
    if (node.operator === '&' || node.operator === '>>>' || node.operator === '>>') {
      return `(${leftKey}${node.operator}${node.right.value})`;
    }
  }
  return null;
}

function harvestGuardInvariants(ast: t.File, invariants: Map<string, number>): void {
  traverse(ast, {
    IfStatement(path: any) {
      const test = path.node.test;
      if (!t.isBinaryExpression(test) || (test.operator !== '!==' && test.operator !== '!=')) return;
      if (!containsThrowStatement(path.node.consequent)) return;

      const tryPair = (expr: t.Node, numNode: t.Node) => {
        const parsedNum = literalNodeToValue(numNode);
        if (!parsedNum.ok || typeof parsedNum.value !== 'number') return;
        const key = getInvariantKey(expr, path.scope);
        if (key) {
          invariants.set(key, parsedNum.value);
        }
      };

      tryPair(test.left, test.right);
      tryPair(test.right, test.left);
    }
  });
}

function matchBitVectorExpr(
  node: t.Node,
  maxVars: number
): { vars: string[]; evalAt: (a: number, b: number) => number | null } | null {
  let nodeCount = 0;
  let valid = true;
  const vars: string[] = [];

  function checkAndCompile(n: t.Node): ((a: number, b: number) => number | null) | null {
    nodeCount++;
    if (nodeCount > 45) {
      valid = false;
      return null;
    }
    if (t.isNumericLiteral(n)) {
      const val = n.value | 0;
      return () => val;
    }
    if (t.isIdentifier(n)) {
      let idx = vars.indexOf(n.name);
      if (idx === -1) {
        if (vars.length >= maxVars) {
          valid = false;
          return null;
        }
        idx = vars.length;
        vars.push(n.name);
      }
      const capturedIdx = idx;
      return (a, b) => (capturedIdx === 0 ? a : b);
    }
    if (t.isUnaryExpression(n)) {
      const inner = checkAndCompile(n.argument);
      if (!inner || !valid) return null;
      if (n.operator === '~') return (a, b) => { const v = inner(a, b); return v === null ? null : ~v; };
      if (n.operator === '-') return (a, b) => { const v = inner(a, b); return v === null ? null : (-v) | 0; };
      if (n.operator === '+') return inner;
      if (n.operator === '!') return (a, b) => { const v = inner(a, b); return v === null ? null : v === 0 ? 1 : 0; };
      return null;
    }
    if (t.isBinaryExpression(n)) {
      const l = checkAndCompile(n.left);
      const r = checkAndCompile(n.right);
      if (!l || !r || !valid) return null;
      const op = n.operator;
      return (a, b) => {
        const lv = l(a, b);
        const rv = r(a, b);
        if (lv === null || rv === null) return null;
        switch (op) {
          case '+': return (lv + rv) | 0;
          case '-': return (lv - rv) | 0;
          case '*': return Math.imul(lv, rv);
          case '**': {
            if (rv < 0 || rv > 16) return null;
            return ((lv ** rv) | 0);
          }
          case '&': return lv & rv;
          case '|': return lv | rv;
          case '^': return lv ^ rv;
          case '<<': return lv << (rv & 31);
          case '>>': return lv >> (rv & 31);
          case '>>>': return (lv >>> (rv & 31)) | 0;
          case '===':
          case '==': return lv === rv ? 1 : 0;
          case '!==':
          case '!=': return lv !== rv ? 1 : 0;
          case '<': return lv < rv ? 1 : 0;
          case '<=': return lv <= rv ? 1 : 0;
          case '>': return lv > rv ? 1 : 0;
          case '>=': return lv >= rv ? 1 : 0;
          default: return null;
        }
      };
    }
    valid = false;
    return null;
  }

  const compiled = checkAndCompile(node);
  if (!valid || !compiled || vars.length === 0) return null;
  return { vars, evalAt: compiled };
}

function getExprStats(
  node: t.Node,
  limit = 60
): { count: number; depth: number; hasArith: boolean; hasBitwise: boolean; idRefs: number; hasPower: boolean } {
  let count = 0;
  let hasArith = false;
  let hasBitwise = false;
  let idRefs = 0;
  let hasPower = false;
  function walk(n: any): number {
    if (!n || typeof n !== 'object') return 0;
    count++;
    if (count > limit) return 1;
    if (t.isIdentifier(n)) {
      idRefs++;
      return 0;
    }
    if (t.isNumericLiteral(n) || t.isStringLiteral(n) || t.isBooleanLiteral(n) || t.isNullLiteral(n)) {
      return 0;
    }
    if (t.isUnaryExpression(n)) {
      if (n.operator === '~') hasBitwise = true;
      if (n.operator === '-') hasArith = true;
      return 1 + walk(n.argument);
    }
    if (t.isBinaryExpression(n)) {
      if (n.operator === '**') hasPower = true;
      if (n.operator === '+' || n.operator === '-' || n.operator === '*') hasArith = true;
      if (
        n.operator === '&' ||
        n.operator === '|' ||
        n.operator === '^' ||
        n.operator === '<<' ||
        n.operator === '>>' ||
        n.operator === '>>>'
      ) {
        hasBitwise = true;
      }
      return 1 + Math.max(walk(n.left), walk(n.right));
    }
    return 1;
  }
  const depth = walk(node);
  return { count, depth, hasArith, hasBitwise, idRefs, hasPower };
}

function probeMbaOrConstant(
  node: t.BinaryExpression
): { kind: 'const'; value: number } | { kind: 'mba'; op: string } | null {
  if ((node.operator === '>>>' || node.operator === '|') && t.isNumericLiteral(node.right, { value: 0 })) {
    return null;
  }
  const stats = getExprStats(node);
  if (stats.depth < 2 || stats.count < 5) return null;
  const isComparison = ['===', '==', '!==', '!=', '<', '<=', '>', '>='].includes(node.operator);
  if (isComparison && stats.idRefs < 2 && !stats.hasPower) {
    return null;
  }
  const compiled = matchBitVectorExpr(node, 2);
  if (!compiled) return null;

  const outputs: number[] = [];
  for (const [va, vb] of TEST_VECTORS) {
    const out = compiled.evalAt(va, vb);
    if (out === null) return null;
    outputs.push(out);
  }

  const first = outputs[0]!;
  if (outputs.every(v => v === first)) {
    if (isComparison) {
      // Cross-check all 16 shifted-nibble x {0, 1} pairs so coincidental bit/nibble equality checks
      // (e.g. `((h >>> 4) & 15) ^ (1 - envOk) !== 6`) are not misclassified as invariant tautologies
      for (let n = 0; n < 16; n++) {
        const va = n << 4;
        if (
          compiled.evalAt(va, 0) !== first ||
          compiled.evalAt(va, 1) !== first ||
          compiled.evalAt(0, va) !== first ||
          compiled.evalAt(1, va) !== first
        ) {
          return null;
        }
      }
    }
    return { kind: 'const', value: first };
  }

  if (compiled.vars.length !== 2 || !stats.hasArith || !stats.hasBitwise || stats.count < 7) return null;

  const candidates: Array<{ op: '+' | '-' | '^' | '&' | '|'; fn: (a: number, b: number) => number }> = [
    { op: '+', fn: (a, b) => (a + b) | 0 },
    { op: '-', fn: (a, b) => (a - b) | 0 },
    { op: '^', fn: (a, b) => a ^ b },
    { op: '&', fn: (a, b) => a & b },
    { op: '|', fn: (a, b) => a | b }
  ];

  for (const cand of candidates) {
    let matches = true;
    for (let i = 0; i < TEST_VECTORS.length; i++) {
      const [va, vb] = TEST_VECTORS[i]!;
      if (cand.fn(va, vb) !== outputs[i]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      if (node.operator === cand.op && t.isIdentifier(node.left) && t.isIdentifier(node.right)) {
        return null;
      }
      return { kind: 'mba', op: cand.op };
    }
  }

  return null;
}

function measureEvalPackers(
  ast: t.File,
  code: string,
  metrics: AttackMetrics,
  unpackedTexts: string[]
): void {
  const seenPackers = new Set<t.Node>();
  traverse(ast, {
    ExpressionStatement(path: any) {
      if (seenPackers.has(path.node)) return;
      const expr = path.node.expression;
      let payloadCodeNode: t.Node | null = null;
      if (
        t.isCallExpression(expr) &&
        t.isIdentifier(expr.callee, { name: 'eval' }) &&
        expr.arguments.length >= 1
      ) {
        payloadCodeNode = expr.arguments[0]!;
      } else if (
        t.isCallExpression(expr) &&
        (t.isNewExpression(expr.callee) || t.isCallExpression(expr.callee)) &&
        t.isIdentifier(expr.callee.callee, { name: 'Function' }) &&
        expr.arguments.length === 0 &&
        expr.callee.arguments.length === 1
      ) {
        payloadCodeNode = expr.callee.arguments[0]!;
      }
      if (!payloadCodeNode || !isPureSandboxNode(payloadCodeNode, new Set())) return;
      const rawExprSrc = sliceNode(code, payloadCodeNode);
      if (!rawExprSrc) return;

      const exprSrc = neutralizeSelfDefendingTraps(rawExprSrc);
      const ctx = createIsolatedSandbox();
      try {
        const unpackedStr = vm.runInContext(`(${exprSrc})`, ctx, { timeout: 250 });
        if (typeof unpackedStr !== 'string' || unpackedStr.trim().length < 5) return;
        const parsedInner = parse(unpackedStr, {
          sourceType: 'unambiguous',
          plugins: PARSER_PLUGINS
        });
        if (parsedInner.program.body.length > 0) {
          seenPackers.add(path.node);
          metrics.packersUnpacked++;
          unpackedTexts.push(unpackedStr);
        }
      } catch {
        // Ignore non-string or unsafe packer expressions
      }
    }
  });
}

type ProxyEntry =
  | { kind: 'lit'; value: unknown }
  | { kind: 'fn'; params: string[]; retExpr: t.Expression };

function evalProxyWrapperBody(
  entry: Extract<ProxyEntry, { kind: 'fn' }>,
  argValues: unknown[]
): { ok: true; value: unknown } | { ok: false } {
  const map = new Map<string, unknown>();
  for (let i = 0; i < entry.params.length; i++) {
    map.set(entry.params[i]!, argValues[i]);
  }
  const evalExpr = (node: t.Expression): { ok: true; value: unknown } | { ok: false } => {
    if (t.isIdentifier(node) && map.has(node.name)) {
      return { ok: true, value: map.get(node.name) };
    }
    const lit = literalNodeToValue(node);
    if (lit.ok) return lit;
    if (t.isBinaryExpression(node) && t.isExpression(node.left)) {
      const l = evalExpr(node.left);
      const r = evalExpr(node.right);
      if (l.ok && r.ok) return evalBinaryOp(node.operator, l.value, r.value);
    }
    return { ok: false };
  };
  return evalExpr(entry.retExpr);
}

function measureProxyObjects(
  ast: t.File,
  metrics: AttackMetrics,
  evalMap: Map<t.Node, unknown>,
  resolveNodeValue: (node: t.Node | null | undefined, scope?: any) => { ok: true; value: unknown } | { ok: false },
  countedProxies: Set<t.Node>,
  proxyBindings: Set<any>,
  collapsedExprRoots: Set<t.Node>,
  decryptedStrings: string[]
): number {
  let changes = 0;
  const proxyMaps = new Map<any, Map<string, ProxyEntry>>();

  traverse(ast, {
    VariableDeclarator(path: any) {
      if (!t.isIdentifier(path.node.id) || !t.isObjectExpression(path.node.init)) return;
      const binding = path.scope.getBinding(path.node.id.name);
      if (!binding || !binding.constant) return;

      const entries = new Map<string, ProxyEntry>();
      let valid = true;
      for (const prop of path.node.init.properties) {
        if (!t.isObjectProperty(prop) || prop.computed) {
          valid = false;
          break;
        }
        const keyName = t.isIdentifier(prop.key)
          ? prop.key.name
          : t.isStringLiteral(prop.key)
            ? prop.key.value
            : null;
        if (!keyName) {
          valid = false;
          break;
        }
        if (t.isStringLiteral(prop.value) || t.isNumericLiteral(prop.value) || t.isBooleanLiteral(prop.value)) {
          entries.set(keyName, { kind: 'lit', value: prop.value.value });
        } else if (t.isFunctionExpression(prop.value) || t.isArrowFunctionExpression(prop.value)) {
          const params = prop.value.params.every(p => t.isIdentifier(p))
            ? (prop.value.params as t.Identifier[]).map(p => p.name)
            : null;
          if (!params) {
            valid = false;
            break;
          }
          let retExpr: t.Expression | null = null;
          if (t.isExpression(prop.value.body)) {
            retExpr = prop.value.body;
          } else if (
            t.isBlockStatement(prop.value.body) &&
            prop.value.body.body.length === 1 &&
            t.isReturnStatement(prop.value.body.body[0]) &&
            prop.value.body.body[0].argument
          ) {
            retExpr = prop.value.body.body[0].argument;
          }
          if (!retExpr) {
            valid = false;
            break;
          }
          entries.set(keyName, { kind: 'fn', params, retExpr });
        } else {
          valid = false;
          break;
        }
      }

      if (valid && entries.size > 0) {
        proxyMaps.set(binding, entries);
        proxyBindings.add(binding);
      }
    }
  });

  if (proxyMaps.size === 0) return 0;

  traverse(ast, {
    CallExpression: {
      exit(path: any) {
        if (!t.isMemberExpression(path.node.callee) || !t.isIdentifier(path.node.callee.object)) return;
        const binding = path.scope.getBinding(path.node.callee.object.name);
        if (!binding || !proxyMaps.has(binding)) return;
        const propName =
          !path.node.callee.computed && t.isIdentifier(path.node.callee.property)
            ? path.node.callee.property.name
            : path.node.callee.computed && t.isStringLiteral(path.node.callee.property)
              ? path.node.callee.property.value
              : null;
        if (!propName) return;
        const entry = proxyMaps.get(binding)!.get(propName);
        if (!entry || entry.kind !== 'fn') return;
        if (path.node.arguments.some((a: any) => t.isSpreadElement(a))) return;

        if (!countedProxies.has(path.node)) {
          countedProxies.add(path.node);
          metrics.proxiesInlined++;
          changes++;
        }

        if (!evalMap.has(path.node)) {
          const argValues: unknown[] = [];
          let allResolved = true;
          for (let i = 0; i < entry.params.length; i++) {
            const arg = path.node.arguments[i];
            if (!arg) {
              argValues.push(undefined);
            } else {
              const r = resolveNodeValue(arg, path.scope);
              if (!r.ok) {
                allResolved = false;
                break;
              }
              argValues.push(r.value);
            }
          }
          if (allResolved) {
            const res = evalProxyWrapperBody(entry, argValues);
            if (res.ok && isPrimitiveValue(res.value)) {
              evalMap.set(path.node, res.value);
              collapsedExprRoots.add(path.node);
              if (typeof res.value === 'string') decryptedStrings.push(res.value);
              changes++;
            }
          }
        }
      }
    },
    MemberExpression: {
      exit(path: any) {
        if (!t.isIdentifier(path.node.object)) return;
        const parent = path.parent;
        if (t.isCallExpression(parent) && parent.callee === path.node) return;
        if (t.isAssignmentExpression(parent) && parent.left === path.node) return;
        const binding = path.scope.getBinding(path.node.object.name);
        if (!binding || !proxyMaps.has(binding)) return;
        const propName =
          !path.node.computed && t.isIdentifier(path.node.property)
            ? path.node.property.name
            : path.node.computed && t.isStringLiteral(path.node.property)
              ? path.node.property.value
              : null;
        if (!propName) return;
        const entry = proxyMaps.get(binding)!.get(propName);
        if (!entry || entry.kind !== 'lit') return;

        if (!countedProxies.has(path.node)) {
          countedProxies.add(path.node);
          metrics.proxiesInlined++;
          changes++;
        }
        if (!evalMap.has(path.node) && isPrimitiveValue(entry.value)) {
          evalMap.set(path.node, entry.value);
          collapsedExprRoots.add(path.node);
          if (typeof entry.value === 'string') decryptedStrings.push(entry.value);
          changes++;
        }
      }
    }
  });

  return changes;
}

function measureSwitchCff(
  ast: t.File,
  metrics: AttackMetrics,
  countedCff: Set<t.Node>,
  cffVarNames: Set<string>,
  deadSubtreeRoots: Set<t.Node>
): number {
  let changes = 0;

  traverse(ast, {
    BlockStatement(path: any) {
      const body: t.Statement[] = path.node.body;
      if (body.length < 2) return;

      const seqMap = new Map<string, string[]>();
      const seqDeclMap = new Map<string, t.Node>();
      for (const stmt of body) {
        if (t.isVariableDeclaration(stmt)) {
          for (const decl of stmt.declarations) {
            if (!t.isIdentifier(decl.id) || !decl.init) continue;
            if (
              t.isCallExpression(decl.init) &&
              t.isMemberExpression(decl.init.callee) &&
              ((t.isIdentifier(decl.init.callee.property, { name: 'split' })) ||
                (t.isStringLiteral(decl.init.callee.property, { value: 'split' }))) &&
              t.isStringLiteral(decl.init.callee.object) &&
              t.isStringLiteral(decl.init.arguments[0], { value: '|' })
            ) {
              seqMap.set(decl.id.name, decl.init.callee.object.value.split('|'));
              seqDeclMap.set(decl.id.name, decl);
            } else if (t.isArrayExpression(decl.init)) {
              const items: string[] = [];
              let allStr = true;
              for (const el of decl.init.elements) {
                if (t.isStringLiteral(el)) items.push(el.value);
                else { allStr = false; break; }
              }
              if (allStr && items.length > 0) {
                seqMap.set(decl.id.name, items);
                seqDeclMap.set(decl.id.name, decl);
              }
            }
          }
        }

        if (!t.isWhileStatement(stmt)) continue;
        const testLit = literalNodeToValue(stmt.test);
        if (!testLit.ok || !testLit.value) continue;
        if (!t.isBlockStatement(stmt.body)) continue;
        const sw = stmt.body.body[0];
        if (!t.isSwitchStatement(sw)) continue;
        if (
          !t.isMemberExpression(sw.discriminant) ||
          !t.isIdentifier(sw.discriminant.object) ||
          !t.isUpdateExpression(sw.discriminant.property)
        ) {
          continue;
        }
        const order = seqMap.get(sw.discriminant.object.name);
        if (!order || order.length === 0) continue;

        const caseKeys = new Set<string>();
        for (const c of sw.cases) {
          if (c.test && t.isStringLiteral(c.test)) {
            caseKeys.add(c.test.value);
          }
        }
        const ok = order.every(k => caseKeys.has(k));
        if (ok && !countedCff.has(stmt)) {
          countedCff.add(stmt);
          cffVarNames.add(sw.discriminant.object.name);
          const declNode = seqDeclMap.get(sw.discriminant.object.name);
          if (declNode) deadSubtreeRoots.add(declNode);
          metrics.cffUnflattened++;
          changes++;
        }
      }
    }
  });

  return changes;
}

function measureDeadHelpersAndCollapse(
  ast: t.File,
  originalNodeCount: number,
  fileHadObfuscation: boolean,
  metrics: AttackMetrics,
  deadSubtreeRoots: Set<t.Node>,
  collapsedExprRoots: Set<t.Node>
): number {
  const isSideEffectFreeDecl = (node: t.VariableDeclarator): boolean => {
    if (!node.init) return true;
    const init = node.init;
    if (
      t.isNumericLiteral(init) ||
      t.isStringLiteral(init) ||
      t.isBooleanLiteral(init) ||
      t.isNullLiteral(init) ||
      t.isFunctionExpression(init) ||
      t.isArrowFunctionExpression(init) ||
      t.isObjectExpression(init)
    ) {
      return true;
    }
    if (t.isUnaryExpression(init) && t.isNumericLiteral(init.argument)) return true;
    if (t.isArrayExpression(init)) {
      return init.elements.every(el => {
        if (!el || t.isSpreadElement(el)) return false;
        return literalNodeToValue(el).ok;
      });
    }
    if (t.isNewExpression(init) && t.isIdentifier(init.callee, { name: 'Uint8Array' })) {
      return init.arguments.every(a => literalNodeToValue(a).ok);
    }
    return false;
  };

  const looksObfuscatorGeneratedName = (name: string): boolean =>
    /_(?:rns|vm|unseal|dispatch|quorum|matrix|attestation|buffer|vector|frame|delta|scalar|sync)_[0-9a-f]{3,6}$/i.test(name) ||
    /^__(?:[a-zA-Z0-9_]+)_[0-9a-f]{4}$/i.test(name) ||
    /^_0x[0-9a-f]+/i.test(name) ||
    /^(?:clamp|audit|verify|simulate|reconcile|synchronize|dispatch|enforce)[A-Z][A-Za-z0-9]+_[0-9a-f]{4}$/.test(name);

  // Collect all AST nodes inside dead or collapsed subtrees so we know which refs became dead
  const deadNodeSet = new Set<t.Node>();
  const markAllDescendants = (root: t.Node, includeRoot: boolean) => {
    const visit = (n: any, isRoot: boolean) => {
      if (!n || typeof n !== 'object') return;
      if (typeof n.type === 'string' && (!isRoot || includeRoot)) {
        deadNodeSet.add(n as t.Node);
      }
      if (Array.isArray(n)) {
        for (const item of n) visit(item, false);
        return;
      }
      for (const key of Object.keys(n)) {
        if (key === 'loc' || key === 'extra' || key === 'start' || key === 'end') continue;
        visit(n[key], false);
      }
    };
    visit(root, true);
  };

  for (const r of deadSubtreeRoots) markAllDescendants(r, true);
  for (const r of collapsedExprRoots) markAllDescendants(r, false);

  const hasLiveRefs = (binding: any): boolean => {
    for (const refPath of binding.referencePaths) {
      if (!deadNodeSet.has(refPath.node)) {
        return true;
      }
    }
    return false;
  };

  if (fileHadObfuscation) {
    for (let round = 0; round < 3; round++) {
      let roundRemoved = 0;
      traverse(ast, {
        FunctionDeclaration(path: any) {
          if (deadSubtreeRoots.has(path.node) || !path.node.id) return;
          if (t.isExportNamedDeclaration(path.parent) || t.isExportDefaultDeclaration(path.parent)) return;
          const binding = path.scope.parent?.getBinding(path.node.id.name) ?? path.scope.getBinding(path.node.id.name);
          if (!binding || hasLiveRefs(binding)) return;
          const atProgram = t.isProgram(path.parent);
          if (!atProgram || looksObfuscatorGeneratedName(path.node.id.name)) {
            deadSubtreeRoots.add(path.node);
            markAllDescendants(path.node, true);
            metrics.deadHelpersRemoved++;
            roundRemoved++;
          }
        },
        VariableDeclarator(path: any) {
          if (deadSubtreeRoots.has(path.node) || !t.isIdentifier(path.node.id)) return;
          if (
            t.isForStatement(path.parentPath?.parent) ||
            t.isForInStatement(path.parentPath?.parent) ||
            t.isForOfStatement(path.parentPath?.parent)
          ) {
            return;
          }
          if (t.isExportNamedDeclaration(path.parentPath?.parent)) return;
          const binding = path.scope.getBinding(path.node.id.name);
          if (!binding || !binding.constant || hasLiveRefs(binding)) return;
          if (!isSideEffectFreeDecl(path.node)) return;
          const atProgram = t.isProgram(path.parentPath?.parent);
          if (!atProgram || fileHadObfuscation || looksObfuscatorGeneratedName(path.node.id.name)) {
            deadSubtreeRoots.add(path.node);
            markAllDescendants(path.node, true);
            metrics.deadHelpersRemoved++;
            roundRemoved++;
          }
        }
      });
      if (roundRemoved === 0) break;
    }
  }

  let collapsedCount = 0;
  traverse(ast, {
    enter(path: any) {
      if (deadNodeSet.has(path.node)) {
        collapsedCount++;
      }
    }
  });

  return Math.max(0, Math.min(95, Math.round((collapsedCount / originalNodeCount) * 100)));
}

function detectJsFingerprints(rawCode: string): string[] {
  const fps: string[] = [];
  if (/_rns_[0-9a-f]{4}\b/i.test(rawCode)) fps.push('syferit:_rns_<hash>');
  if (/_vm_[0-9a-f]{4}\b/i.test(rawCode)) fps.push('syferit:_vm_<hash>');
  if (/__syferitDispatch_/.test(rawCode)) fps.push('syferit:__syferitDispatch');
  if (/DMCA_TITLE_17_SEC_1201|DTSA_SEC_1836_PROTECTED|FINANCIAL_RECORD_PROTECTION_ACT|SECURITY_CRITICAL_INFRASTRUCTURE|CFAA_TITLE_18_SEC_1030|EULA_TITLE_17_PROPRIETARY|Protected by Soltrix Studios/.test(rawCode)) {
    fps.push('syferit:static_attestation_banner');
  }
  if (/2166136261/.test(rawCode) && /16777619/.test(rawCode)) fps.push('syferit:fnv1a_32_magic');
  if (/2654435769/.test(rawCode) && /2246822507/.test(rawCode)) fps.push('syferit:arx_xxhash_magic');
  if (/_0x[0-9a-f]{4,6}/i.test(rawCode)) fps.push('obfuscator.io:_0x_pattern');
  if (/\.\s*split\s*\(\s*['"]\|['"]\s*\)/.test(rawCode)) fps.push('static_switch_cff:split_pipe');
  return fps;
}

export function attackJavaScript(
  code: string,
  filePath: string,
  relPath: string,
  _options: AuditOptions = {}
): FileAuditReport {
  const t0 = Date.now();
  const findings: AuditFinding[] = [];
  const metrics: AttackMetrics = {
    constantsFolded: 0,
    zeroOffsetConstants: 0,
    stringsDecrypted: 0,
    keysResolved: 0,
    deadBranchesPruned: 0,
    opaquePredicatesDefeated: 0,
    mbaCollapsed: 0,
    tautologiesEliminated: 0,
    proxiesInlined: 0,
    cffUnflattened: 0,
    packersUnpacked: 0,
    deadHelpersRemoved: 0,
    linearControlFlowNodes: 0,
    dispatchTablesDetected: 0,
    unwiredDispatchTables: 0,
    astCollapsePct: 0,
    secretsLeaked: 0,
    patchableGates: 0,
    fingerprintsFound: detectJsFingerprints(code),
    cryptoSignatures: []
  };

  let ast: t.File;
  try {
    ast = parse(code, {
      sourceType: 'unambiguous',
      plugins: PARSER_PLUGINS
    });
  } catch (err) {
    const rawScan = scanForLeaks(code, relPath, {
      stage: 'raw'
    });
    findings.push(...rawScan.findings);
    metrics.secretsLeaked = rawScan.secretsCount;
    metrics.patchableGates = rawScan.gatesCount;
    findings.push({
      id: 'JS_PARSE_ERROR',
      code: 'JS_PARSE_ERROR',
      severity: 'INFO',
      category: 'metadata',
      file: relPath,
      title: 'JavaScript Parser Fallback',
      vector: `Babel parse failed (${(err as Error).message}); fell back to raw secret scanner.`,
      remediation: 'Ensure the target is valid JS/TS or ESM/CJS output.'
    });
    const scored = scoreFileReport('javascript', metrics, findings);
    return {
      filePath,
      relPath,
      targetType: 'javascript',
      bytes: Buffer.byteLength(code, 'utf-8'),
      score: scored.score,
      verdict: scored.verdict,
      estimatedBreakTime: scored.estimatedBreakTime,
      durationMs: Date.now() - t0,
      metrics,
      findings
    };
  }

  const rawScan = scanForLeaks(code, relPath, {
    stage: 'raw'
  });
  findings.push(...rawScan.findings);

  const originalNodeCount = Math.max(1, countAstNodes(ast));

  // Read-only packer check (evaluates unpacker argument in memory, scans transient strings, never modifies AST)
  const unpackedTexts: string[] = [];
  measureEvalPackers(ast, code, metrics, unpackedTexts);

  // In-memory read-only measurement state
  const evalMap = new Map<t.Node, unknown>();
  const resolvedVarValues = new Map<string, unknown>();
  const countedZeroOffset = new Set<t.Node>();
  const countedTautologies = new Set<t.Node>();
  const countedPredicates = new Set<t.Node>();
  const countedFolded = new Set<t.Node>();
  const countedMba = new Set<t.Node>();
  const countedBranches = new Set<t.Node>();
  const countedCalls = new Set<t.Node>();
  const countedFromCharCode = new Set<t.Node>();
  const countedProxies = new Set<t.Node>();
  const countedCff = new Set<t.Node>();
  const countedKeys = new Set<string>();
  const proxyBindings = new Set<any>();
  const cffVarNames = new Set<string>();
  const deadSubtreeRoots = new Set<t.Node>();
  const collapsedExprRoots = new Set<t.Node>();
  const decryptedStrings: string[] = [];

  const invariants = new Map<string, number>();
  harvestGuardInvariants(ast, invariants);

  const resolveNodeValue = (
    node: t.Node | null | undefined,
    scope?: any
  ): { ok: true; value: unknown } | { ok: false } => {
    if (!node) return { ok: false };
    if (evalMap.has(node)) {
      return { ok: true, value: evalMap.get(node) };
    }
    const lit = literalNodeToValue(node);
    if (lit.ok) return lit;
    if (t.isIdentifier(node) && scope) {
      const binding = scope.getBinding?.(node.name);
      if (binding) {
        const key = `${binding.scope.uid}:${node.name}`;
        if (resolvedVarValues.has(key)) {
          return { ok: true, value: resolvedVarValues.get(key) };
        }
      }
    }
    return { ok: false };
  };

  let sharedSandboxCtx: vm.Context | null = null;
  const scopeSandboxCache = new WeakMap<
    t.Node,
    { pureDecls: Set<string>; fns: Map<string, (...args: unknown[]) => unknown> }
  >();

  // Multi-pass read-only fixpoint analyzer
  for (let pass = 0; pass < 4; pass++) {
    let passChanges = 0;

    passChanges += measureProxyObjects(
      ast,
      metrics,
      evalMap,
      resolveNodeValue,
      countedProxies,
      proxyBindings,
      collapsedExprRoots,
      decryptedStrings
    );
    passChanges += measureSwitchCff(ast, metrics, countedCff, cffVarNames, deadSubtreeRoots);

    // Phase A: Zero-offset constants, tautologies, constant folding, MBA probing (read-only)
    traverse(ast, {
      BinaryExpression: {
        exit(path: any) {
          const { left, right, operator } = path.node;
          if (evalMap.has(path.node)) return;

          // 1. CONST + ((state & mask) - N) or resolved CONST
          if ((operator === '+' || operator === '-') && t.isBinaryExpression(right) && right.operator === '-') {
            const leftResolved = resolveNodeValue(left, path.scope);
            const innerKey = getInvariantKey(right.left, path.scope);
            const expectedNode = resolveNodeValue(right.right, path.scope);
            if (
              leftResolved.ok &&
              typeof leftResolved.value === 'number' &&
              expectedNode.ok &&
              typeof expectedNode.value === 'number'
            ) {
              const invariantMatch = innerKey !== null && invariants.get(innerKey) === expectedNode.value;
              let sandboxMatch = false;
              if (!invariantMatch && t.isBinaryExpression(right.left) && t.isIdentifier(right.left.left)) {
                const sv = resolveNodeValue(right.left.left, path.scope);
                const rMask = resolveNodeValue(right.left.right, path.scope);
                if (sv.ok && typeof sv.value === 'number' && rMask.ok && typeof rMask.value === 'number') {
                  const ev = evalBinaryOp(right.left.operator, sv.value, rMask.value);
                  if (ev.ok && ev.value === expectedNode.value) {
                    sandboxMatch = true;
                  }
                }
              }
              if (invariantMatch || sandboxMatch) {
                evalMap.set(path.node, leftResolved.value);
                deadSubtreeRoots.add(right);
                if (!countedZeroOffset.has(path.node)) {
                  countedZeroOffset.add(path.node);
                  metrics.zeroOffsetConstants++;
                }
                if (!countedFolded.has(path.node)) {
                  countedFolded.add(path.node);
                  metrics.constantsFolded++;
                }
                passChanges++;
                return;
              }
            }
          }

          // 2. Identical operand tautologies
          if (t.isIdentifier(left) && t.isIdentifier(right) && left.name === right.name) {
            if (operator === '-' || operator === '^') {
              evalMap.set(path.node, 0);
              collapsedExprRoots.add(path.node);
              if (!countedTautologies.has(path.node)) {
                countedTautologies.add(path.node);
                metrics.tautologiesEliminated++;
              }
              passChanges++;
              return;
            }
            if (operator === '|' || operator === '&') {
              if (!countedTautologies.has(path.node)) {
                countedTautologies.add(path.node);
                metrics.tautologiesEliminated++;
                passChanges++;
              }
              return;
            }
          }

          // 3. Direct guard invariant match
          const leftKey = getInvariantKey(left, path.scope);
          if (leftKey && invariants.has(leftKey) && (operator === '===' || operator === '==' || operator === '!==' || operator === '!=')) {
            const rVal = resolveNodeValue(right, path.scope);
            if (rVal.ok && typeof rVal.value === 'number') {
              const expected = invariants.get(leftKey)!;
              const resultBool = operator.startsWith('=') ? expected === rVal.value : expected !== rVal.value;
              evalMap.set(path.node, resultBool);
              collapsedExprRoots.add(path.node);
              if (!countedPredicates.has(path.node)) {
                countedPredicates.add(path.node);
                metrics.opaquePredicatesDefeated++;
              }
              passChanges++;
              return;
            }
          }

          // 4. Exact literal/symbolic evaluation
          const lv = resolveNodeValue(left, path.scope);
          const rv = resolveNodeValue(right, path.scope);
          if (lv.ok && rv.ok) {
            const evaluated = evalBinaryOp(operator, lv.value, rv.value);
            if (evaluated.ok && isPrimitiveValue(evaluated.value)) {
              evalMap.set(path.node, evaluated.value);
              collapsedExprRoots.add(path.node);
              if (typeof evaluated.value === 'string') {
                decryptedStrings.push(evaluated.value);
              }
              if (!countedFolded.has(path.node)) {
                countedFolded.add(path.node);
                metrics.constantsFolded++;
              }
              passChanges++;
              return;
            }
          }

          // 5. Bit-vector MBA / Opaque Predicate Prober
          if (!lv.ok || !rv.ok) {
            const probed = probeMbaOrConstant(path.node);
            if (probed) {
              if (probed.kind === 'const') {
                evalMap.set(path.node, probed.value);
                collapsedExprRoots.add(path.node);
                if (!countedPredicates.has(path.node)) {
                  countedPredicates.add(path.node);
                  metrics.opaquePredicatesDefeated++;
                }
                passChanges++;
              } else {
                collapsedExprRoots.add(path.node);
                if (!countedMba.has(path.node)) {
                  countedMba.add(path.node);
                  metrics.mbaCollapsed++;
                  passChanges++;
                }
              }
            }
          }
        }
      },

      UnaryExpression: {
        exit(path: any) {
          if (evalMap.has(path.node)) return;
          const argVal = resolveNodeValue(path.node.argument, path.scope);
          if (!argVal.ok) return;
          const op = path.node.operator;
          let res: unknown = undefined;
          let valid = true;
          if (op === '!') res = !argVal.value;
          else if (op === '~') res = ~(argVal.value as number);
          else if (op === '+' && typeof argVal.value !== 'symbol') res = +(argVal.value as any);
          else if (op === '-' && typeof argVal.value === 'number') res = -argVal.value;
          else if (op === 'typeof') res = typeof argVal.value;
          else valid = false;

          const isMinifierBoolShorthand =
            op === '!' &&
            t.isNumericLiteral(path.node.argument) &&
            (path.node.argument.value === 0 || path.node.argument.value === 1);

          if (valid && !(op === '-' && t.isNumericLiteral(path.node.argument)) && isPrimitiveValue(res)) {
            evalMap.set(path.node, res);
            if (!isMinifierBoolShorthand) {
              collapsedExprRoots.add(path.node);
              if (!countedFolded.has(path.node)) {
                countedFolded.add(path.node);
                metrics.constantsFolded++;
              }
            }
            passChanges++;
          }
        }
      },

      CallExpression: {
        exit(path: any) {
          if (evalMap.has(path.node)) return;
          if (
            t.isMemberExpression(path.node.callee) &&
            t.isIdentifier(path.node.callee.object, { name: 'String' }) &&
            ((t.isIdentifier(path.node.callee.property, { name: 'fromCharCode' })) ||
              (t.isStringLiteral(path.node.callee.property, { value: 'fromCharCode' })))
          ) {
            const nums: number[] = [];
            for (const arg of path.node.arguments) {
              const v = resolveNodeValue(arg, path.scope);
              if (!v.ok || typeof v.value !== 'number') return;
              nums.push(v.value);
            }
            if (nums.length > 0 && nums.length <= 2048) {
              const str = String.fromCharCode(...nums);
              evalMap.set(path.node, str);
              collapsedExprRoots.add(path.node);
              decryptedStrings.push(str);
              if (!countedFromCharCode.has(path.node)) {
                countedFromCharCode.add(path.node);
                metrics.stringsDecrypted++;
              }
              passChanges++;
            }
          }
        }
      }
    });

    // Phase B: Isolated Scope Sandbox Evaluation (read-only slices into single lazy VM per file, cached per scope)
    const evaluateScope = (scopePath: any) => {
      let cached = scopeSandboxCache.get(scopePath.node);
      if (!cached) {
        const bodyNodes: t.Statement[] = t.isProgram(scopePath.node)
          ? scopePath.node.body
          : t.isBlockStatement(scopePath.node)
            ? scopePath.node.body
            : [];
        if (bodyNodes.length === 0) return;

        const pureDecls = new Set<string>();
        const iifeStatements: string[] = [];
        const candidateSeedVars: Array<{ name: string; binding: any }> = [];
        const allowedIds = new Set<string>();

        for (const stmt of bodyNodes) {
          if (t.isFunctionDeclaration(stmt) && stmt.id) {
            allowedIds.add(stmt.id.name);
          } else if (t.isVariableDeclaration(stmt)) {
            for (const decl of stmt.declarations) {
              if (t.isIdentifier(decl.id)) {
                allowedIds.add(decl.id.name);
              }
            }
          }
        }

        for (const stmt of bodyNodes) {
          if (t.isFunctionDeclaration(stmt) && stmt.id && isPureSandboxNode(stmt, allowedIds)) {
            const fnSlice = sliceNode(code, stmt);
            if (fnSlice) {
              pureDecls.add(stmt.id.name);
              iifeStatements.push(neutralizeSelfDefendingTraps(fnSlice));
            }
          }
        }

        const knownPureNames = new Set<string>(pureDecls);
        for (const stmt of bodyNodes) {
          if (t.isVariableDeclaration(stmt)) {
            for (const decl of stmt.declarations) {
              if (!t.isIdentifier(decl.id) || !decl.init) continue;
              const binding = scopePath.scope?.getBinding?.(decl.id.name);
              if (binding && !binding.constant) continue;
              if (!isPureSandboxNode(decl.init, allowedIds)) continue;

              const isFnInit = t.isFunctionExpression(decl.init) || t.isArrowFunctionExpression(decl.init);
              if (!isFnInit && hasUnknownIdentifier(decl.init, knownPureNames)) {
                continue;
              }

              const initSlice = sliceNode(code, decl.init);
              if (!initSlice) continue;
              knownPureNames.add(decl.id.name);
              if (isFnInit) {
                pureDecls.add(decl.id.name);
              } else if (binding) {
                candidateSeedVars.push({ name: decl.id.name, binding });
              }
              const neutralizedInit = neutralizeSelfDefendingTraps(initSlice);
              iifeStatements.push(`var ${decl.id.name} = Symbol(); try { ${decl.id.name} = (${neutralizedInit}\n); } catch {}`);
            }
          } else if (
            t.isExpressionStatement(stmt) &&
            t.isCallExpression(stmt.expression) &&
            (t.isFunctionExpression(stmt.expression.callee) || t.isArrowFunctionExpression(stmt.expression.callee)) &&
            stmt.expression.arguments.length >= 1
          ) {
            const firstArg = stmt.expression.arguments[0];
            if (t.isIdentifier(firstArg) && allowedIds.has(firstArg.name) && isPureSandboxNode(stmt, allowedIds)) {
              const stmtSlice = sliceNode(code, stmt);
              if (stmtSlice) {
                iifeStatements.push(`try {\n${neutralizeSelfDefendingTraps(stmtSlice)}\n} catch {}`);
              }
            }
          }
        }

        const fns = new Map<string, (...args: unknown[]) => unknown>();
        if (pureDecls.size > 0 || iifeStatements.length > 0) {
          if (!sharedSandboxCtx) {
            sharedSandboxCtx = createIsolatedSandbox();
          }

          const seenVarProps = new Set<string>();
          const varEntries: string[] = [];
          for (const seedVar of candidateSeedVars) {
            if (seenVarProps.has(seedVar.name)) continue;
            seenVarProps.add(seedVar.name);
            varEntries.push(
              `[${JSON.stringify(seedVar.name)}]: (typeof ${seedVar.name} !== "undefined" ? ${seedVar.name} : undefined)`
            );
          }

          const fnEntries: string[] = [];
          for (const fnName of pureDecls) {
            fnEntries.push(
              `[${JSON.stringify(fnName)}]: (typeof ${fnName} === "function" ? ${fnName} : undefined)`
            );
          }

          const iifeCode = [
            '(function() {',
            iifeStatements.join('\n'),
            `return { vars: { ${varEntries.join(', ')} }, fns: { ${fnEntries.join(', ')} } };`,
            '})()'
          ].join('\n');

          let out: {
            vars?: Record<string, unknown>;
            fns?: Record<string, unknown>;
          } | null = null;
          try {
            out = vm.runInContext(iifeCode, sharedSandboxCtx, { timeout: 200 }) as {
              vars?: Record<string, unknown>;
              fns?: Record<string, unknown>;
            } | null;
          } catch {
            // Skip scopes whose slices throw or fail to evaluate cleanly
          }

          if (out?.vars) {
            for (const seedVar of candidateSeedVars) {
              const val = out.vars[seedVar.name];
              if (
                (typeof val === 'number' && Number.isFinite(val)) ||
                typeof val === 'string' ||
                typeof val === 'boolean'
              ) {
                const key = `${seedVar.binding.scope.uid}:${seedVar.name}`;
                if (!resolvedVarValues.has(key)) {
                  resolvedVarValues.set(key, val);
                  passChanges++;
                }
                if (!countedKeys.has(key)) {
                  countedKeys.add(key);
                  metrics.keysResolved++;
                }
              }
            }
          }

          if (out?.fns) {
            for (const fnName of pureDecls) {
              const fn = out.fns[fnName];
              if (typeof fn === 'function') {
                fns.set(fnName, fn as (...args: unknown[]) => unknown);
              }
            }
          }
        }

        cached = { pureDecls, fns };
        scopeSandboxCache.set(scopePath.node, cached);
      }

      if (cached.fns.size === 0) return;
      const cachedFns = cached.fns;

      scopePath.traverse({
        CallExpression: {
          exit(callPath: any) {
            if (evalMap.has(callPath.node)) return;
            const callee = callPath.node.callee;
            if (!t.isIdentifier(callee)) return;
            const fn = cachedFns.get(callee.name);
            if (!fn) return;

            const argValues: unknown[] = [];
            for (const arg of callPath.node.arguments) {
              const resolved = resolveNodeValue(arg, callPath.scope);
              if (resolved.ok) {
                argValues.push(resolved.value);
              } else {
                return;
              }
            }

            try {
              const result = fn(...argValues);
              if (isPrimitiveValue(result)) {
                evalMap.set(callPath.node, result);
                collapsedExprRoots.add(callPath.node);
                if (typeof result === 'string') {
                  decryptedStrings.push(result);
                  if (!countedCalls.has(callPath.node)) {
                    countedCalls.add(callPath.node);
                    metrics.stringsDecrypted++;
                  }
                } else {
                  if (!countedCalls.has(callPath.node)) {
                    countedCalls.add(callPath.node);
                    metrics.constantsFolded++;
                  }
                }
                passChanges++;
              }
            } catch {
              // Ignore intentional traps
            }
          }
        }
      });
    };

    traverse(ast, {
      Program(path: any) {
        evaluateScope(path);
      },
      BlockStatement(path: any) {
        evaluateScope(path);
      }
    });

    // Phase C: Read-Only Opaque Predicate & Dead Branch Measurement
    traverse(ast, {
      IfStatement: {
        exit(path: any) {
          if (countedBranches.has(path.node)) return;
          const testVal = resolveNodeValue(path.node.test, path.scope);
          if (!testVal.ok) return;
          const truthy = Boolean(testVal.value);
          countedBranches.add(path.node);
          metrics.deadBranchesPruned++;
          passChanges++;
          if (truthy) {
            deadSubtreeRoots.add(path.node.test);
            if (path.node.alternate) deadSubtreeRoots.add(path.node.alternate);
          } else {
            deadSubtreeRoots.add(path.node.test);
            deadSubtreeRoots.add(path.node.consequent);
          }
        }
      },
      ConditionalExpression: {
        exit(path: any) {
          if (countedBranches.has(path.node)) return;
          const testVal = resolveNodeValue(path.node.test, path.scope);
          if (!testVal.ok) return;
          const truthy = Boolean(testVal.value);
          countedBranches.add(path.node);
          metrics.deadBranchesPruned++;
          passChanges++;
          deadSubtreeRoots.add(path.node.test);
          deadSubtreeRoots.add(truthy ? path.node.alternate : path.node.consequent);
          const liveVal = resolveNodeValue(truthy ? path.node.consequent : path.node.alternate, path.scope);
          if (liveVal.ok && isPrimitiveValue(liveVal.value)) {
            evalMap.set(path.node, liveVal.value);
          }
        }
      }
    });

    if (passChanges === 0) break;
  }

  // Phase C2: Read-Only Dead Helper & AST Collapse Measurement
  const fileHadObfuscation =
    metrics.keysResolved > 0 ||
    metrics.constantsFolded > 0 ||
    metrics.stringsDecrypted > 0 ||
    metrics.proxiesInlined > 0 ||
    metrics.cffUnflattened > 0 ||
    metrics.packersUnpacked > 0;

  metrics.astCollapsePct = measureDeadHelpersAndCollapse(
    ast,
    originalNodeCount,
    fileHadObfuscation,
    metrics,
    deadSubtreeRoots,
    collapsedExprRoots
  );

  // Phase D: Structural Forensics on Read-Only AST
  const dispatchTableNames = new Set<string>();
  const dispatchInvokerNames = new Set<string>();

  traverse(ast, {
    VariableDeclarator(path: any) {
      if (t.isIdentifier(path.node.id)) {
        if (path.node.id.name.startsWith('__syferitDispatch_')) {
          dispatchTableNames.add(path.node.id.name);
        } else if (path.node.id.name.startsWith('__invoke_')) {
          dispatchInvokerNames.add(path.node.id.name);
        }
      }
    },
    FunctionDeclaration(path: any) {
      if (path.node.id && path.node.id.name.startsWith('__invoke_')) {
        dispatchInvokerNames.add(path.node.id.name);
      }
    },
    IfStatement(path: any) {
      if (!deadSubtreeRoots.has(path.node)) {
        metrics.linearControlFlowNodes++;
      }
    },
    WhileStatement(path: any) {
      if (!countedCff.has(path.node)) {
        metrics.linearControlFlowNodes++;
      }
    },
    ForStatement() {
      metrics.linearControlFlowNodes++;
    }
  });

  metrics.dispatchTablesDetected = dispatchTableNames.size;
  if (dispatchInvokerNames.size > 0 || dispatchTableNames.size > 0) {
    let realCallSites = 0;
    traverse(ast, {
      CallExpression(path: any) {
        if (t.isIdentifier(path.node.callee) && dispatchInvokerNames.has(path.node.callee.name)) {
          realCallSites++;
        }
      }
    });
    if (realCallSites === 0) {
      metrics.unwiredDispatchTables = Math.max(dispatchTableNames.size, dispatchInvokerNames.size);
    }
  }

  // Phase E: Transient Post-Analysis Redacted Leak Scan + AI & Crypto Signature Analysis
  const transientRecoveredText = [...decryptedStrings, ...unpackedTexts].join('\n');
  const crackedScan = scanForLeaks(transientRecoveredText, relPath, {
    stage: 'cracked',
    knownRawValues: rawScan.rawMatchedValues
  });

  const rawCodesSeen = new Set(crackedScan.findings.map(f => `${f.category}::${f.evidence ?? ''}`));
  const mergedFindings: AuditFinding[] = [...crackedScan.findings];
  for (const rf of rawScan.findings) {
    const key = `${rf.category}::${rf.evidence ?? ''}`;
    if (!rawCodesSeen.has(key)) {
      mergedFindings.push(rf);
    }
  }
  findings.length = 0;
  findings.push(...mergedFindings);

  const aiCrypto = scanCryptoAndClientTrust(`${code}\n${transientRecoveredText}`, relPath, {
    targetType: 'javascript'
  });
  findings.push(...aiCrypto.findings);
  metrics.cryptoSignatures = aiCrypto.cryptoSignatures;
  metrics.aiReconstructionRisk = aiCrypto.aiReconstructionRisk;
  metrics.secretsLeaked = rawScan.secretsCount + crackedScan.secretsCount + aiCrypto.newSecretsCount;
  metrics.patchableGates = rawScan.gatesCount + crackedScan.gatesCount;

  // Actionable defensive findings (never expose decrypted source or unredacted secrets)
  if (metrics.packersUnpacked > 0) {
    findings.push({
      id: 'JS_PACKER_UNPACKED',
      code: 'DYNAMIC_PACKER_UNPACKED',
      severity: 'HIGH',
      category: 'packer',
      file: relPath,
      title: `Dynamic \`eval\` / \`Function\` Packer Vulnerable to Unpacking (${metrics.packersUnpacked} layer(s))`,
      vector: 'Evaluated `eval`/`Function` loader expression statically in memory without preserving source.',
      remediation: 'Eliminate eval-based packing; it adds runtime overhead and unwraps cleanly before first execution.'
    });
  }

  if (metrics.zeroOffsetConstants > 0) {
    findings.push({
      id: 'JS_ZERO_OFFSET_CONSTANTS',
      code: 'PLAINTEXT_ZERO_OFFSET_CONSTANT',
      severity: 'CRITICAL',
      category: 'constant-folding',
      file: relPath,
      title: `Plaintext Constants Exposed via Zero-Offset Arithmetic (${metrics.zeroOffsetConstants}x)`,
      vector: 'Detected `CONST + ((state & mask) - expected)` where guard/seed proves `((state & mask) - expected) === 0`.',
      evidence: `${metrics.zeroOffsetConstants} plaintext integer literals exposed via zero-offset arithmetic.`,
      remediation: 'Remove CONST + (state - expected) offsets and bind literals to non-constant runtime expressions.'
    });
  }

  if (metrics.keysResolved > 0) {
    findings.push({
      id: 'JS_STATIC_KEY_SEED',
      code: 'STATIC_SEED_KEY_RECOVERY',
      severity: 'CRITICAL',
      category: 'key-recovery',
      file: relPath,
      title: `Runtime State Keys Evaluated Offline (${metrics.keysResolved} key(s))`,
      vector: 'Measured pure helper functions + static literal seed arguments in isolated VM with mocked timers (`performance.now() -> 0`).',
      evidence: `${metrics.keysResolved} key(s) resolvable -> ${metrics.constantsFolded} constants foldable, ${metrics.stringsDecrypted} strings decryptable, ${metrics.deadHelpersRemoved} dead helpers strippable.`,
      remediation: 'Bind state key derivation to un-foldable runtime inputs/execution order rather than static literal seeds.'
    });
  } else if (metrics.constantsFolded > 0 || metrics.stringsDecrypted > 0) {
    findings.push({
      id: 'JS_CONSTANT_FOLD_AND_STRINGS',
      code: 'STATIC_CONSTANT_AND_STRING_FOLDING',
      severity: 'HIGH',
      category: 'constant-folding',
      file: relPath,
      title: `Constants & Strings Vulnerable to Offline Folding (${metrics.constantsFolded} consts, ${metrics.stringsDecrypted} strings)`,
      vector: 'Automated AST constant folding + sandbox string-array/decoder evaluation.',
      remediation: 'Replace static decoders with runtime-entangled computation or compiled WASM enclaves.'
    });
  }

  if (metrics.proxiesInlined > 0) {
    findings.push({
      id: 'JS_PROXIES_INLINED',
      code: 'PROXY_OBJECTS_INLINED',
      severity: 'HIGH',
      category: 'constant-folding',
      file: relPath,
      title: `Proxy Wrapper Objects Inlinable (${metrics.proxiesInlined} site(s))`,
      vector: 'Detected immutable lookup/wrapper object literals whose literal properties and 1-return wrappers trivially inline.',
      remediation: 'Replace syntactic object-proxy indirection with real bytecode VM execution.'
    });
  }

  if (metrics.cffUnflattened > 0) {
    findings.push({
      id: 'JS_CFF_UNFLATTENED',
      code: 'SWITCH_CFF_UNFLATTENED',
      severity: 'HIGH',
      category: 'control-flow',
      file: relPath,
      title: `Switch Control-Flow Flattening Reversible (${metrics.cffUnflattened} dispatcher(s))`,
      vector: 'Detected static `"a|b|c".split("|")` state sequence whose original execution order is trivially recovered.',
      remediation: 'Compute state transitions dynamically inside a non-linear VM or state-dependent arithmetic dispatcher.'
    });
  } else if (/\.\s*split\s*\(\s*['"]\|['"]\s*\)/.test(code)) {
    findings.push({
      id: 'JS_STATIC_CFF_ORDER',
      code: 'TRIVIAL_SPLIT_PIPE_CFF',
      severity: 'HIGH',
      category: 'control-flow',
      file: relPath,
      title: 'Static Split-Pipe Switch Control Flow Detected',
      vector: 'Detected `"3|1|0|2".split("|")` state order string trivially unflattened by automated AST tools.',
      remediation: 'Compute state transitions dynamically inside an encrypted VM dispatcher.'
    });
  }

  if (metrics.deadBranchesPruned > 0 || metrics.opaquePredicatesDefeated > 0) {
    findings.push({
      id: 'JS_DEAD_BRANCHES',
      code: 'OPAQUE_PREDICATES_DEFEATED',
      severity: 'HIGH',
      category: 'opaque-predicate',
      file: relPath,
      title: `Opaque Predicates & Trap Branches Defeatable (${metrics.deadBranchesPruned} branches, ${metrics.opaquePredicatesDefeated} predicates)`,
      vector: 'Guard invariant propagation + 16-vector bit-vector proving.',
      remediation: 'Use genuine runtime-dependent branch conditions instead of invariant predicates.'
    });
  }

  if (metrics.unwiredDispatchTables > 0) {
    findings.push({
      id: 'JS_UNWIRED_DISPATCH',
      code: 'UNWIRED_DISPATCH_TABLE',
      severity: 'HIGH',
      category: 'dead-guard',
      file: relPath,
      title: `Unwired Dynamic Dispatch Tables (${metrics.unwiredDispatchTables} table(s) unused at call sites)`,
      vector: 'AST cross-reference check shows dispatch table declared with zero call-site invocations.',
      remediation: 'Rewrite internal function CallExpressions through the dispatch table with masked runtime indices.'
    });
  }

  if (metrics.astCollapsePct >= 20) {
    const collapsedNodesApprox = Math.round((originalNodeCount * metrics.astCollapsePct) / 100);
    findings.push({
      id: 'JS_AST_COLLAPSE',
      code: 'HIGH_AST_COLLAPSE_RATIO',
      severity: metrics.astCollapsePct >= 45 ? 'HIGH' : 'MEDIUM',
      category: 'control-flow',
      file: relPath,
      title: `AST Collapsible by ${metrics.astCollapsePct}% (~${collapsedNodesApprox} of ${originalNodeCount} nodes)`,
      vector: 'Multi-pass constant folding + pure call evaluation + dead-helper measurement.',
      evidence: `${metrics.linearControlFlowNodes} readable linear control-flow statements remain exposed.`,
      remediation: 'Virtualize expressions and control-flow transitions rather than only masking literal numbers.'
    });
  }

  if (metrics.fingerprintsFound.length > 0) {
    findings.push({
      id: 'JS_FINGERPRINTS',
      code: 'OBFUSCATOR_FINGERPRINTS_EXPOSED',
      severity: 'LOW',
      category: 'fingerprint',
      file: relPath,
      title: `Obfuscator Signatures Detectable (${metrics.fingerprintsFound.length})`,
      vector: 'Signature regex scan on bundled identifiers and magic constants.',
      evidence: metrics.fingerprintsFound.slice(0, 6).join(', '),
      remediation: 'Use --stealth to remove default attribution watermarks or --watermark "<notice>" to embed your own tamper-proof notice.'
    });
  }

  if (
    metrics.keysResolved === 0 &&
    metrics.constantsFolded === 0 &&
    metrics.stringsDecrypted === 0 &&
    metrics.mbaCollapsed === 0 &&
    metrics.deadBranchesPruned === 0 &&
    metrics.proxiesInlined === 0 &&
    metrics.cffUnflattened === 0
  ) {
    let readableStrings = 0;
    traverse(ast, {
      StringLiteral(path: any) {
        const val = path.node.value;
        if (val === 'use strict' || val.length < 8) return;
        const p = path.parent;
        if (t.isImportDeclaration(p)) return;
        if (t.isCallExpression(p) && t.isIdentifier(p.callee, { name: 'require' })) return;
        if (/\s|[A-Z]{2,}|[a-z]{4,}/.test(val)) readableStrings++;
      }
    });
    const bitwiseHits = (code.match(/>>>|\^|Math\.imul/g) ?? []).length;
    const hasSwitchOrVmDispatch = /switch\s*\([^)]+\)\s*\{/.test(code) && bitwiseHits >= 4;
    const hasRnsOrHeavyBitwise = /%\s*(?:251|241|239|233|229|227|223|211|199|197)/.test(code) && bitwiseHits >= 6;
    const hasBitwiseOrVmTransform =
      (bitwiseHits >= 3 && metrics.linearControlFlowNodes <= 6) ||
      hasSwitchOrVmDispatch ||
      hasRnsOrHeavyBitwise;
    if (readableStrings >= 3 && !hasBitwiseOrVmTransform) {
      findings.push({
        id: 'JS_UNPROTECTED_PLAINTEXT',
        code: 'UNPROTECTED_PLAINTEXT_LOGIC',
        severity: 'HIGH',
        category: 'control-flow',
        file: relPath,
        title: `Unprotected Plaintext JavaScript (${readableStrings} readable strings, ${metrics.linearControlFlowNodes} plain branches)`,
        vector: 'Source/bundle contains plaintext control flow and readable string literals with zero obfuscation.',
        remediation: 'Harden production scripts with Syferit or move sensitive verification logic into entangled WASM.'
      });
    }
  }

  const scored = scoreFileReport('javascript', metrics, findings);
  return {
    filePath,
    relPath,
    targetType: 'javascript',
    bytes: Buffer.byteLength(code, 'utf-8'),
    score: scored.score,
    verdict: scored.verdict,
    estimatedBreakTime: scored.estimatedBreakTime,
    durationMs: Date.now() - t0,
    metrics,
    findings
  };
}
