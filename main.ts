// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
// Written from scratch in this session: a Kociemba two-phase solver.
// Phase 1 drives the cube into subgroup H (all edges oriented, all corners
// oriented, E-slice edges in the E slice); phase 2 solves inside H with only
// U/D quarter turns and R/L/F/B half turns. Both phases are IDA* searches
// guided by pruning tables built at start-up by breadth-first search.
// The 18 face turns are the competition's own definitions (the subject's
// cube.mjs, shared by the generator and the checker): faces U,R,F,D,L,B,
// a move is face*3 + power (0 quarter, 1 half, 2 counter-quarter).
// Deterministic: search effort is bounded by fixed node counts only -- no
// clock, no randomness, no network, no files outside /input and /output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- moves
const FACES = 'URFDLB';
// The six quarter turns as cubie permutations / orientation deltas.
// cp[to] = corner that moves into position `to`; co[to] added mod 3, and
// likewise ep/eo for edges (mod 2). Corner order URF UFL ULB UBR DFR DLF
// DBL DRB; edge order UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
// Compose two cubie moves: apply a, then b.
function composeMove(a, b) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = b.cp[to]; cp[to] = a.cp[f]; co[to] = (a.co[f] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = b.ep[to]; ep[to] = a.ep[f]; eo[to] = (a.eo[f] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
// MOVES[m], m = face*3 + power. INV[m] undoes m.
const MOVES = [];
const INV = new Array(18);
for (let f = 0; f < 6; f++) {
  let cur = BASIC[f];
  MOVES[f * 3] = cur;
  cur = composeMove(cur, BASIC[f]); MOVES[f * 3 + 1] = cur;
  cur = composeMove(cur, BASIC[f]); MOVES[f * 3 + 2] = cur;
}
for (let m = 0; m < 18; m++) INV[m] = (m % 3 === 1) ? m : (m % 3 === 0 ? m + 2 : m - 2);
const MOVE_NAME = [];
for (let m = 0; m < 18; m++) MOVE_NAME[m] = FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// Opposite face pairs: U-D, R-L, F-B.
const OPP = [3, 4, 5, 0, 1, 2];
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ------------------------------------------------------- small tables
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 4; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (k > n) CNK[n][k] = 0;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
// Facelet indices of each cubie (spec header): facelet n of face X is
// 9*index(X) + n - 1 with faces in U,R,F,D,L,B order.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];

// ------------------------------------------------------- coordinates
// twist: corner orientation, 0..2186 (base-3 digits of co[0..6])
function twistOf(co) {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + co[i];
  return idx;
}
function twistToCo(idx) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = idx % 3; s += co[i]; idx = (idx / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
// flip: edge orientation, 0..2047 (bits of eo[0..10])
function flipOf(eo) {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i];
  return idx;
}
function flipToEo(idx) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = idx % 2; s += eo[i]; idx = (idx / 2) | 0; }
  eo[11] = s % 2;
  return eo;
}
// slice: sorted positions of the 4 E-slice edges (values 8..11), 0..494.
// Numbered so the solved cube (slice edges at positions 8,9,10,11) is 0.
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4]);
}
function sliceToEp(idx) {
  const pos = [];
  let rem = 494 - idx;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (CNK[n + 1][k] <= rem) n++;
    pos.unshift(n);
    rem -= CNK[n][k];
  }
  const ep = new Array(12);
  let si = 0; let ui = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) ep[i] = 8 + si++;
    else ep[i] = ui++;
  }
  return ep;
}
// permutation index (factorial number system) for n distinct values 0..n-1.
function permToIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    p[i] = avail.splice(c, 1)[0];
  }
  return p;
}

