import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AttackMetrics, AuditFinding } from '../types.js';

export type PolyglotLang =
  | 'python'
  | 'c'
  | 'cpp'
  | 'rust'
  | 'csharp'
  | 'java'
  | 'kotlin'
  | 'swift'
  | 'dart';

const EXT_TO_LANG: Record<string, PolyglotLang> = {
  '.py': 'python',
  '.c': 'c',
  '.m': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.mm': 'cpp',
  '.rs': 'rust',
  '.cs': 'csharp',
  '.java': 'java',
  '.kt': 'kotlin',
  '.swift': 'swift',
  '.dart': 'dart'
};

const GRAMMAR_WASM_NAME: Record<PolyglotLang, string> = {
  python: 'python',
  c: 'c',
  cpp: 'cpp',
  rust: 'rust',
  csharp: 'c_sharp',
  java: 'java',
  kotlin: 'kotlin',
  swift: 'swift',
  dart: 'dart'
};

const ALL_POLYGLOT_LANGS: readonly PolyglotLang[] = [
  'python',
  'c',
  'cpp',
  'rust',
  'csharp',
  'java',
  'kotlin',
  'swift',
  'dart'
];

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

let initPromise: Promise<void> | null = null;
let sharedParser: any = null;
let sharedLanguageLoader: any = null;
let grammarOutDir: string | null = null;
let loadedLanguages = new Map<PolyglotLang, any>();

export function extToPolyglotLang(ext: string): PolyglotLang | null {
  return EXT_TO_LANG[ext.toLowerCase()] ?? null;
}

export function isTreeSitterReady(lang?: PolyglotLang): boolean {
  if (!sharedParser) return false;
  if (lang) return loadedLanguages.has(lang);
  return loadedLanguages.size > 0;
}

export async function initTreeSitter(langs?: PolyglotLang[]): Promise<PolyglotLang[]> {
  const requested = langs && langs.length > 0 ? langs : ALL_POLYGLOT_LANGS;

  if (!initPromise) {
    initPromise = (async () => {
      try {
        const require = createRequire(import.meta.url);
        const ParserCtor = require('web-tree-sitter');
        const tsPkgDir = path.dirname(require.resolve('web-tree-sitter/package.json'));
        const tsWasmPath = path.join(tsPkgDir, 'tree-sitter.wasm');
        await ParserCtor.init({
          locateFile: () => tsWasmPath
        });
        sharedParser = new ParserCtor();
        sharedLanguageLoader = ParserCtor.Language;
        const wasmsPkgDir = path.dirname(require.resolve('tree-sitter-wasms/package.json'));
        grammarOutDir = path.join(wasmsPkgDir, 'out');
      } catch {
        sharedParser = null;
        sharedLanguageLoader = null;
        grammarOutDir = null;
      }
    })();
  }

  await initPromise;
  if (sharedParser && sharedLanguageLoader && grammarOutDir) {
    for (const lang of requested) {
      if (loadedLanguages.has(lang)) continue;
      const wasmFile = path.join(grammarOutDir, `tree-sitter-${GRAMMAR_WASM_NAME[lang]}.wasm`);
      if (!fs.existsSync(wasmFile)) continue;
      try {
        const loaded = await sharedLanguageLoader.load(wasmFile);
        loadedLanguages.set(lang, loaded);
      } catch {
        // Gracefully skip any grammar whose ABI mismatches this runtime
      }
    }
  }

  return requested.filter(l => loadedLanguages.has(l));
}

export function parsePolyglotAst(code: string, lang: PolyglotLang): any | null {
  if (!sharedParser || !loadedLanguages.has(lang)) return null;
  try {
    sharedParser.setLanguage(loadedLanguages.get(lang));
    return sharedParser.parse(code);
  } catch {
    return null;
  }
}

const WRAPPER_NODE_TYPES = new Set([
  'parenthesized_expression',
  'condition',
  'condition_clause'
]);

const INT_LITERAL_NODE_TYPES = new Set([
  'integer',
  'number_literal',
  'integer_literal',
  'decimal_integer_literal',
  'hex_integer_literal',
  'hex_literal',
  'octal_integer_literal',
  'binary_integer_literal'
]);

