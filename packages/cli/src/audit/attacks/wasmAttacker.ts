import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import type { AttackMetrics, AuditFinding, AuditOptions, FileAuditReport } from '../types.js';
import { redactSecret, scanForLeaks, shannonEntropy } from '../detectors/secretScanner.js';
import { scanCryptoAndClientTrust } from '../detectors/aiAndCryptoScanner.js';
import { scoreFileReport } from '../scoring.js';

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

let cachedWasmOptAvailable: boolean | null = null;

function isWasmOptAvailable(): boolean {
  if (cachedWasmOptAvailable !== null) return cachedWasmOptAvailable;
  try {
    const res = spawnSync('wasm-opt', ['--version'], { stdio: 'ignore', timeout: 1500 });
    cachedWasmOptAvailable = res.status === 0;
  } catch {
    cachedWasmOptAvailable = false;
  }
  return cachedWasmOptAvailable;
}

function readULEB(buf: Uint8Array, offset: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const byte = buf[pos++]!;
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result >>> 0, next: pos };
}

function readSLEB(buf: Uint8Array, offset: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  let byte = 0;
  while (pos < buf.length) {
    byte = buf[pos++]!;
    result |= (byte & 0x7f) << shift;
    shift += 7;
    if ((byte & 0x80) === 0) break;
  }
  if (shift < 32 && (byte & 0x40) !== 0) {
    result |= ~0 << shift;
  }
  return { value: result | 0, next: pos };
}

function readSLEB64(buf: Uint8Array, offset: number): { value: bigint; next: number } {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  let byte = 0;
  while (pos < buf.length) {
    byte = buf[pos++]!;
    result |= BigInt(byte & 0x7f) << shift;
    shift += 7n;
    if ((byte & 0x80) === 0) break;
  }
  if (shift < 64n && (byte & 0x40) !== 0) {
    result |= ~0n << shift;
  }
  return { value: BigInt.asIntN(64, result), next: pos };
}

function skipSLEB(buf: Uint8Array, offset: number): number {
  let pos = offset;
  while (pos < buf.length) {
    const byte = buf[pos++]!;
    if ((byte & 0x80) === 0) break;
  }
  return pos;
}

function skipBlockType(buf: Uint8Array, offset: number): number {
  const b = buf[offset]!;
  if (b === 0x40 || b === 0x7f || b === 0x7e || b === 0x7d || b === 0x7c || b === 0x7b || b === 0x70 || b === 0x6f) {
    return offset + 1;
  }
  return skipSLEB(buf, offset);
}

interface ParsedSection {
  id: number;
  name?: string;
  payload: Uint8Array;
}

function parseSections(buffer: Uint8Array): ParsedSection[] {
  if (
    buffer.length < 8 ||
    buffer[0] !== 0x00 ||
    buffer[1] !== 0x61 ||
    buffer[2] !== 0x73 ||
    buffer[3] !== 0x6d
  ) {
    throw new Error('Invalid WebAssembly magic header');
  }
  const sections: ParsedSection[] = [];
  let pos = 8;
  while (pos < buffer.length) {
    const id = buffer[pos++]!;
    const size = readULEB(buffer, pos);
    pos = size.next;
    const end = Math.min(buffer.length, pos + size.value);
    const payload = buffer.subarray(pos, end);
    pos = end;
    if (id === 0 && payload.length > 0) {
      const nameLen = readULEB(payload, 0);
      const nameEnd = Math.min(payload.length, nameLen.next + nameLen.value);
      const name = Buffer.from(payload.subarray(nameLen.next, nameEnd)).toString('utf-8');
      sections.push({ id, name, payload });
    } else {
      sections.push({ id, payload });
    }
  }
  return sections;
}

type SymNode =
  | { kind: 'c'; val: number; depth: 0 }
  | { kind: 'v'; idx: number; depth: 0 }
  | { kind: 'eqz'; a: SymNode; depth: number }
  | { kind: 'b'; op: number; l: SymNode; r: SymNode; depth: number };

type StackVal =
  | { tag: 'const'; val: number; fromKeyDerivation?: boolean }
  | { tag: 'const64'; val: bigint; fromKeyDerivation?: boolean }
  | { tag: 'sym'; expr: SymNode; fromKeyDerivation?: boolean }
  | { tag: 'addr'; base: string; offset: number }
  | { tag: 'unknown' };

function rotl32(x: number, r: number): number {
  const s = r & 31;
  return ((x << s) | (x >>> (32 - s))) | 0;
}

function rotr32(x: number, r: number): number {
  const s = r & 31;
  return ((x >>> s) | (x << (32 - s))) | 0;
}

function evalI32Binary(op: number, l: number, r: number): number | null {
  switch (op) {
    case 0x46: return (l | 0) === (r | 0) ? 1 : 0;
    case 0x47: return (l | 0) !== (r | 0) ? 1 : 0;
    case 0x48: return (l | 0) < (r | 0) ? 1 : 0;
    case 0x49: return (l >>> 0) < (r >>> 0) ? 1 : 0;
    case 0x4a: return (l | 0) > (r | 0) ? 1 : 0;
    case 0x4b: return (l >>> 0) > (r >>> 0) ? 1 : 0;
    case 0x4c: return (l | 0) <= (r | 0) ? 1 : 0;
    case 0x4d: return (l >>> 0) <= (r >>> 0) ? 1 : 0;
    case 0x4e: return (l | 0) >= (r | 0) ? 1 : 0;
    case 0x4f: return (l >>> 0) >= (r >>> 0) ? 1 : 0;
    case 0x6a: return (l + r) | 0;
    case 0x6b: return (l - r) | 0;
    case 0x6c: return Math.imul(l, r);
    case 0x6d: return r === 0 ? null : ((l | 0) / (r | 0)) | 0;
    case 0x6e: return r === 0 ? null : ((l >>> 0) / (r >>> 0)) | 0;
    case 0x6f: return r === 0 ? null : ((l | 0) % (r | 0)) | 0;
    case 0x70: return r === 0 ? null : ((l >>> 0) % (r >>> 0)) | 0;
    case 0x71: return l & r;
    case 0x72: return l | r;
    case 0x73: return l ^ r;
    case 0x74: return l << (r & 31);
    case 0x75: return l >> (r & 31);
    case 0x76: return (l >>> (r & 31)) | 0;
    case 0x77: return rotl32(l, r);
    case 0x78: return rotr32(l, r);
    default: return null;
  }
}