// Apply move m to cubie arrays in place (scratch buffers, no allocation).
const _cp = new Array(8); const _co = new Array(8);
const _ep = new Array(12); const _eo = new Array(12);
function applyMoveSt(st, m) {
  const M = MOVES[m];
  for (let to = 0; to < 8; to++) { const f = M.cp[to]; _cp[to] = st.cp[f]; _co[to] = (st.co[f] + M.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = M.ep[to]; _ep[to] = st.ep[f]; _eo[to] = (st.eo[f] + M.eo[to]) % 2; }
  for (let i = 0; i < 8; i++) { st.cp[i] = _cp[i]; st.co[i] = _co[i]; }
  for (let i = 0; i < 12; i++) { st.ep[i] = _ep[i]; st.eo[i] = _eo[i]; }
}
function solvedState() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// ------------------------------------------------------- move tables
// twistMove[2187*18], flipMove[2048*18], sliceMove[495*18]
const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
{
  const st = solvedState();
  for (let t = 0; t < 2187; t++) {
    st.co = twistToCo(t);
    for (let m = 0; m < 18; m++) {
      applyMoveSt(st, m); twistMove[t * 18 + m] = twistOf(st.co); applyMoveSt(st, INV[m]);
    }
    st.cp = [0, 1, 2, 3, 4, 5, 6, 7]; st.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; st.eo = new Array(12).fill(0);
  }
  for (let f = 0; f < 2048; f++) {
    st.eo = flipToEo(f);
    for (let m = 0; m < 18; m++) {
      applyMoveSt(st, m); flipMove[f * 18 + m] = flipOf(st.eo); applyMoveSt(st, INV[m]);
    }
    st.cp = [0, 1, 2, 3, 4, 5, 6, 7]; st.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; st.co = new Array(8).fill(0);
  }
  for (let s = 0; s < 495; s++) {
    st.ep = sliceToEp(s);
    for (let m = 0; m < 18; m++) {
      applyMoveSt(st, m); sliceMove[s * 18 + m] = sliceOf(st.ep); applyMoveSt(st, INV[m]);
    }
    st.cp = [0, 1, 2, 3, 4, 5, 6, 7]; st.co = new Array(8).fill(0); st.eo = new Array(12).fill(0);
  }
}
// Phase-2 move tables (10 moves): cpMove2[40320*10], epMove2[40320*10], spMove2[24*10]
const cpMove2 = new Uint16Array(40320 * 10);
const epMove2 = new Uint16Array(40320 * 10);
const spMove2 = new Uint8Array(24 * 10);
{
  const st = solvedState();
  for (let c = 0; c < 40320; c++) {
    st.cp = indexToPerm(c, 8);
    for (let pi = 0; pi < 10; pi++) {
      applyMoveSt(st, P2[pi]); cpMove2[c * 10 + pi] = permToIndex(st.cp, 8); applyMoveSt(st, INV[P2[pi]]);
    }
    st.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; st.co = new Array(8).fill(0); st.eo = new Array(12).fill(0);
  }
  for (let e = 0; e < 40320; e++) {
    st.ep = indexToPerm(e, 8).concat([8, 9, 10, 11]);
    for (let pi = 0; pi < 10; pi++) {
      applyMoveSt(st, P2[pi]); epMove2[e * 10 + pi] = permToIndex(st.ep.slice(0, 8), 8); applyMoveSt(st, INV[P2[pi]]);
    }
    st.cp = [0, 1, 2, 3, 4, 5, 6, 7]; st.co = new Array(8).fill(0); st.eo = new Array(12).fill(0);
  }
  for (let s = 0; s < 24; s++) {
    st.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(indexToPerm(s, 4).map((v) => v + 8));
    for (let pi = 0; pi < 10; pi++) {
      applyMoveSt(st, P2[pi]); spMove2[s * 10 + pi] = permToIndex(st.ep.slice(8, 12).map((v) => v - 8), 4); applyMoveSt(st, INV[P2[pi]]);
    }
    st.cp = [0, 1, 2, 3, 4, 5, 6, 7]; st.co = new Array(8).fill(0); st.eo = new Array(12).fill(0);
  }
}

// ------------------------------------------------------- pruning tables
// BFS distances. Phase 1 uses max(twistSlice, flipSlice);
// phase 2 uses max(cpSp, epSp).
function buildPrune(moveA, nA, moveB, nB, nMoves) {
  const n = nA * nB;
  const dist = new Uint8Array(n).fill(255);
  const q = new Int32Array(n);
  dist[0] = 0; q[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const cur = q[head++];
    const d = dist[cur];
    const a = (cur / nB) | 0; const b = cur % nB;
    for (let m = 0; m < nMoves; m++) {
      const nxt = moveA[a * nMoves + m] * nB + moveB[b * nMoves + m];
      if (dist[nxt] === 255) { dist[nxt] = d + 1; q[tail++] = nxt; }
    }
  }
  return dist;
}
const pruneTwistSlice = buildPrune(twistMove, 2187, sliceMove, 495, 18);
const pruneFlipSlice = buildPrune(flipMove, 2048, sliceMove, 495, 18);
const pruneTwistFlip = buildPrune(twistMove, 2187, flipMove, 2048, 18);
const pruneCpSp = buildPrune(cpMove2, 40320, spMove2, 24, 10);
const pruneEpSp = buildPrune(epMove2, 40320, spMove2, 24, 10);

// ------------------------------------------------------- facelets -> cubie
function faceletsToCube(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0) return null;
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0) return null;
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ------------------------------------------------------- search
// Node budgets are fixed constants: the run is deterministic and the wall
// budget is spent by work, never by the clock.
const PER_CUBE_NODES = 1500000;
const GLOBAL_NODES = 15000000;
const T_MAX = 22;
const P1_MAX_DEPTH = 12;
const POOL_CAP = 300;