const IDENTIFIER_NODE_TYPES = new Set([
  'identifier',
  'simple_identifier'
]);

const STRING_NODE_TYPES = new Set([
  'string',
  'string_literal',
  'line_string_literal',
  'multi_line_string_literal'
]);

const FUNCTION_NODE_TYPES = new Set([
  'function_definition',
  'function_item',
  'method_declaration',
  'function_declaration',
  'constructor_declaration'
]);

const CONTROL_FLOW_NODE_TYPES = new Set([
  'if_statement',
  'if_expression',
  'while_statement',
  'while_expression',
  'for_statement',
  'for_expression',
  'for_in_statement',
  'enhanced_for_statement',
  'switch_statement',
  'switch_expression',
  'when_expression',
  'match_expression'
]);

const BINARY_NODE_TYPES = new Set([
  'binary_expression',
  'binary_operator',
  'comparison_operator',
  'boolean_operator',
  'additive_expression',
  'multiplicative_expression',
  'equality_expression',
  'comparison_expression',
  'infix_expression',
  'bitwise_operation',
  'shift_expression',
  'relational_expression',
  'bitwise_and_expression',
  'bitwise_xor_expression',
  'bitwise_or_expression'
]);

const UNARY_NODE_TYPES = new Set([
  'unary_expression',
  'unary_operator',
  'prefix_expression'
]);

const INFIX_OP_MAP: Record<string, string> = {
  xor: '^',
  and: '&',
  or: '|',
  shl: '<<',
  shr: '>>',
  ushr: '>>>'
};

function unwrapNode(node: any): any {
  let cur = node;
  while (cur) {
    if (WRAPPER_NODE_TYPES.has(cur.type) && cur.namedChildCount === 1) {
      cur = cur.namedChild(0);
      continue;
    }
    if (cur.type === 'tuple_expression' && cur.namedChildCount === 1) {
      cur = cur.namedChild(0);
      continue;
    }
    if (cur.type === 'equals_value_clause' && cur.namedChildCount === 1) {
      cur = cur.namedChild(0);
      continue;
    }
    if (cur.type === 'expression_statement' && cur.namedChildCount === 1) {
      cur = cur.namedChild(0);
      continue;
    }
    break;
  }
  return cur;
}

function parseIntLiteralNode(rawInput: any): number | null {
  const node = unwrapNode(rawInput);
  if (!node || !INT_LITERAL_NODE_TYPES.has(node.type)) return null;
  let txt = String(node.text ?? '').trim().replace(/_/g, '');
  if (!txt || txt.includes('.')) return null;

  if (/^0[xX][0-9a-fA-F]+(?:[uUlL]{0,3}|[iIuU](?:8|16|32|64))?$/.test(txt)) {
    const clean = txt.replace(/^0[xX]([0-9a-fA-F]+).*$/, '$1');
    const val = Number.parseInt(clean, 16);
    return Number.isFinite(val) ? (val | 0) : null;
  }
  if (/^0[bB][01]+(?:[uUlL]{0,3}|[iIuU](?:8|16|32|64))?$/.test(txt)) {
    const clean = txt.replace(/^0[bB]([01]+).*$/, '$1');
    const val = Number.parseInt(clean, 2);
    return Number.isFinite(val) ? (val | 0) : null;
  }
  if (/^\d+(?:[uUlL]{0,3}|[iIuU](?:8|16|32|64))?$/.test(txt)) {
    const clean = txt.replace(/^(\d+).*$/, '$1');
    const val = Number.parseInt(clean, 10);
    return Number.isFinite(val) ? (val | 0) : null;
  }
  return null;
}

function extractBinaryParts(rawNode: any): { left: any; op: string; right: any } | null {
  const node = unwrapNode(rawNode);
  if (!node || !BINARY_NODE_TYPES.has(node.type)) return null;

  if (node.type === 'infix_expression' && node.namedChildCount >= 3) {
    const left = node.namedChild(0);
    const opNode = node.namedChild(1);
    const right = node.namedChild(2);
    const mapped = INFIX_OP_MAP[String(opNode?.text ?? '').trim()];
    if (left && right && mapped) {
      return { left, op: mapped, right };
    }
    return null;
  }

  if (node.namedChildCount !== 2) return null;
  const left = node.namedChild(0);
  const right = node.namedChild(1);
  if (!left || !right) return null;

  let opText = '';
  for (let i = 0; i < node.childCount; i++) {
    const ch = node.child(i);
    if (!ch || ch.id === left.id || ch.id === right.id) continue;
    if (ch.startIndex >= left.endIndex && ch.endIndex <= right.startIndex) {
      opText = String(ch.text ?? '').trim();
      if (opText) break;
    }
  }
  if (!opText) return null;
  if (opText in INFIX_OP_MAP) {
    opText = INFIX_OP_MAP[opText]!;
  }
  return { left, op: opText, right };
}

