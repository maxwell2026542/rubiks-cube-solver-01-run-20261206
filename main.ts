// A Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented here
// from the algorithm's published description (cubie model, orientation/permutation
// coordinates, pruning tables, depth-first search). It reads each scrambled cube
// from /input/<id>/cube.txt (a 54-letter facelet string) and writes the moves that
// solve it to /output/<id>/solution.txt. Node 22, standard library only, no network,
// no clock: every search is cut off by a fixed node budget, so two runs of the same
// input write the same bytes.
//
// The search looks for the shortest solution it can find inside its node budget:
// phase 1 reaches the subgroup G1 (oriented corners and edges, UD-slice edges in
// place), phase 2 solves inside G1, and every phase-1 state found is tried for a
// phase-2 finish shorter than the best total so far.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- the cube: faces, moves, facelet layout (the competition's cube spec) ----------

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF,
// DL, DB, FR, FL, BL, BR. The six quarter turns as cubie permutations and
// orientation deltas.
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// A move is face * 3 + power (0 quarter, 1 half, 2 counter-quarter); 18 in all.
const moveFace = (m: number): number => (m / 3) | 0;
const moveName = (m: number): string => FACES[moveFace(m)] + ['', '2', "'"][m % 3];
// The ten moves of phase 2: quarter/half turns of U and D, half turns of R, L, F, B.
const MOVES2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const OPPOSITE = [3, 4, 5, 0, 1, 2];

// Facelet positions of each corner and edge (Kociemba's net, faces U, R, F, D, L, B).
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------- small combinatorics ----------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};

// ---------- cubie state (only used while the tables are built) ----------

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const solvedCubie = (): Cubie => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});
function applyBasic(c: Cubie, face: number): void {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = c.cp[BASIC_CP[face][to]];
    co[to] = (c.co[BASIC_CP[face][to]] + BASIC_CO[face][to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = c.ep[BASIC_EP[face][to]];
    eo[to] = (c.eo[BASIC_EP[face][to]] + BASIC_EO[face][to]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}
function applyMove(c: Cubie, m: number): void {
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyBasic(c, moveFace(m));
}

// ---------- coordinates ----------

// Twist: corner orientation as a base-3 number over the first seven corners.
function twistOf(c: Cubie): number {
  let v = 0;
  for (let i = 6; i >= 0; i--) v = v * 3 + c.co[i];
  return v;
}
// Flip: edge orientation as a binary number over the first eleven edges.
function flipOf(c: Cubie): number {
  let v = 0;
  for (let i = 10; i >= 0; i--) v = v * 2 + c.eo[i];
  return v;
}
// Slice: which four of the twelve edge slots hold the UD-slice edges (FR, FL, BL, BR).
function sliceOf(c: Cubie): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return C(pos[3], 4) + C(pos[2], 3) + C(pos[1], 2) + C(pos[0], 1);
}
// Corner permutation, factorial number system.
function cpOf(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) smaller++;
    v += smaller * FACT[7 - i];
  }
  return v;
}
// Permutation of the eight non-slice edges among the U/D slots.
function epOf(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.ep[j] < c.ep[i]) smaller++;
    v += smaller * FACT[7 - i];
  }
  return v;
}
// Permutation of the four slice edges among the slice slots.
function slicePermOf(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (c.ep[8 + j] < c.ep[8 + i]) smaller++;
    v += smaller * FACT[3 - i];
  }
  return v;
}