let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let foundMoves = null;
// Per-leaf phase-2 effort cap (node count at which the current dfs2 call
// gives up on that leaf). 0 disables it.
let leafNodeLimit = 0;
let leafCapped = false;
// Pool collection's own node ceiling and stop flag: collection must never
// eat the budget phase A needs, and tripping it is not a global abort.
let collectLimit = 0;
let collectStop = false;

function h1(twist, flip, slice) {
  const a = pruneTwistSlice[twist * 495 + slice];
  const b = pruneFlipSlice[flip * 495 + slice];
  const c = pruneTwistFlip[twist * 2048 + flip];
  let h = a > b ? a : b;
  return c > h ? c : h;
}
function h2(cp, ep, sp) {
  const a = pruneCpSp[cp * 24 + sp];
  const b = pruneEpSp[ep * 24 + sp];
  return a > b ? a : b;
}

// Phase-2 DFS: solve from (cp, ep, sp) within depthLeft moves.
// moves2 accumulates phase-2 move indices (into P2). Returns true on solve.
// Gives up on the leaf (false, leafCapped set) past leafNodeLimit.
function dfs2(cp, ep, sp, depthLeft, prevFace, moves2) {
  if (aborted) return false;
  if (++nodes > nodeLimit) { aborted = true; return false; }
  if (leafNodeLimit > 0 && nodes > leafNodeLimit) { leafCapped = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depthLeft === 0) return false;
  if (h2(cp, ep, sp) > depthLeft) return false;
  for (let pi = 0; pi < 10; pi++) {
    const m = P2[pi];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP[f] === prevFace && prevFace > f) continue;
    moves2.push(m);
    if (dfs2(cpMove2[cp * 10 + pi], epMove2[ep * 10 + pi], spMove2[sp * 10 + pi], depthLeft - 1, f, moves2)) return true;
    moves2.pop();
    if (aborted || leafCapped) return false;
  }
  return false;
}