function extractUnaryParts(rawNode: any): { op: string; arg: any } | null {
  const node = unwrapNode(rawNode);
  if (!node || !UNARY_NODE_TYPES.has(node.type)) return null;
  if (node.namedChildCount !== 1) return null;
  const arg = node.namedChild(0);
  if (!arg) return null;
  let opText = '';
  for (let i = 0; i < node.childCount; i++) {
    const ch = node.child(i);
    if (!ch || ch.id === arg.id) continue;
    if (ch.endIndex <= arg.startIndex) {
      opText = String(ch.text ?? '').trim();
      if (opText) break;
    }
  }
  if (!opText || !['-', '+', '~', '!'].includes(opText)) return null;
  return { op: opText, arg };
}

function evalInt32Binary(op: string, l: number, r: number): number | null {
  switch (op) {
    case '+': return (l + r) | 0;
    case '-': return (l - r) | 0;
    case '*': return Math.imul(l, r);
    case '/':
    case '//': return r === 0 ? null : ((l | 0) / (r | 0)) | 0;
    case '%': return r === 0 ? null : ((l | 0) % (r | 0)) | 0;
    case '**': {
      if (r < 0 || r > 16) return null;
      return (l ** r) | 0;
    }
    case '&': return l & r;
    case '|': return l | r;
    case '^': return l ^ r;
    case '<<': return l << (r & 31);
    case '>>': return l >> (r & 31);
    case '>>>': return (l >>> (r & 31)) | 0;
    case '==': return (l | 0) === (r | 0) ? 1 : 0;
    case '!=': return (l | 0) !== (r | 0) ? 1 : 0;
    case '<': return (l | 0) < (r | 0) ? 1 : 0;
    case '<=': return (l | 0) <= (r | 0) ? 1 : 0;
    case '>': return (l | 0) > (r | 0) ? 1 : 0;
    case '>=': return (l | 0) >= (r | 0) ? 1 : 0;
    default: return null;
  }
}

function getExprStatsTs(
  rawNode: any,
  constVars: Map<string, number>,
  limit = 60
): { count: number; depth: number; hasArith: boolean; hasBitwise: boolean; idRefs: number; hasPower: boolean } {
  let count = 0;
  let hasArith = false;
  let hasBitwise = false;
  let idRefs = 0;
  let hasPower = false;

  const walk = (n: any): number => {
    const u = unwrapNode(n);
    if (!u) return 0;
    count++;
    if (count > limit) return 1;
    if (IDENTIFIER_NODE_TYPES.has(u.type)) {
      if (!constVars.has(u.text)) idRefs++;
      return 0;
    }
    if (INT_LITERAL_NODE_TYPES.has(u.type)) {
      return 0;
    }
    const un = extractUnaryParts(u);
    if (un) {
      if (un.op === '~') hasBitwise = true;
      if (un.op === '-') hasArith = true;
      return 1 + walk(un.arg);
    }
    const bin = extractBinaryParts(u);
    if (bin) {
      if (bin.op === '**') hasPower = true;
      if (bin.op === '+' || bin.op === '-' || bin.op === '*') hasArith = true;
      if (['&', '|', '^', '<<', '>>', '>>>'].includes(bin.op)) hasBitwise = true;
      return 1 + Math.max(walk(bin.left), walk(bin.right));
    }
    return 1;
  };

  const depth = walk(rawNode);
  return { count, depth, hasArith, hasBitwise, idRefs, hasPower };
}