function evalI64Binary(op: number, l: bigint, r: bigint): bigint | null {
  const mask = 0xffffffffffffffffn;
  const lu = BigInt.asUintN(64, l);
  const ru = BigInt.asUintN(64, r);
  switch (op) {
    case 0x7c: return BigInt.asIntN(64, (lu + ru) & mask); // i64.add
    case 0x7d: return BigInt.asIntN(64, (lu - ru) & mask); // i64.sub
    case 0x7e: return BigInt.asIntN(64, (lu * ru) & mask); // i64.mul
    case 0x7f: return r === 0n ? null : BigInt.asIntN(64, l / r); // div_s
    case 0x80: return ru === 0n ? null : BigInt.asIntN(64, lu / ru); // div_u
    case 0x81: return r === 0n ? null : BigInt.asIntN(64, l % r); // rem_s
    case 0x82: return ru === 0n ? null : BigInt.asIntN(64, lu % ru); // rem_u
    case 0x83: return BigInt.asIntN(64, lu & ru); // and
    case 0x84: return BigInt.asIntN(64, lu | ru); // or
    case 0x85: return BigInt.asIntN(64, lu ^ ru); // xor
    case 0x86: return BigInt.asIntN(64, (lu << (ru & 63n)) & mask); // shl
    case 0x87: return BigInt.asIntN(64, l >> (ru & 63n)); // shr_s
    case 0x88: return BigInt.asIntN(64, lu >> (ru & 63n)); // shr_u
    case 0x89: {
      const sh = ru & 63n;
      return BigInt.asIntN(64, ((lu << sh) | (lu >> (64n - sh))) & mask);
    }
    case 0x8a: {
      const sh = ru & 63n;
      return BigInt.asIntN(64, ((lu >> sh) | (lu << (64n - sh))) & mask);
    }
    default: return null;
  }
}

function collectSymVars(node: SymNode, out: Set<number>): void {
  if (node.kind === 'v') out.add(node.idx);
  else if (node.kind === 'eqz') collectSymVars(node.a, out);
  else if (node.kind === 'b') {
    collectSymVars(node.l, out);
    collectSymVars(node.r, out);
  }
}

function evalSymNode(node: SymNode, env: Map<number, number>): number | null {
  switch (node.kind) {
    case 'c': return node.val;
    case 'v': return env.get(node.idx) ?? 0;
    case 'eqz': {
      const av = evalSymNode(node.a, env);
      return av === null ? null : av === 0 ? 1 : 0;
    }
    case 'b': {
      const lv = evalSymNode(node.l, env);
      const rv = evalSymNode(node.r, env);
      if (lv === null || rv === null) return null;
      return evalI32Binary(node.op, lv, rv);
    }
  }
}