// Phase-1 DFS to depth maxDepth, checking subgroup H at every node: when a
// node is in H, phase 2 is tried at once with what the total budget T allows
// (d2 = T - depth used). The first working leaf ends the search, so the
// phase-1 tree is never enumerated in full. st holds the live cubie state.
// Returns true when foundMoves is set.
function dfs1(st, twist, flip, slice, depthLeft, prevFace, moves1, maxDepth, totalMax) {
  if (aborted) return false;
  if (++nodes > nodeLimit) { aborted = true; return false; }
  const used = maxDepth - depthLeft;
  if (twist === 0 && flip === 0 && slice === 0) {
    const cp = permToIndex(st.cp, 8);
    const ep = permToIndex(st.ep.slice(0, 8), 8);
    const sp = permToIndex(st.ep.slice(8, 12).map((v) => v - 8), 4);
    const d2 = totalMax - used;
    if (d2 >= 0 && h2(cp, ep, sp) <= d2) {
      const moves2 = [];
      if (dfs2(cp, ep, sp, d2, prevFace, moves2)) {
        foundMoves = moves1.concat(moves2);
        return true;
      }
      if (aborted) return false;
    }
  }
  if (depthLeft === 0) return false;
  if (h1(twist, flip, slice) > depthLeft) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP[f] === prevFace && prevFace > f) continue;
    moves1.push(m);
    applyMoveSt(st, m);
    const ok = dfs1(st, twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depthLeft - 1, f, moves1, maxDepth, totalMax);
    applyMoveSt(st, INV[m]);
    moves1.pop();
    if (ok) return true;
    if (aborted) return false;
  }
  return false;
}

// Collect phase-1 leaves at exactly depth `depthLeft` (H states only), up
// to `cap` leaves, then stop: leaves are plentiful at depth 11-12, so the
// walk ends long before the tree is exhausted. st is restored on return.
function collectExact(st, twist, flip, slice, depthLeft, prevFace, moves1, leaves, cap) {
  if (aborted || collectStop || leaves.length >= cap) return;
  if (++nodes > nodeLimit) { aborted = true; return; }
  if (collectLimit > 0 && nodes > collectLimit) { collectStop = true; return; }
  if (depthLeft === 0) {
    if (twist === 0 && flip === 0 && slice === 0) {
      leaves.push({
        depth: moves1.length,
        moves: moves1.slice(),
        lastFace: prevFace,
        cp: permToIndex(st.cp, 8),
        ep: permToIndex(st.ep.slice(0, 8), 8),
        sp: permToIndex(st.ep.slice(8, 12).map((v) => v - 8), 4),
        h2min: 0,
        failedD2: -1,
      });
    }
    return;
  }
  if (h1(twist, flip, slice) > depthLeft) return;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP[f] === prevFace && prevFace > f) continue;
    moves1.push(m);
    applyMoveSt(st, m);
    collectExact(st, twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depthLeft - 1, f, moves1, leaves, cap);
    applyMoveSt(st, INV[m]);
    moves1.pop();
    if (aborted || collectStop || leaves.length >= cap) return;
  }
}

// Try one leaf's phase 2 within d2 moves, under a per-leaf node cap.
// Returns the full move list, or null. completedFlag reports whether the
// phase-2 search ran to completion (false when it hit the leaf cap).
function tryLeaf(leaf, d2, leafCap) {
  if (d2 < leaf.h2min) return null;
  if (d2 <= leaf.failedD2) return null;
  leafCapped = false;
  leafNodeLimit = nodes + leafCap;
  const moves2 = [];
  const ok = dfs2(leaf.cp, leaf.ep, leaf.sp, d2, leaf.lastFace, moves2);
  leafNodeLimit = 0;
  if (aborted) return null;
  if (ok) return leaf.moves.concat(moves2);
  if (!leafCapped) leaf.failedD2 = d2;
  return null;
}

// The inverse cube: applying it after the cube restores solved.
function invertCube(c) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}
// Invert a move sequence: reverse it and invert each move.
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = INV[moves[moves.length - 1 - i]];
  return out;
}

function solveCube(cube, budget) {
  // Main attempt with 70% of the cube's budget.
  const r1 = solveOne(cube, Math.floor(budget * 0.7));
  let best = r1.moves;
  let used = r1.nodes;
  // Second attempt on the inverse cube with what is left: two-phase is not
  // symmetric, so the inverse often yields a shorter solution; invert it
  // back. Only worth it when the main result can still improve, or failed.
  if (used < budget && (best === null || best.length >= 21)) {
    const r2 = solveOne(invertCube(cube), budget - used);
    used += r2.nodes;
    if (r2.moves !== null) {
      const cand = invertMoves(r2.moves);
      if (best === null || cand.length < best.length) best = cand;
    }
  }
  return { moves: best, nodes: used };
}