function matchPolyglotBitVector(
  rawNode: any,
  constVars: Map<string, number>,
  maxVars = 2
): { vars: string[]; evalAt: (a: number, b: number) => number | null } | null {
  let nodeCount = 0;
  let valid = true;
  const vars: string[] = [];

  const compile = (n: any): ((a: number, b: number) => number | null) | null => {
    const u = unwrapNode(n);
    if (!u) {
      valid = false;
      return null;
    }
    nodeCount++;
    if (nodeCount > 45) {
      valid = false;
      return null;
    }
    const intVal = parseIntLiteralNode(u);
    if (intVal !== null) {
      return () => intVal;
    }
    if (IDENTIFIER_NODE_TYPES.has(u.type)) {
      const name = String(u.text ?? '');
      if (constVars.has(name)) {
        const cv = constVars.get(name)!;
        return () => cv;
      }
      let idx = vars.indexOf(name);
      if (idx === -1) {
        if (vars.length >= maxVars) {
          valid = false;
          return null;
        }
        idx = vars.length;
        vars.push(name);
      }
      const capturedIdx = idx;
      return (a, b) => (capturedIdx === 0 ? a : b);
    }
    const un = extractUnaryParts(u);
    if (un) {
      const inner = compile(un.arg);
      if (!inner || !valid) return null;
      if (un.op === '~') return (a, b) => { const v = inner(a, b); return v === null ? null : ~v; };
      if (un.op === '-') return (a, b) => { const v = inner(a, b); return v === null ? null : (-v) | 0; };
      if (un.op === '+') return inner;
      if (un.op === '!') return (a, b) => { const v = inner(a, b); return v === null ? null : v === 0 ? 1 : 0; };
      valid = false;
      return null;
    }
    const bin = extractBinaryParts(u);
    if (bin) {
      const l = compile(bin.left);
      const r = compile(bin.right);
      if (!l || !r || !valid) return null;
      return (a, b) => {
        const lv = l(a, b);
        const rv = r(a, b);
        if (lv === null || rv === null) return null;
        return evalInt32Binary(bin.op, lv, rv);
      };
    }
    valid = false;
    return null;
  };

  const compiled = compile(rawNode);
  if (!valid || !compiled || vars.length === 0) return null;
  return { vars, evalAt: compiled };
}

function probePolyglotMbaOrConstant(
  rawNode: any,
  constVars: Map<string, number>
): { kind: 'const'; value: number } | { kind: 'mba'; op: string } | null {
  const bin = extractBinaryParts(rawNode);
  if (!bin) return null;

  const stats = getExprStatsTs(rawNode, constVars);
  if (stats.depth < 2 || stats.count < 5) return null;

  const isComparison = ['==', '!=', '<', '<=', '>', '>='].includes(bin.op);
  if (isComparison && stats.idRefs < 2 && !stats.hasPower) {
    return null;
  }

  const compiled = matchPolyglotBitVector(rawNode, constVars, 2);
  if (!compiled) return null;

  const outputs: number[] = [];
  for (const [va, vb] of TEST_VECTORS) {
    const out = compiled.evalAt(va, vb);
    if (out === null) return null;
    outputs.push(out);
  }

  const first = outputs[0]!;
  if (outputs.every(v => v === first)) {
    return { kind: 'const', value: first };
  }

  if (compiled.vars.length !== 2 || !stats.hasArith || !stats.hasBitwise || stats.count < 7) {
    return null;
  }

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
      return { kind: 'mba', op: cand.op };
    }
  }

  return null;
}