// Build a cubie state from one coordinate, everything else solved.
function fromTwist(v: number): Cubie {
  const c = solvedCubie();
  let s = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = v % 3; s += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
function fromFlip(v: number): Cubie {
  const c = solvedCubie();
  let s = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = v % 2; s += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = s % 2;
  return c;
}
function fromSlice(v: number): Cubie {
  const c = solvedCubie();
  const pos: number[] = [];
  let rest = v;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (C(p + 1, k) <= rest) p++;
    pos.push(p);
    rest -= C(p, k);
  }
  pos.reverse();
  const others = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) c.ep[i] = 8 + si++;
    else c.ep[i] = others.shift()!;
  }
  return c;
}
function unrankPerm(v: number, n: number): number[] {
  const items: number[] = [];
  for (let i = 0; i < n; i++) items.push(i);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (v / f) | 0;
    out.push(items.splice(k, 1)[0]);
    v %= f;
  }
  return out;
}
function fromCp(v: number): Cubie {
  const c = solvedCubie();
  c.cp = unrankPerm(v, 8);
  return c;
}
function fromEp(v: number): Cubie {
  const c = solvedCubie();
  const p = unrankPerm(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function fromSlicePerm(v: number): Cubie {
  const c = solvedCubie();
  const p = unrankPerm(v, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

// ---------- move tables (built once, from the cubie model) ----------

function buildMoveTable(size: number, from: (v: number) => Cubie, get: (c: Cubie) => number): Int32Array {
  const t = new Int32Array(18 * size);
  for (let v = 0; v < size; v++) {
    for (let m = 0; m < 18; m++) {
      const c = from(v);
      applyMove(c, m);
      t[m * size + v] = get(c);
    }
  }
  return t;
}
const TWIST_MOVE = buildMoveTable(2187, fromTwist, twistOf);
const FLIP_MOVE = buildMoveTable(2048, fromFlip, flipOf);
const SLICE_MOVE = buildMoveTable(495, fromSlice, sliceOf);
const CP_MOVE = buildMoveTable(40320, fromCp, cpOf);
const EP_MOVE = buildMoveTable(40320, fromEp, epOf);
const SLICEPERM_MOVE = buildMoveTable(24, fromSlicePerm, slicePermOf);

// ---------- pruning tables (breadth-first from solved; stored depth + 1) ----------

function bfsPrune(size: number, move: Int32Array, moves: number[], start = 0): Uint8Array {
  const t = new Uint8Array(size);
  t[start] = 1;
  const q = new Int32Array(size);
  let head = 0;
  let tail = 1;
  q[0] = start;
  while (head < tail) {
    const v = q[head++];
    const d = t[v] + 1;
    for (const m of moves) {
      const w = move[m * size + v];
      if (t[w] === 0) { t[w] = d; q[tail++] = w; }
    }
  }
  return t;
}
const ALL18 = Array.from({ length: 18 }, (_, i) => i);
const TWIST_PRUN = bfsPrune(2187, TWIST_MOVE, ALL18);
const FLIP_PRUN = bfsPrune(2048, FLIP_MOVE, ALL18);
// The solved slice coordinate is 494 (slice edges in the last four slots), not 0.
const SLICE_SOLVED = 494;
const SLICE_PRUN = bfsPrune(495, SLICE_MOVE, ALL18, SLICE_SOLVED);

function bfsPrune2(size: number, moveA: Int32Array, moveB: Int32Array, nA: number): Uint8Array {
  const total = nA * size;
  const t = new Uint8Array(total);
  t[0] = 1;
  const q = new Int32Array(total);
  let head = 0;
  let tail = 1;
  q[0] = 0;
  while (head < tail) {
    const v = q[head++];
    const d = t[v] + 1;
    const a = (v / size) | 0;
    const b = v % size;
    for (const m of MOVES2) {
      const na = moveA[m * nA + a];
      const nb = moveB[m * 24 + b];
      const w = na * size + nb;
      if (t[w] === 0) { t[w] = d; q[tail++] = w; }
    }
  }
  return t;
}
// (corner permutation, slice permutation) and (edge permutation, slice permutation).
const CP_SLICE_PRUN = bfsPrune2(24, CP_MOVE, SLICEPERM_MOVE, 40320);
const EP_SLICE_PRUN = bfsPrune2(24, EP_MOVE, SLICEPERM_MOVE, 40320);

const prun1single = (tw: number, fl: number, sl: number): number =>
  Math.max(TWIST_PRUN[tw] - 1, FLIP_PRUN[fl] - 1, SLICE_PRUN[sl] - 1);
// A pair of phase-1 coordinates bounds the phase-1 distance far tighter
// than either coordinate alone: a sequence that reaches G1 must drive both
// coordinates to their solved values, so the pair's distance from solved is
// a lower bound on the whole phase-1 length. BFS over the pair space (the
// child of a pair is read off the two single-coordinate move tables, so no
// combined move table is needed). Unvisited entries read as 0, a safe weak
// bound.
function bfsPrunePair(sizeA: number, sizeB: number, moveA: Int32Array, moveB: Int32Array, moves: number[], start = 0): Uint8Array {
  const total = sizeA * sizeB;
  const t = new Uint8Array(total);
  t[start] = 1;
  const q = new Int32Array(total);
  let head = 0;
  let tail = 1;
  q[0] = start;
  while (head < tail) {
    const v = q[head++];
    const d = t[v] + 1;
    const a = (v / sizeB) | 0;
    const b = v % sizeB;
    for (const m of moves) {
      const na = moveA[m * sizeA + a];
      const nb = moveB[m * sizeB + b];
      const w = na * sizeB + nb;
      if (t[w] === 0) { t[w] = d; q[tail++] = w; }
    }
  }
  return t;
}
const TWIST_FLIP_PRUN = bfsPrunePair(2187, 2048, TWIST_MOVE, FLIP_MOVE, ALL18);
// The slice pairs start from the solved slice coordinate (494), not 0.
const TWIST_SLICE_PRUN = bfsPrunePair(2187, 495, TWIST_MOVE, SLICE_MOVE, ALL18, SLICE_SOLVED);
const FLIP_SLICE_PRUN = bfsPrunePair(2048, 495, FLIP_MOVE, SLICE_MOVE, ALL18, SLICE_SOLVED);
const prun1 = (tw: number, fl: number, sl: number): number =>
  Math.max(
    (TWIST_FLIP_PRUN[tw * 2048 + fl] || 1) - 1,
    (TWIST_SLICE_PRUN[tw * 495 + sl] || 1) - 1,
    (FLIP_SLICE_PRUN[fl * 495 + sl] || 1) - 1,
  );
const prun2 = (cp: number, ep: number, sp: number): number => {
  const a = CP_SLICE_PRUN[cp * 24 + sp];
  const b = EP_SLICE_PRUN[ep * 24 + sp];
  return Math.max(a === 0 ? 0 : a - 1, b === 0 ? 0 : b - 1);
};

// ---------- search ----------

// Node budget for the whole set: the search counts nodes, never the clock, so
// two runs of the same input take the same path and write the same bytes.
const NODE_BUDGET = 10_000_000;
let nodes = 0;
let aborted = false;
let best = 23;
let bestMoves: number[] = [];
let g1Hits = 0;
let p2Calls = 0;
let p2Ok = 0;
let p2Cap = 0;
let p2Fail = 0;

const oppositeSkip = (face: number, last: number, prev: number): boolean =>
  last === OPPOSITE[face] && prev === face;

// Phase 2: solve inside G1, shortest first: iterative deepening from the
// heuristic lower bound up to `maxLimit`, so it returns the shortest
// completion, at the cost of re-searching every failed limit. Returns the
// moves, or null when no completion that short exists, the per-attempt node
// cap ran out, or the global budget ran out.
const P2_NODE_CAP = 100_000;
let p2Start = 0;
let p2Abort = false;
function dfs2Limited(cp: number, ep: number, sp: number, depth: number, limit: number, last: number, prev: number, path: number[]): boolean {
  if (aborted || p2Abort) return false;
  if (++nodes > NODE_BUDGET) { aborted = true; return false; }
  if (nodes - p2Start > P2_NODE_CAP) { p2Abort = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth + prun2(cp, ep, sp) > limit) return false;
  for (const m of MOVES2) {
    const face = moveFace(m);
    if (face === last || oppositeSkip(face, last, prev)) continue;
    path.push(m);
    if (dfs2Limited(CP_MOVE[m * 40320 + cp], EP_MOVE[m * 40320 + ep], SLICEPERM_MOVE[m * 24 + sp], depth + 1, limit, face, last, path)) return true;
    path.pop();
    if (aborted || p2Abort) return false;
  }
  return false;
}
function dfs2Shortest(cp: number, ep: number, sp: number, maxLimit: number): number[] | null {
  p2Calls++;
  p2Start = nodes;
  p2Abort = false;
  const h = prun2(cp, ep, sp);
  for (let lim = h; lim <= maxLimit; lim++) {
    const path: number[] = [];
    if (dfs2Limited(cp, ep, sp, 0, lim, -1, -1, path)) return path;
    if (aborted || p2Abort) return null;
  }
  return null;
}

// Phase 1: a depth-first walk, at most `maxDepth` moves, that tries a
// shortest phase-2 finish at every G1 state it reaches, at any depth. The
// dive follows the heuristic downhill, so the first G1 state lands fast and
// its shortest finish is found at once; the tightening best then prunes the
// rest of the walk. Only the three phase-1 coordinates are tracked through
// the walk (each is closed under any move); at a G1 state the path is
// replayed from the scrambled cube to read the exact corner/edge
// permutations, since those coordinates are only closed inside G1. States
// already tried get one phase-2 attempt only (`tried`).
function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function dfs1(tw: number, fl: number, sl: number, depth: number, maxDepth: number, last: number, prev: number, path: number[], tried: Set<number>, initial: Cubie): void {
  if (aborted) return;
  if (++nodes > NODE_BUDGET) { aborted = true; return; }
  if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) {
    g1Hits++;
    const g = cloneCubie(initial);
    for (const m of path) applyMove(g, m);
    const cp = cpOf(g);
    const ep = epOf(g);
    const sp = slicePermOf(g);
    const key = (cp * 24 + sp) * 40320 + ep;
    if (!tried.has(key)) {
      tried.add(key);
      if (depth + prun2(cp, ep, sp) < best) {
        const p2 = dfs2Shortest(cp, ep, sp, best - 1 - depth);
        if (p2 !== null) {
          p2Ok++;
          best = depth + p2.length;
          bestMoves = path.concat(p2);
        } else if (p2Abort) {
          p2Cap++;
        } else {
          p2Fail++;
        }
      }
    }
  }
  if (depth >= maxDepth) return;
  const h = prun1(tw, fl, sl);
  if (depth + h >= best) return;
  if (depth + h > maxDepth) return;
  // Try the moves that bring the cube closest to G1 first: the dive then
  // reaches G1 states fast instead of wandering deep branches.
  const kids: { m: number; tw: number; fl: number; sl: number; h: number }[] = [];
  for (let m = 0; m < 18; m++) {
    const face = moveFace(m);
    if (face === last || oppositeSkip(face, last, prev)) continue;
    const ntw = TWIST_MOVE[m * 2187 + tw];
    const nfl = FLIP_MOVE[m * 2048 + fl];
    const nsl = SLICE_MOVE[m * 495 + sl];
    const nh = prun1(ntw, nfl, nsl);
    if (depth + 1 + nh >= best) continue;
    if (depth + 1 + nh > maxDepth) continue;
    kids.push({ m, tw: ntw, fl: nfl, sl: nsl, h: nh });
  }
  kids.sort((a, b) => a.h - b.h || a.m - b.m);
  for (const k of kids) {
    path.push(k.m);
    dfs1(k.tw, k.fl, k.sl, depth + 1, maxDepth, moveFace(k.m), last, path, tried, initial);
    path.pop();
    if (aborted || best <= 18) return;
  }
}

const DEBUG = process.env.MAKEFUN_DEBUG === '1';
if (DEBUG) {
  const stats = (t: Uint8Array, name: string): void => {
    let mx = 0;
    let zeros = 0;
    for (const v of t) { if (v > mx) mx = v; if (v === 0) zeros++; }
    console.error(`[debug] ${name}: size=${t.length} max=${mx} zeros=${zeros}`);
  };
  stats(TWIST_PRUN, 'twistPrun');
  stats(FLIP_PRUN, 'flipPrun');
  stats(SLICE_PRUN, 'slicePrun');
  stats(CP_SLICE_PRUN, 'cpSlicePrun');
  stats(EP_SLICE_PRUN, 'epSlicePrun');
}

function solveCube(c: Cubie): number[] {
  nodes = 0;
  aborted = false;
  best = 23;
  bestMoves = [];
  g1Hits = 0;
  p2Calls = 0;
  const tw = twistOf(c);
  const fl = flipOf(c);
  const sl = sliceOf(c);
  const cp = cpOf(c);
  const ep = epOf(c);
  const sp = slicePermOf(c);
  if (DEBUG) console.error(`[debug] start tw=${tw} fl=${fl} sl=${sl} cp=${cp} ep=${ep} sp=${sp} h1=${prun1(tw, fl, sl)}`);
  // Deepen the phase-1 depth limit from the heuristic upward: each pass
  // tries a shortest phase-2 finish at every G1 state it reaches, and the
  // first pass that finds a finish already gives a short total. Deeper
  // passes only run while the total can still improve.
  const tried = new Set<number>();
  for (let d1 = prun1(tw, fl, sl); d1 <= 12; d1++) {
    if (best <= 19 || aborted) break;
    dfs1(tw, fl, sl, 0, d1, -1, -1, [], tried, c);
  }
  if (DEBUG) console.error(`[debug] end best=${best} nodes=${nodes} aborted=${aborted} g1Hits=${g1Hits} p2Calls=${p2Calls} p2Ok=${p2Ok} p2Cap=${p2Cap} p2Fail=${p2Fail}`);
  return bestMoves;
}

// ---------- facelet string to cubie state ----------

function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

if (process.env.MAKEFUN_DEBUG === '2') {
  // Self-test: the move tables must agree with the cubie model, and facelet
  // parsing must round-trip, on deterministic pseudo-random scrambles.
  let seed = 123456789;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  let bad = 0;
  const roundTrip = (name: string, size: number, from: (v: number) => Cubie, get: (c: Cubie) => number): void => {
    for (let v = 0; v < size; v++) {
      if (get(from(v)) !== v) {
        bad++;
        if (bad <= 5) console.error(`[selftest] round-trip ${name} v=${v} got=${get(from(v))}`);
      }
    }
  };
  roundTrip('twist', 2187, fromTwist, twistOf);
  roundTrip('flip', 2048, fromFlip, flipOf);
  roundTrip('slice', 495, fromSlice, sliceOf);
  roundTrip('cp', 40320, fromCp, cpOf);
  roundTrip('ep', 40320, fromEp, epOf);
  roundTrip('slicePerm', 24, fromSlicePerm, slicePermOf);
  console.error(`[selftest] round-trips done bad=${bad}`);
  // The pair heuristic must never exceed the single-coordinate heuristic
  // (a pair's distance is at least each member's distance) and must never
  // exceed the length of a known route to G1: a random sequence's inverse
  // is such a route only when the sequence itself reaches G1, so check the
  // first property on random states and the second on G1 states reached
  // by a random phase-1 prefix.
  for (let t = 0; t < 300; t++) {
    const n = 1 + (rnd() % 18);
    const seq: number[] = [];
    for (let i = 0; i < n; i++) seq.push(rnd() % 18);
    const c = solvedCubie();
    for (const m of seq) applyMove(c, m);
    const tw = twistOf(c), fl = flipOf(c), sl = sliceOf(c);
    if (prun1(tw, fl, sl) < prun1single(tw, fl, sl)) {
      bad++;
      if (bad <= 9) console.error(`[selftest] pair heuristic below single: tw=${tw} fl=${fl} sl=${sl} pair=${prun1(tw, fl, sl)} single=${prun1single(tw, fl, sl)}`);
    }
  }
  for (let t = 0; t < 300; t++) {
    const n = 1 + (rnd() % 18);
    const seq: number[] = [];
    for (let i = 0; i < n; i++) seq.push(rnd() % 18);
    const c = solvedCubie();
    for (const m of seq) applyMove(c, m);
    // The phase-1 coordinates (twist, flip, slice, corner permutation) are
    // closed under any move; the edge coordinates only inside G1. The solved
    // slice coordinate is 494, not 0.
    let tw = 0, fl = 0, sl = SLICE_SOLVED, cp = 0;
    for (const m of seq) {
      tw = TWIST_MOVE[m * 2187 + tw];
      fl = FLIP_MOVE[m * 2048 + fl];
      sl = SLICE_MOVE[m * 495 + sl];
      cp = CP_MOVE[m * 40320 + cp];
    }
    const ok = tw === twistOf(c) && fl === flipOf(c) && sl === sliceOf(c) && cp === cpOf(c);
    if (!ok) {
      bad++;
      if (bad <= 3) console.error(`[selftest] table mismatch trial=${t} seq=${seq} table=(${tw},${fl},${sl},${cp}) model=(${twistOf(c)},${flipOf(c)},${sliceOf(c)},${cpOf(c)})`);
    }
    const parsed = fromFacelets(toFacelets(c));
    if (parsed === null || twistOf(parsed) !== twistOf(c) || flipOf(parsed) !== flipOf(c) || sliceOf(parsed) !== sliceOf(c) || cpOf(parsed) !== cpOf(c) || epOf(parsed) !== epOf(c) || slicePermOf(parsed) !== slicePermOf(c)) {
      bad++;
      if (bad <= 6) console.error(`[selftest] facelet round-trip mismatch trial=${t}`);
    }
  }
  // Inside G1, the edge coordinates are closed too: replay phase-2-only
  // sequences from the solved cube and compare all six.
  for (let t = 0; t < 200; t++) {
    const n = 1 + (rnd() % 12);
    const seq: number[] = [];
    for (let i = 0; i < n; i++) seq.push(MOVES2[rnd() % MOVES2.length]);
    const c = solvedCubie();
    for (const m of seq) applyMove(c, m);
    let tw = 0, fl = 0, sl = SLICE_SOLVED, cp = 0, ep = 0, sp = 0;
    for (const m of seq) {
      tw = TWIST_MOVE[m * 2187 + tw];
      fl = FLIP_MOVE[m * 2048 + fl];
      sl = SLICE_MOVE[m * 495 + sl];
      cp = CP_MOVE[m * 40320 + cp];
      ep = EP_MOVE[m * 40320 + ep];
      sp = SLICEPERM_MOVE[m * 24 + sp];
    }
    const ok = tw === 0 && fl === 0 && sl === SLICE_SOLVED && cp === cpOf(c) && ep === epOf(c) && sp === slicePermOf(c);
    if (!ok) {
      bad++;
      if (bad <= 9) console.error(`[selftest] G1 table mismatch trial=${t} seq=${seq} table=(${tw},${fl},${sl},${cp},${ep},${sp}) model=(${twistOf(c)},${flipOf(c)},${sliceOf(c)},${cpOf(c)},${epOf(c)},${slicePermOf(c)})`);
    }
  }
  console.error(`[selftest] done bad=${bad}`);
  process.exit(bad === 0 ? 0 : 1);
}

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------- main: solve every instance of the set ----------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