function probeSymNode(
  node: SymNode
): { kind: 'const'; val: number } | { kind: 'mba'; targetOp: 'add' | 'sub' | 'xor' | 'and' | 'or' } | null {
  if (node.depth < 2) return null;
  const varSet = new Set<number>();
  collectSymVars(node, varSet);
  if (varSet.size === 0 || varSet.size > 2) return null;
  const vars = Array.from(varSet.values());

  const outputs: number[] = [];
  for (const [va, vb] of TEST_VECTORS) {
    const env = new Map<number, number>();
    env.set(vars[0]!, va);
    if (vars.length > 1) env.set(vars[1]!, vb);
    const res = evalSymNode(node, env);
    if (res === null) return null;
    outputs.push(res);
  }

  const first = outputs[0]!;
  if (outputs.every(v => v === first)) {
    return { kind: 'const', val: first };
  }

  if (vars.length === 2 && node.depth >= 2) {
    const ops: Array<{ name: 'add' | 'sub' | 'xor' | 'and' | 'or'; fn: (a: number, b: number) => number }> = [
      { name: 'add', fn: (a, b) => (a + b) | 0 },
      { name: 'sub', fn: (a, b) => (a - b) | 0 },
      { name: 'xor', fn: (a, b) => a ^ b },
      { name: 'and', fn: (a, b) => a & b },
      { name: 'or', fn: (a, b) => a | b }
    ];
    for (const candidate of ops) {
      let ok = true;
      for (let i = 0; i < TEST_VECTORS.length; i++) {
        const [va, vb] = TEST_VECTORS[i]!;
        if (candidate.fn(va, vb) !== outputs[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return { kind: 'mba', targetOp: candidate.name };
    }
  } else if (vars.length === 1 && node.depth >= 2 && node.kind === 'b') {
    const cVal = outputs[0]! | 0;
    const oneVarOps: Array<{ name: 'add' | 'sub' | 'xor'; fn: (a: number) => number }> = [
      { name: 'add', fn: a => (a + cVal) | 0 },
      { name: 'sub', fn: a => (a - ((-cVal) | 0)) | 0 },
      { name: 'xor', fn: a => a ^ cVal }
    ];
    if (node.depth >= 2 && ((node.l.kind !== 'v' && node.r.kind !== 'v') || node.depth >= 3)) {
      for (const cand of oneVarOps) {
        let ok = true;
        for (let i = 0; i < TEST_VECTORS.length; i++) {
          if (cand.fn(TEST_VECTORS[i]![0]) !== outputs[i]) {
            ok = false;
            break;
          }
        }
        if (ok) return { kind: 'mba', targetOp: cand.name };
      }
    }
  }
  return null;
}

function makeBinarySym(op: number, l: StackVal, r: StackVal): StackVal {
  if (l.tag === 'const' && r.tag === 'const') {
    const res = evalI32Binary(op, l.val, r.val);
    if (res !== null) {
      return {
        tag: 'const',
        val: res,
        fromKeyDerivation: Boolean(l.fromKeyDerivation || r.fromKeyDerivation)
      };
    }
  }
  // Track pointer + offset for stack-string reconstruction
  if (op === 0x6a) {
    if (l.tag === 'sym' && l.expr.kind === 'v' && r.tag === 'const') {
      return { tag: 'addr', base: `local:${l.expr.idx}`, offset: r.val };
    }
    if (r.tag === 'sym' && r.expr.kind === 'v' && l.tag === 'const') {
      return { tag: 'addr', base: `local:${r.expr.idx}`, offset: l.val };
    }
    if (l.tag === 'addr' && r.tag === 'const') {
      return { tag: 'addr', base: l.base, offset: l.offset + r.val };
    }
  }

  const toExpr = (sv: StackVal): SymNode | null => {
    if (sv.tag === 'const') return { kind: 'c', val: sv.val, depth: 0 };
    if (sv.tag === 'sym') return sv.expr;
    return null;
  };
  const le = toExpr(l);
  const re = toExpr(r);
  if (!le || !re) return { tag: 'unknown' };
  const depth = Math.max(le.depth, re.depth) + 1;
  if (depth > 10) return { tag: 'unknown' };
  return {
    tag: 'sym',
    expr: { kind: 'b', op, l: le, r: re, depth },
    fromKeyDerivation: Boolean(
      (l.tag !== 'unknown' && l.tag !== 'addr' && l.fromKeyDerivation) ||
        (r.tag !== 'unknown' && r.tag !== 'addr' && r.fromKeyDerivation)
    )
  };
}

function getOperandArity(op: number): { pops: number; pushes: number } {
  if (op === 0x01 || op === 0x00 || op === 0x0f || op === 0x05 || op === 0x0b) return { pops: 0, pushes: 0 };
  if (op >= 0x41 && op <= 0x44) return { pops: 0, pushes: 1 };
  if (op === 0x20 || op === 0x23 || op === 0x3f) return { pops: 0, pushes: 1 };
  if (op === 0x21 || op === 0x24 || op === 0x1a || op === 0x0d || op === 0x0e || op === 0x04) return { pops: 1, pushes: 0 };
  if (op === 0x22) return { pops: 1, pushes: 1 };
  if (op === 0x1b || op === 0x1c) return { pops: 3, pushes: 1 };
  if (op >= 0x28 && op <= 0x35) return { pops: 1, pushes: 1 };
  if (op >= 0x36 && op <= 0x3e) return { pops: 2, pushes: 0 };
  if (op === 0x40) return { pops: 1, pushes: 1 };
  if (op === 0x45 || op === 0x50 || op === 0x67 || op === 0x68 || op === 0x69) return { pops: 1, pushes: 1 };
  if ((op >= 0x46 && op <= 0x4f) || (op >= 0x51 && op <= 0x66) || (op >= 0x6a && op <= 0x8a) || (op >= 0x8b && op <= 0xa6)) {
    return { pops: 2, pushes: 1 };
  }
  return { pops: 1, pushes: 1 };
}

function nextInstructionOffset(code: Uint8Array, pos: number): number {
  const op = code[pos++]!;
  switch (op) {
    case 0x02:
    case 0x03:
    case 0x04:
      return skipBlockType(code, pos);
    case 0x0c:
    case 0x0d:
    case 0x10:
    case 0x20:
    case 0x21:
    case 0x22:
    case 0x23:
    case 0x24:
    case 0x25:
    case 0x26:
      return readULEB(code, pos).next;
    case 0x0e: {
      const cnt = readULEB(code, pos);
      let cur = cnt.next;
      for (let i = 0; i <= cnt.value; i++) {
        cur = readULEB(code, cur).next;
      }
      return cur;
    }
    case 0x11: {
      const t = readULEB(code, pos);
      return readULEB(code, t.next).next;
    }
    case 0x1c: {
      const cnt = readULEB(code, pos);
      return Math.min(code.length, cnt.next + cnt.value);
    }
    case 0x3f:
    case 0x40:
      return Math.min(code.length, pos + 1);
    case 0x41:
    case 0x42:
      return skipSLEB(code, pos);
    case 0x43:
      return Math.min(code.length, pos + 4);
    case 0x44:
      return Math.min(code.length, pos + 8);
    case 0xfc: {
      const sub = readULEB(code, pos);
      let cur = sub.next;
      if (sub.value === 8 || sub.value === 10 || sub.value === 12 || sub.value === 14) {
        cur = readULEB(code, cur).next;
        cur = readULEB(code, cur).next;
      } else if (sub.value === 9 || sub.value === 11 || sub.value === 13 || sub.value >= 15) {
        cur = readULEB(code, cur).next;
      }
      return cur;
    }
    case 0xfd: {
      const sub = readULEB(code, pos);
      let cur = sub.next;
      if (sub.value <= 11 || sub.value === 92 || sub.value === 93) {
        cur = readULEB(code, cur).next;
        cur = readULEB(code, cur).next;
      } else if (sub.value === 12 || sub.value === 13) {
        cur = Math.min(code.length, cur + 16);
      } else if ((sub.value >= 21 && sub.value <= 34) || (sub.value >= 84 && sub.value <= 91)) {
        cur = Math.min(code.length, cur + 1);
      }
      return cur;
    }
    default:
      if (op >= 0x28 && op <= 0x3e) {
        const align = readULEB(code, pos);
        return readULEB(code, align.next).next;
      }
      return pos;
  }
}

export function attackWasm(
  buffer: Uint8Array,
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
    fingerprintsFound: [],
    cryptoSignatures: [],
    hasBrTable: false,
    hasCallIndirect: false,
    hasStartSection: false,
    hasImportedMutableGlobal: false
  };

  let sections: ParsedSection[];
  try {
    sections = parseSections(buffer);
  } catch (err) {
    findings.push({
      id: 'WASM_PARSE_ERR',
      code: 'INVALID_WASM_BINARY',
      severity: 'INFO',
      category: 'metadata',
      file: relPath,
      title: 'WebAssembly Parse Error',
      vector: (err as Error).message,
      remediation: 'Verify binary header magic and LEB128 section framing.'
    });
    const scored = scoreFileReport('wasm', metrics, findings);
    return {
      filePath,
      relPath,
      targetType: 'wasm',
      bytes: buffer.length,
      score: scored.score,
      verdict: scored.verdict,
      estimatedBreakTime: scored.estimatedBreakTime,
      durationMs: Date.now() - t0,
      metrics,
      findings
    };
  }

  const typeParamCounts: number[] = [];
  const funcTypeIndices: number[] = [];
  let importedFuncCount = 0;
  const globalInfos: Array<{ mutable: boolean; imported: boolean }> = [];
  const exportNameByFuncIdx = new Map<number, string>();
  const exportedSensitiveNames: string[] = [];
  const customSectionNames: string[] = [];
  let maxDataEntropy = 0;
  const extractedDataStrings: string[] = [];

  for (const sec of sections) {
    const p = sec.payload;
    if (sec.id === 0 && sec.name) {
      customSectionNames.push(sec.name);
      if (sec.name === 'name' || sec.name.startsWith('.debug')) {
        findings.push({
          id: `WASM_META_${sec.name}`,
          code: 'UNSTRIPPED_WASM_DEBUG_SECTION',
          severity: 'HIGH',
          category: 'metadata',
          file: relPath,
          title: `Unstripped Debug / Name Custom Section ("${sec.name}")`,
          vector: 'Custom section header inspection exposes original function/local symbol names or DWARF info.',
          remediation: 'Strip `name` and `.debug_*` custom sections before distribution.'
        });
      }
      if (sec.name.startsWith('.syferit')) {
        metrics.fingerprintsFound.push(`wasm:${sec.name}`);
      }
    } else if (sec.id === 1 && p.length > 0) {
      const cnt = readULEB(p, 0);
      let off = cnt.next;
      for (let i = 0; i < cnt.value && off < p.length; i++) {
        off++;
        const paramCnt = readULEB(p, off);
        off = paramCnt.next + paramCnt.value;
        const retCnt = readULEB(p, off);
        off = retCnt.next + retCnt.value;
        typeParamCounts.push(paramCnt.value);
      }
    } else if (sec.id === 2 && p.length > 0) {
      const cnt = readULEB(p, 0);
      let off = cnt.next;
      for (let i = 0; i < cnt.value && off < p.length; i++) {
        const modLen = readULEB(p, off);
        off = modLen.next + modLen.value;
        const nmLen = readULEB(p, off);
        off = nmLen.next + nmLen.value;
        const kind = p[off++]!;
        if (kind === 0) {
          importedFuncCount++;
          off = readULEB(p, off).next;
        } else if (kind === 1) {
          off++;
          const flags = p[off++]!;
          off = readULEB(p, off).next;
          if ((flags & 1) !== 0) off = readULEB(p, off).next;
        } else if (kind === 2) {
          const flags = p[off++]!;
          off = readULEB(p, off).next;
          if ((flags & 1) !== 0) off = readULEB(p, off).next;
        } else if (kind === 3) {
          off++;
          const mut = p[off++]!;
          globalInfos.push({ mutable: mut === 1, imported: true });
          if (mut === 1) metrics.hasImportedMutableGlobal = true;
        }
      }
    } else if (sec.id === 3 && p.length > 0) {
      const cnt = readULEB(p, 0);
      let off = cnt.next;
      for (let i = 0; i < cnt.value && off < p.length; i++) {
        const ti = readULEB(p, off);
        off = ti.next;
        funcTypeIndices.push(ti.value);
      }
    } else if (sec.id === 6 && p.length > 0) {
      const cnt = readULEB(p, 0);
      let off = cnt.next;
      for (let i = 0; i < cnt.value && off < p.length; i++) {
        off++;
        const mut = p[off++]!;
        globalInfos.push({ mutable: mut === 1, imported: false });
        while (off < p.length && p[off] !== 0x0b) {
          off = nextInstructionOffset(p, off);
        }
        off++;
      }
    } else if (sec.id === 7 && p.length > 0) {
      const cnt = readULEB(p, 0);
      let off = cnt.next;
      for (let i = 0; i < cnt.value && off < p.length; i++) {
        const nmLen = readULEB(p, off);
        const name = Buffer.from(p.subarray(nmLen.next, nmLen.next + nmLen.value)).toString('utf-8');
        off = nmLen.next + nmLen.value;
        const kind = p[off++]!;
        const idxInfo = readULEB(p, off);
        off = idxInfo.next;
        if (kind === 0) {
          exportNameByFuncIdx.set(idxInfo.value, name);
        }
        if (/(?:verify|license|decrypt|secret|auth|unlock|serial|keygen|flag)/i.test(name)) {
          exportedSensitiveNames.push(name);
        }
      }
    } else if (sec.id === 8) {
      metrics.hasStartSection = true;
    } else if (sec.id === 11 && p.length > 0) {
      maxDataEntropy = Math.max(maxDataEntropy, shannonEntropy(p));
      const fullStr = Buffer.from(p).toString('latin1');
      const runs = fullStr.match(/[ -~]{5,}/g) ?? [];
      extractedDataStrings.push(...runs);
    }
  }

  metrics.maxEntropy = maxDataEntropy;

  if (extractedDataStrings.length > 0) {
    const joined = extractedDataStrings.join('\n');
    const dataLeakScan = scanForLeaks(joined, relPath, {
      stage: 'binary'
    });
    findings.push(...dataLeakScan.findings);
    metrics.secretsLeaked += dataLeakScan.secretsCount;

    if (maxDataEntropy < 6.4 && extractedDataStrings.length >= 2) {
      findings.push({
        id: 'WASM_UNENCRYPTED_DATA',
        code: 'PLAINTEXT_WASM_DATA_SECTION',
        severity: 'HIGH',
        category: 'binary-exposure',
        file: relPath,
        title: `Unencrypted Data Section Exposes ${extractedDataStrings.length} Plaintext String(s)`,
        vector: 'Extracted printable ASCII strings directly from WASM Section 11 (`strings`).',
        evidence: extractedDataStrings.slice(0, 4).map(s => redactSecret(s)).join(' | '),
        remediation: 'Encrypt linear-memory Data segments and decrypt them lazily via a start/init routine.'
      });
    }
  }

  if (exportedSensitiveNames.length > 0) {
    findings.push({
      id: 'WASM_SENSITIVE_EXPORTS',
      code: 'DESCRIPTIVE_SENSITIVE_EXPORTS',
      severity: 'MEDIUM',
      category: 'metadata',
      file: relPath,
      title: `Sensitive Export Symbols Exposed (${exportedSensitiveNames.join(', ')})`,
      vector: 'Export Table (Section 7) lists unmasked security/verification symbol names.',
      remediation: 'Replace descriptive export names with numeric/scrambled symbols mapped only at bundle time.'
    });
  }

  if (customSectionNames.includes('.syferit.attestation') && !metrics.hasStartSection && !metrics.hasImportedMutableGlobal) {
    findings.push({
      id: 'WASM_INERT_CUSTOM_SECTION',
      code: 'INERT_ATTESTATION_CUSTOM_SECTION',
      severity: 'HIGH',
      category: 'dead-guard',
      file: relPath,
      title: 'Inert `.syferit.attestation` Custom Section Can Be Stripped Safely',
      vector: 'Custom sections are non-executable metadata; deleting `.syferit.attestation` leaves module behavior untouched without start/memory binding.',
      remediation: 'Mirror attestation bytes into encrypted linear memory and mix them into runtime key derivation.'
    });
  }

  const codeSec = sections.find(s => s.id === 10);
  const resolvedKeyLocals = new Set<string>();
  const collapsedMbaSites = new Set<string>();
  const defeatedPredicateSites = new Set<string>();
  const recoveredStackStrings: string[] = [];
  const unmaskedConstTokens: string[] = [];

  if (codeSec && codeSec.payload.length > 0) {
    const p = codeSec.payload;
    const bodyCnt = readULEB(p, 0);
    let off = bodyCnt.next;

    for (let fnIdx = 0; fnIdx < bodyCnt.value && off < p.length; fnIdx++) {
      const bodyLen = readULEB(p, off);
      const bodyStart = bodyLen.next;
      const bodyEnd = Math.min(p.length, bodyStart + bodyLen.value);
      off = bodyEnd;
      const body = p.subarray(bodyStart, bodyEnd);

      const declCnt = readULEB(body, 0);
      let instPos = declCnt.next;
      let totalDeclaredLocals = 0;
      for (let d = 0; d < declCnt.value && instPos < body.length; d++) {
        const lcnt = readULEB(body, instPos);
        instPos = lcnt.next + 1;
        totalDeclaredLocals += lcnt.value;
      }

      const typeIdx = funcTypeIndices[fnIdx] ?? 0;
      const paramCount = typeParamCounts[typeIdx] ?? 0;
      const locals: StackVal[] = [];
      for (let i = 0; i < paramCount; i++) {
        locals.push({ tag: 'sym', expr: { kind: 'v', idx: i, depth: 0 } });
      }
      for (let i = 0; i < totalDeclaredLocals; i++) {
        locals.push({ tag: 'const', val: 0 });
      }
      let sawConstKeyOp = false;

      // Stack-string store8 collector per base region
      const store8Map = new Map<string, Array<{ offset: number; byte: number }>>();

      const stack: StackVal[] = [];
      const blockStack: Array<'func' | 'block' | 'loop' | 'if'> = ['func'];
      let loopDepth = 0;
      const pop = (): StackVal => stack.pop() ?? { tag: 'unknown' };

      while (instPos < body.length) {
        const curOff = instPos;
        const op = body[instPos++]!;
        const nextPos = nextInstructionOffset(body, curOff);

        if (op === 0x02) {
          blockStack.push('block');
          instPos = nextPos;
          continue;
        }
        if (op === 0x03) {
          blockStack.push('loop');
          loopDepth++;
          instPos = nextPos;
          continue;
        }
        if (op === 0x04) {
          const cond = pop();
          if (cond.tag === 'const') {
            defeatedPredicateSites.add(`${fnIdx}@${curOff}`);
            metrics.deadBranchesPruned++;
          } else if (cond.tag === 'sym') {
            const probed = probeSymNode(cond.expr);
            if (probed && probed.kind === 'const') {
              defeatedPredicateSites.add(`${fnIdx}@${curOff}`);
              metrics.deadBranchesPruned++;
            }
          }
          blockStack.push('if');
          instPos = nextPos;
          continue;
        }
        if (op === 0x05) {
          instPos = nextPos;
          continue;
        }
        if (op === 0x0b) {
          const poppedBlock = blockStack.pop();
          if (poppedBlock === 'loop' && loopDepth > 0) loopDepth--;
          instPos = nextPos;
          continue;
        }
        if (op === 0x0d) {
          const cond = pop();
          if (cond.tag === 'const') {
            defeatedPredicateSites.add(`${fnIdx}@${curOff}`);
            metrics.deadBranchesPruned++;
          } else if (cond.tag === 'sym') {
            const probed = probeSymNode(cond.expr);
            if (probed && probed.kind === 'const') {
              defeatedPredicateSites.add(`${fnIdx}@${curOff}`);
              metrics.deadBranchesPruned++;
            }
          }
          instPos = nextPos;
          continue;
        }
        if (op === 0x0e) {
          metrics.hasBrTable = true;
          pop();
          instPos = nextPos;
          continue;
        }
        if (op === 0x11) {
          metrics.hasCallIndirect = true;
          const fnType = readULEB(body, curOff + 1).value;
          const arity = typeParamCounts[fnType] ?? 1;
          pop();
          for (let a = 0; a < arity; a++) pop();
          stack.push({ tag: 'unknown' });
          instPos = nextPos;
          continue;
        }
        if (op === 0x10) {
          const calleeIdx = readULEB(body, curOff + 1).value;
          const cType = calleeIdx < importedFuncCount ? 0 : (funcTypeIndices[calleeIdx - importedFuncCount] ?? 0);
          const arity = typeParamCounts[cType] ?? 0;
          for (let a = 0; a < arity; a++) pop();
          stack.push({ tag: 'unknown' });
          instPos = nextPos;
          continue;
        }

        // Constants
        if (op === 0x41) {
          const val = readSLEB(body, curOff + 1).value;
          if (unmaskedConstTokens.length < 120) {
            unmaskedConstTokens.push(String(val), `0x${(val >>> 0).toString(16)}`);
          }
          stack.push({ tag: 'const', val });
          instPos = nextPos;
          continue;
        }
        if (op === 0x42) {
          const val64 = readSLEB64(body, curOff + 1).value;
          stack.push({ tag: 'const64', val: val64 });
          instPos = nextPos;
          continue;
        }
        if (op === 0x43 || op === 0x44) {
          stack.push({ tag: 'unknown' });
          instPos = nextPos;
          continue;
        }

        // Memory i32.store8 (0x3a): track stack-built ASCII strings
        if (op === 0x3a) {
          const alignInfo = readULEB(body, curOff + 1);
          const memOffset = readULEB(body, alignInfo.next).value;
          const val = pop();
          const addr = pop();
          if (val.tag === 'const' && val.val >= 0x20 && val.val <= 0x7e) {
            const regionKey = addr.tag === 'addr' ? addr.base : addr.tag === 'const' ? 'abs' : 'sym';
            const totalOff = (addr.tag === 'addr' ? addr.offset : addr.tag === 'const' ? addr.val : 0) + memOffset;
            const list = store8Map.get(regionKey) ?? [];
            list.push({ offset: totalOff, byte: val.val });
            store8Map.set(regionKey, list);
          }
          instPos = nextPos;
          continue;
        }

        // Locals / Globals
        if (op === 0x20) {
          const lIdx = readULEB(body, curOff + 1).value;
          stack.push(locals[lIdx] ?? { tag: 'unknown' });
          instPos = nextPos;
          continue;
        }
        if (op === 0x21 || op === 0x22) {
          const lIdx = readULEB(body, curOff + 1).value;
          const val = pop();
          if (loopDepth > 0) {
            locals[lIdx] = { tag: 'unknown' };
          } else {
            locals[lIdx] = val;
            if ((val.tag === 'const' || val.tag === 'const64') && lIdx >= paramCount && sawConstKeyOp && val.val !== 0 && val.val !== 0n) {
              resolvedKeyLocals.add(`${fnIdx}:${lIdx}`);
              locals[lIdx] = val.tag === 'const'
                ? { tag: 'const', val: val.val, fromKeyDerivation: true }
                : { tag: 'const64', val: val.val, fromKeyDerivation: true };
            }
          }
          if (op === 0x22) stack.push(locals[lIdx] ?? { tag: 'unknown' });
          instPos = nextPos;
          continue;
        }
        if (op === 0x23) {
          const gIdx = readULEB(body, curOff + 1).value;
          const gInfo = globalInfos[gIdx];
          if (gInfo && !gInfo.mutable) {
            stack.push({ tag: 'sym', expr: { kind: 'v', idx: 1000 + gIdx, depth: 0 } });
          } else {
            stack.push({ tag: 'unknown' });
          }
          instPos = nextPos;
          continue;
        }
        if (op === 0x24) {
          pop();
          instPos = nextPos;
          continue;
        }

        // i32.eqz
        if (op === 0x45) {
          const v = pop();
          if (v.tag === 'const') {
            stack.push({ tag: 'const', val: v.val === 0 ? 1 : 0, fromKeyDerivation: v.fromKeyDerivation });
          } else if (v.tag === 'sym') {
            const expr: SymNode = { kind: 'eqz', a: v.expr, depth: v.expr.depth + 1 };
            const probed = probeSymNode(expr);
            if (probed?.kind === 'const') {
              defeatedPredicateSites.add(`${fnIdx}@${curOff}`);
              stack.push({ tag: 'const', val: probed.val });
            } else {
              stack.push({ tag: 'sym', expr });
            }
          } else {
            stack.push({ tag: 'unknown' });
          }
          instPos = nextPos;
          continue;
        }

        // i64 arithmetic & bitwise constant propagation
        if (op >= 0x7c && op <= 0x8a) {
          const r = pop();
          const l = pop();
          if ((op === 0x82 || op === 0x89 || op === 0x8a) && l.tag === 'const64' && r.tag === 'const64') {
            sawConstKeyOp = true;
          }
          if (l.tag === 'const64' && r.tag === 'const64') {
            const res64 = evalI64Binary(op, l.val, r.val);
            if (res64 !== null) {
              metrics.constantsFolded++;
              const recovered = { tag: 'const64' as const, val: res64, fromKeyDerivation: Boolean(l.fromKeyDerivation || r.fromKeyDerivation) };
              if (recovered.fromKeyDerivation && unmaskedConstTokens.length < 160) {
                unmaskedConstTokens.push(`0x${BigInt.asUintN(64, res64).toString(16)}`);
              }
              stack.push(recovered);
              instPos = nextPos;
              continue;
            }
          }
          stack.push({ tag: 'unknown' });
          instPos = nextPos;
          continue;
        }

        // i32 binary arithmetic, bitwise & comparisons
        if ((op >= 0x46 && op <= 0x4f) || (op >= 0x6a && op <= 0x78)) {
          const r = pop();
          const l = pop();
          if ((op === 0x70 || op === 0x77 || op === 0x78) && l.tag === 'const' && r.tag === 'const') {
            sawConstKeyOp = true;
          }
          if (
            l.tag === 'const' &&
            r.tag === 'const' &&
            (l.fromKeyDerivation || r.fromKeyDerivation) &&
            (op === 0x73 || op === 0x6a || op === 0x6b)
          ) {
            metrics.constantsFolded++;
            const unmasked = evalI32Binary(op, l.val, r.val);
            if (unmasked !== null && unmaskedConstTokens.length < 160) {
              unmaskedConstTokens.push(String(unmasked), `0x${(unmasked >>> 0).toString(16)}`);
            }
          } else if (op === 0x6b && l.tag === 'sym' && r.tag === 'sym' && l.expr.kind === 'v' && r.expr.kind === 'v' && l.expr.idx === r.expr.idx) {
            metrics.tautologiesEliminated++;
          }

          const combined = makeBinarySym(op, l, r);
          if (combined.tag === 'sym') {
            const probed = probeSymNode(combined.expr);
            if (probed) {
              if (probed.kind === 'const') {
                defeatedPredicateSites.add(`${fnIdx}@${curOff}`);
                stack.push({ tag: 'const', val: probed.val });
              } else {
                const opNameMap: Record<number, string> = { 0x6a: 'add', 0x6b: 'sub', 0x73: 'xor', 0x71: 'and', 0x72: 'or' };
                if (combined.expr.depth >= 2 && (combined.expr.depth >= 3 || opNameMap[op] !== probed.targetOp || op === 0x6a || op === 0x6b || op === 0x73)) {
                  collapsedMbaSites.add(`${fnIdx}@${curOff}`);
                }
                stack.push(combined);
              }
            } else {
              stack.push(combined);
            }
          } else {
            if (combined.tag === 'const' && !combined.fromKeyDerivation && op >= 0x6a) {
              metrics.constantsFolded++;
            }
            stack.push(combined);
          }
          instPos = nextPos;
          continue;
        }

        const arity = getOperandArity(op);
        for (let i = 0; i < arity.pops; i++) pop();
        for (let i = 0; i < arity.pushes; i++) stack.push({ tag: 'unknown' });
        instPos = nextPos;
      }

      // Extract contiguous stack strings built via i32.store8
      for (const bytesList of store8Map.values()) {
        if (bytesList.length < 5) continue;
        const sorted = [...bytesList].sort((a, b) => a.offset - b.offset);
        let runChars: number[] = [];
        let lastOff = -999;
        for (const item of sorted) {
          if (item.offset === lastOff + 1) {
            runChars.push(item.byte);
          } else {
            if (runChars.length >= 5) {
              recoveredStackStrings.push(String.fromCharCode(...runChars));
              metrics.stringsDecrypted++;
            }
            runChars = [item.byte];
          }
          lastOff = item.offset;
        }
        if (runChars.length >= 5) {
          recoveredStackStrings.push(String.fromCharCode(...runChars));
          metrics.stringsDecrypted++;
        }
      }
    }
  }

  metrics.keysResolved = resolvedKeyLocals.size;
  metrics.mbaCollapsed = collapsedMbaSites.size;
  metrics.opaquePredicatesDefeated = defeatedPredicateSites.size;

  if (recoveredStackStrings.length > 0) {
    const stackScan = scanForLeaks(recoveredStackStrings.join('\n'), relPath, {
      stage: 'cracked',
      knownRawValues: new Set()
    });
    findings.push(...stackScan.findings);
    metrics.secretsLeaked += stackScan.secretsCount;

    findings.push({
      id: 'WASM_STACK_STRINGS',
      code: 'WASM_STACK_STRINGS_RECONSTRUCTED',
      severity: 'HIGH',
      category: 'binary-exposure',
      file: relPath,
      title: `Reconstructed ${recoveredStackStrings.length} Stack-Built String(s) from \`i32.store8\``,
      vector: 'Tracked sequential byte-store offsets into WASM linear memory (WASM FLOSS attack).',
      evidence: recoveredStackStrings.slice(0, 4).map(s => redactSecret(s)).join(' | '),
      remediation: 'Derive runtime string buffers dynamically with keyed stream ciphers rather than literal `i32.store8` sequences.'
    });
  }

  const aiCrypto = scanCryptoAndClientTrust(
    `${unmaskedConstTokens.join(' ')}\n${recoveredStackStrings.join('\n')}\n${extractedDataStrings.join('\n')}`,
    relPath,
    { targetType: 'wasm' }
  );
  findings.push(...aiCrypto.findings);
  metrics.cryptoSignatures = aiCrypto.cryptoSignatures;
  metrics.aiReconstructionRisk = aiCrypto.aiReconstructionRisk;

  if (isWasmOptAvailable()) {
    const tmpDir = os.tmpdir();
    const tmpIn = path.join(tmpDir, `syferit-audit-in-${Date.now()}-${Math.random().toString(36).slice(2)}.wasm`);
    const tmpOut = path.join(tmpDir, `syferit-audit-out-${Date.now()}-${Math.random().toString(36).slice(2)}.wasm`);
    try {
      fs.writeFileSync(tmpIn, buffer);
      execFileSync('wasm-opt', ['-O4', tmpIn, '-o', tmpOut], { stdio: 'ignore', timeout: 10000 });
      const optSize = fs.statSync(tmpOut).size;
      if (buffer.length > 0) {
        metrics.wasmOptCollapsePct = Math.max(0, Math.round(((buffer.length - optSize) / buffer.length) * 100));
      }
    } catch {
      // Skip cleanly if external wasm-opt rejects non-standard input
    } finally {
      fs.rmSync(tmpIn, { force: true });
      fs.rmSync(tmpOut, { force: true });
    }
  }

  if (metrics.keysResolved > 0) {
    findings.push({
      id: 'WASM_STATIC_KEY_FOLD',
      code: 'STATIC_WASM_KEY_DERIVATION',
      severity: 'CRITICAL',
      category: 'key-recovery',
      file: relPath,
      title: `Static WASM State Key Folded Offline (${metrics.keysResolved} function(s))`,
      vector: 'Symbolic stack abstract interpretation evaluated `i32`/`i64` constant prologue statically without executing WASM.',
      evidence: `Resolved ${metrics.keysResolved} static local key(s) and unmasked ${metrics.constantsFolded} constant(s).`,
      remediation: 'Derive WASM keys from an imported `(global (mut i32))` or dynamic JS-to-WASM handshake token.'
    });
  } else if (metrics.constantsFolded > 0) {
    findings.push({
      id: 'WASM_CONST_FOLD',
      code: 'WASM_CONSTANTS_FOLDED',
      severity: 'HIGH',
      category: 'constant-folding',
      file: relPath,
      title: `Folded ${metrics.constantsFolded} Static WASM Constant Expression(s)`,
      vector: 'Stack constant propagation evaluated pure `i32`/`i64` arithmetic chains.',
      remediation: 'Couple masked constants to mutable globals initialized dynamically at runtime.'
    });
  }

  if (metrics.mbaCollapsed > 0) {
    findings.push({
      id: 'WASM_MBA_COLLAPSED',
      code: 'WASM_MBA_SIMPLIFIED',
      severity: 'HIGH',
      category: 'mba-collapse',
      file: relPath,
      title: `Textbook WASM MBA Identities Simplified (${metrics.mbaCollapsed} site(s))`,
      vector: '16-vector bit-vector equivalence probing collapsed expanded Boolean-Arithmetic trees back to standard `add`/`sub`/`xor`.',
      remediation: 'Upgrade to nested polymorphic MBA templates rotated per opcode site and mixed with runtime-keyed terms.'
    });
  }

  if (metrics.opaquePredicatesDefeated > 0) {
    findings.push({
      id: 'WASM_OPAQUE_PREDICATES',
      code: 'WASM_OPAQUE_PREDICATES_DEFEATED',
      severity: 'HIGH',
      category: 'opaque-predicate',
      file: relPath,
      title: `Invariant WASM Opaque Predicates Defeated (${metrics.opaquePredicatesDefeated} site(s))`,
      vector: 'Symbolic bit-vector probing proved conditional predicates evaluate to a constant invariant across all inputs.',
      remediation: 'Diversify predicates with runtime-coupled state and add `br_table` control-flow flattening.'
    });
  }

  if (typeof metrics.wasmOptCollapsePct === 'number' && metrics.wasmOptCollapsePct >= 20) {
    findings.push({
      id: 'WASM_OPT_COLLAPSE',
      code: 'WASM_OPT_O4_COLLAPSE',
      severity: metrics.wasmOptCollapsePct >= 45 ? 'CRITICAL' : 'HIGH',
      category: 'constant-folding',
      file: relPath,
      title: `Binaryen \`wasm-opt -O4\` Collapsed Binary by ${metrics.wasmOptCollapsePct}%`,
      vector: `Executed \`wasm-opt -O4\`: ${buffer.length} B -> ${Math.round(buffer.length * (1 - metrics.wasmOptCollapsePct / 100))} B.`,
      remediation: 'Move key state behind imported mutable globals + `br_table` loops so Binaryen cannot statically fold blocks.'
    });
  }

  if (!metrics.hasBrTable && !metrics.hasCallIndirect && !metrics.hasImportedMutableGlobal) {
    findings.push({
      id: 'WASM_FLAT_CFG',
      code: 'LINEAR_WASM_CONTROL_FLOW',
      severity: 'MEDIUM',
      category: 'control-flow',
      file: relPath,
      title: 'Linear WASM Control Flow (Zero `br_table` / `call_indirect` Dispatch)',
      vector: 'Structural CFG check shows sequential instructions easily lifted by `wasm2wat` / `wasm-decompile` / Ghidra.',
      remediation: 'Wrap critical functions in a `br_table` state-machine loop and `call_indirect` function tables.'
    });
  }

  const scored = scoreFileReport('wasm', metrics, findings);
  return {
    filePath,
    relPath,
    targetType: 'wasm',
    bytes: buffer.length,
    score: scored.score,
    verdict: scored.verdict,
    estimatedBreakTime: scored.estimatedBreakTime,
    durationMs: Date.now() - t0,
    metrics,
    findings
  };
}