function extractVarInitParts(node: any): { varName: string; initNode: any } | null {
  if (!node) return null;

  if (node.type === 'assignment' && node.namedChildCount >= 2) {
    const left = unwrapNode(node.namedChild(0));
    const right = unwrapNode(node.namedChild(node.namedChildCount - 1));
    if (left && IDENTIFIER_NODE_TYPES.has(left.type) && right) {
      return { varName: left.text, initNode: right };
    }
    return null;
  }

  if (node.type === 'init_declarator') {
    const decl = node.childForFieldName('declarator') ?? node.namedChild(0);
    const val = node.childForFieldName('value') ?? node.namedChild(node.namedChildCount - 1);
    const uDecl = unwrapNode(decl);
    if (uDecl && IDENTIFIER_NODE_TYPES.has(uDecl.type) && val && val !== decl) {
      return { varName: uDecl.text, initNode: val };
    }
    return null;
  }

  if (node.type === 'let_declaration') {
    const pat = node.childForFieldName('pattern');
    const val = node.childForFieldName('value');
    const uPat = unwrapNode(pat);
    if (uPat && IDENTIFIER_NODE_TYPES.has(uPat.type) && val) {
      return { varName: uPat.text, initNode: val };
    }
    return null;
  }

  if (node.type === 'variable_declarator') {
    const nameNode = node.childForFieldName('name') ?? node.namedChild(0);
    let valNode = node.childForFieldName('value');
    if (!valNode && node.namedChildCount >= 2) {
      const candidate = node.namedChild(node.namedChildCount - 1);
      valNode = unwrapNode(candidate);
    }
    const uName = unwrapNode(nameNode);
    if (uName && IDENTIFIER_NODE_TYPES.has(uName.type) && valNode && valNode !== nameNode) {
      return { varName: uName.text, initNode: valNode };
    }
    return null;
  }

  if (node.type === 'property_declaration' && node.namedChildCount >= 2) {
    let varName: string | null = null;
    for (let i = 0; i < node.namedChildCount - 1; i++) {
      const c = node.namedChild(i);
      if (!c) continue;
      if (IDENTIFIER_NODE_TYPES.has(c.type)) {
        varName = c.text;
        break;
      }
      if ((c.type === 'variable_declaration' || c.type === 'pattern') && c.namedChildCount >= 1) {
        const inner = c.namedChild(0);
        if (inner && IDENTIFIER_NODE_TYPES.has(inner.type)) {
          varName = inner.text;
          break;
        }
      }
    }
    const initNode = node.namedChild(node.namedChildCount - 1);
    if (varName && initNode) {
      return { varName, initNode };
    }
  }

  return null;
}

function countSubtreeTsNodes(node: any): number {
  if (!node) return 0;
  let c = 1;
  for (let i = 0; i < node.namedChildCount; i++) {
    c += countSubtreeTsNodes(node.namedChild(i));
  }
  return c;
}

const KEY_LIKE_VAR_REGEX = /^(?:_?[a-z0-9_]*(?:key|seed|state|mask|hash|salt|token|cipher|digest|nonce)\w*|_k\d*|k\d+)$/i;