function solveOne(cube, budget) {
  const twist0 = twistOf(cube.co);
  const flip0 = flipOf(cube.eo);
  const slice0 = sliceOf(cube.ep);
  const startH1 = h1(twist0, flip0, slice0);
  const st = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
  nodes = 0;
  nodeLimit = budget;
  aborted = false;
  // Leaf pool: phase-1 states in H at depths startH1..12 (cheap trees first).
  // Collection stops at 35% of the cube's node budget: the pool is a means,
  // not the goal, and phase A must keep most of the budget.
  const pool = [];
  collectLimit = Math.floor(budget * 0.35);
  collectStop = false;
  for (let d1 = startH1; d1 <= P1_MAX_DEPTH; d1++) {
    if (collectStop) break;
    const leaves = [];
    collectExact(st, twist0, flip0, slice0, d1, -1, [], leaves, POOL_CAP);
    if (aborted) break;
    for (const leaf of leaves) {
      leaf.h2min = h2(leaf.cp, leaf.ep, leaf.sp);
      pool.push(leaf);
    }
  }
  collectLimit = 0;
  // Phase A: first solution, total at most T_MAX, from the pool.
  let best = null;
  pool.sort((a, b) => (a.depth + a.h2min) - (b.depth + b.h2min));
  for (const leaf of pool) {
    const d2 = T_MAX - leaf.depth;
    const sol = tryLeaf(leaf, d2, 1000);
    if (sol !== null) { best = sol; break; }
    if (aborted) break;
  }
  if (best === null && !aborted) {
    // Fallback: the interleaved walk, which ranges over the whole tree.
    foundMoves = null;
    if (dfs1(st, twist0, flip0, slice0, P1_MAX_DEPTH, -1, [], P1_MAX_DEPTH, T_MAX)) best = foundMoves;
  }
  if (best === null) return { moves: null, nodes };
  // Phase B: shorten using the pool. A leaf that completed phase 2 without
  // success at depth d2 cannot succeed at any smaller depth (failedD2).
  let improved = true;
  while (improved && !aborted) {
    improved = false;
    const limit = best.length - 1;
    pool.sort((a, b) => (a.depth + a.h2min) - (b.depth + b.h2min));
    for (const leaf of pool) {
      const d2 = limit - leaf.depth;
      if (d2 < 0) continue;
      const sol = tryLeaf(leaf, d2, 1000);
      if (sol !== null) { best = sol; improved = true; break; }
      if (aborted) break;
    }
  }
  // Final sweep: the interleaved walk ranges over leaves the pool did not
  // collect. One total at a time, while the node budget lasts; a run that
  // finishes without finding one proves that total impossible.
  while (!aborted && nodes < nodeLimit) {
    const T = best.length - 1;
    if (T < startH1) break;
    foundMoves = null;
    const maxD = T < P1_MAX_DEPTH ? T : P1_MAX_DEPTH;
    const ok = dfs1(st, twist0, flip0, slice0, maxD, -1, [], maxD, T);
    if (aborted) break;
    if (ok) { best = foundMoves; continue; }
    break;
  }
  return { moves: best, nodes };
}

// ------------------------------------------------------- main
const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(INPUT).sort();
let spent = 0;
for (const id of ids) {
  const cubeText = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
  const cube = faceletsToCube(cubeText);
  let moves = null;
  if (cube !== null) {
    const remaining = GLOBAL_NODES - spent;
    const budget = remaining > PER_CUBE_NODES ? PER_CUBE_NODES : Math.max(200000, remaining);
    const res = solveCube(cube, budget);
    moves = res.moves;
    spent += res.nodes;
  }
  const text = moves === null ? '\n' : moves.map((m) => MOVE_NAME[m]).join(' ') + '\n';
  const dir = join(OUTPUT, id);
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o755);
  const file = join(dir, 'solution.txt');
  writeFileSync(file, text, 'utf8');
  chmodSync(file, 0o644);
}