export function analyzePolyglotAst(
  code: string,
  lang: PolyglotLang,
  relPath: string,
  metrics: AttackMetrics,
  findings: AuditFinding[]
): { usedTreeSitter: boolean; functionCount: number; stringLiteralCount: number } {
  const tree = parsePolyglotAst(code, lang);
  if (!tree) {
    return { usedTreeSitter: false, functionCount: 0, stringLiteralCount: 0 };
  }

  let totalNodes = 0;
  let functionCount = 0;
  let stringLiteralCount = 0;
  let collapsedNodes = 0;
  const evalMap = new Map<string, number>();
  const collapsedKeys = new Set<string>();
  const nodeKey = (n: any): string => `${n.startIndex}:${n.endIndex}`;

  try {
    const scopeStack: Array<Map<string, number>> = [new Map<string, number>()];
    const activeConstVars = (): Map<string, number> => scopeStack[scopeStack.length - 1]!;

    const evalExprNode = (rawNode: any): number | null => {
      const node = unwrapNode(rawNode);
      if (!node) return null;
      const k = nodeKey(node);
      if (evalMap.has(k)) return evalMap.get(k)!;

      const lit = parseIntLiteralNode(node);
      if (lit !== null) return lit;

      if (IDENTIFIER_NODE_TYPES.has(node.type)) {
        for (let s = scopeStack.length - 1; s >= 0; s--) {
          if (scopeStack[s]!.has(node.text)) {
            return scopeStack[s]!.get(node.text)!;
          }
        }
        return null;
      }

      const un = extractUnaryParts(node);
      if (un) {
        const av = evalExprNode(un.arg);
        if (av !== null) {
          let out: number | null = null;
          if (un.op === '-') out = (-av) | 0;
          else if (un.op === '+') out = av | 0;
          else if (un.op === '~') out = ~av;
          else if (un.op === '!') out = av === 0 ? 1 : 0;
          if (out !== null) {
            evalMap.set(k, out);
            metrics.constantsFolded++;
            collapsedNodes += Math.max(0, countSubtreeTsNodes(node) - 1);
            collapsedKeys.add(k);
            return out;
          }
        }
      }

      const bin = extractBinaryParts(node);
      if (bin) {
        const lv = evalExprNode(bin.left);
        const rv = evalExprNode(bin.right);

        // Self-canceling tautology (x - x, x ^ x, x | x, x & x)
        const uLeft = unwrapNode(bin.left);
        const uRight = unwrapNode(bin.right);
        if (
          uLeft &&
          uRight &&
          uLeft.text.replace(/\s+/g, '') === uRight.text.replace(/\s+/g, '') &&
          uLeft.text.trim().length > 0 &&
          (bin.op === '-' || bin.op === '^' || bin.op === '|' || bin.op === '&')
        ) {
          metrics.tautologiesEliminated++;
          if (bin.op === '-' || bin.op === '^') {
            evalMap.set(k, 0);
            if (!collapsedKeys.has(k)) {
              collapsedKeys.add(k);
              collapsedNodes += Math.max(0, countSubtreeTsNodes(node) - 1);
            }
            return 0;
          }
        }

        if (lv !== null && rv !== null) {
          const out = evalInt32Binary(bin.op, lv, rv);
          if (out !== null) {
            evalMap.set(k, out);
            metrics.constantsFolded++;
            if (!collapsedKeys.has(k)) {
              collapsedKeys.add(k);
              collapsedNodes += Math.max(0, countSubtreeTsNodes(node) - 1);
            }
            return out;
          }
        }

        // Only probe top/root MBA/predicate nodes whose parent did not already collapse them
        const mergedVars = new Map<string, number>();
        for (const scope of scopeStack) {
          for (const [vn, vv] of scope) mergedVars.set(vn, vv);
        }
        const probed = probePolyglotMbaOrConstant(node, mergedVars);
        if (probed) {
          if (probed.kind === 'const') {
            evalMap.set(k, probed.value);
            metrics.opaquePredicatesDefeated++;
            if (!collapsedKeys.has(k)) {
              collapsedKeys.add(k);
              collapsedNodes += Math.max(0, countSubtreeTsNodes(node) - 1);
            }
            return probed.value;
          } else {
            metrics.mbaCollapsed++;
            if (!collapsedKeys.has(k)) {
              collapsedKeys.add(k);
              collapsedNodes += Math.max(0, countSubtreeTsNodes(node) - 1);
            }
          }
        }
      }

      return null;
    };

    const visit = (node: any) => {
      if (!node) return;
      totalNodes++;

      if (STRING_NODE_TYPES.has(node.type)) {
        if (String(node.text ?? '').length >= 10) {
          stringLiteralCount++;
        }
        return;
      }

      if (FUNCTION_NODE_TYPES.has(node.type)) {
        functionCount++;
        scopeStack.push(new Map<string, number>());
        for (let i = 0; i < node.namedChildCount; i++) {
          visit(node.namedChild(i));
        }
        scopeStack.pop();
        return;
      }

      if (CONTROL_FLOW_NODE_TYPES.has(node.type)) {
        metrics.linearControlFlowNodes++;
      }

      // Check variable declarations / assignments
      const varInit = extractVarInitParts(node);
      if (varInit) {
        // Count children first for stats, evaluate RHS once
        const initVal = evalExprNode(varInit.initNode);
        if (initVal !== null) {
          activeConstVars().set(varInit.varName, initVal);
          if (KEY_LIKE_VAR_REGEX.test(varInit.varName)) {
            metrics.keysResolved++;
          }
        } else {
          // Mutation / non-constant assignment invalidates prior constant tracking
          activeConstVars().delete(varInit.varName);
        }
      }

      // Check if_statement / if_expression condition for dead branch pruning
      if (node.type === 'if_statement' || node.type === 'if_expression') {
        const condNode = node.childForFieldName('condition') ?? node.namedChild(0);
        if (condNode) {
          const condVal = evalExprNode(condNode);
          if (condVal !== null) {
            metrics.deadBranchesPruned++;
            const bodyCount = Math.max(2, Math.floor(countSubtreeTsNodes(node) * 0.4));
            collapsedNodes += bodyCount;
          }
        }
      }

      // Evaluate standalone top binary/unary expression nodes so MBA & folded expressions aren't missed
      if (BINARY_NODE_TYPES.has(node.type) || UNARY_NODE_TYPES.has(node.type)) {
        const k = nodeKey(node);
        if (!evalMap.has(k) && !collapsedKeys.has(k)) {
          evalExprNode(node);
        }
      }

      for (let i = 0; i < node.namedChildCount; i++) {
        visit(node.namedChild(i));
      }
    };

    visit(tree.rootNode);
  } finally {
    tree.delete();
  }

  metrics.astCollapsePct = Math.max(0, Math.min(95, Math.round((collapsedNodes / Math.max(1, totalNodes)) * 100)));

  if (metrics.keysResolved > 0) {
    findings.push({
      id: 'POLY_STATIC_KEY_FOLD',
      code: 'STATIC_POLYGLOT_KEY_FOLDED',
      severity: 'CRITICAL',
      category: 'key-recovery',
      file: relPath,
      title: `Tree-sitter AST Folded ${metrics.keysResolved} Static Key/Seed Variable(s) (${lang})`,
      vector: 'Parsed native syntax tree and propagated constant integer/hex/bitwise expressions offline.',
      evidence: `${metrics.keysResolved} static key(s), ${metrics.constantsFolded} constant expression(s) resolved.`,
      remediation: 'Derive runtime state keys from dynamic execution invariants / volatile barriers rather than static constants.'
    });
  } else if (metrics.constantsFolded > 0) {
    findings.push({
      id: 'POLY_CONST_FOLD',
      code: 'POLYGLOT_CONSTANTS_FOLDED',
      severity: 'HIGH',
      category: 'constant-folding',
      file: relPath,
      title: `Tree-sitter AST Folded ${metrics.constantsFolded} Constant Expression(s) (${lang})`,
      vector: 'AST constant propagation evaluated static numeric and bitwise expressions.',
      remediation: 'Bind sensitive constants to runtime-entangled state rather than foldable literals.'
    });
  }

  if (metrics.mbaCollapsed > 0) {
    findings.push({
      id: 'POLY_MBA_COLLAPSED',
      code: 'POLYGLOT_MBA_COLLAPSED',
      severity: 'HIGH',
      category: 'mba-collapse',
      file: relPath,
      title: `Tree-sitter Prover Simplified ${metrics.mbaCollapsed} Textbook MBA Identity(ies) (${lang})`,
      vector: '16-vector bit-vector equivalence probing collapsed expanded Boolean-Arithmetic trees back to standard ops.',
      remediation: 'Use nested polymorphic MBA mixed with runtime-derived volatile keys.'
    });
  }

  if (metrics.opaquePredicatesDefeated > 0 || metrics.deadBranchesPruned > 0) {
    findings.push({
      id: 'POLY_OPAQUE_PREDICATES',
      code: 'POLYGLOT_OPAQUE_PREDICATES_DEFEATED',
      severity: 'HIGH',
      category: 'opaque-predicate',
      file: relPath,
      title: `Tree-sitter Defeated ${metrics.opaquePredicatesDefeated} Invariant Predicate(s) (${metrics.deadBranchesPruned} dead branch(es))`,
      vector: 'Bit-vector equivalence probing proved branch conditions invariant across all test vectors.',
      remediation: 'Couple conditional guards to genuine runtime data flow and volatile digests.'
    });
  }

  if (metrics.astCollapsePct >= 20) {
    findings.push({
      id: 'POLY_AST_COLLAPSE',
      code: 'HIGH_POLYGLOT_AST_COLLAPSE',
      severity: metrics.astCollapsePct >= 45 ? 'HIGH' : 'MEDIUM',
      category: 'control-flow',
      file: relPath,
      title: `Polyglot AST Collapsible by ${metrics.astCollapsePct}% (${lang})`,
      vector: 'AST constant folding + MBA collapse + dead branch pruning.',
      evidence: `${metrics.linearControlFlowNodes} readable linear control-flow nodes intact.`,
      remediation: 'Virtualize inside-function control flow and entangle key derivation at the AST level.'
    });
  }

  return { usedTreeSitter: true, functionCount, stringLiteralCount };
}
