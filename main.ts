// Nonogram solver: exact line propagation, probing, and depth-first search.
//
// Strategy (written from scratch for this bounty):
//  - Every row and column clue is solved exactly with a forward/backward
//    dynamic program: a cell is forced when every arrangement of its line
//    agrees on it. Lines are re-solved to a fixed point (propagation).
//  - Probing then tries each unknown cell both ways; a value that makes
//    propagation contradict is ruled out, and cells both trials agree on
//    are fixed. This is what cracks the medium puzzles.
//  - Whatever is left is searched depth-first, one cell at a time, with
//    propagation at every node. Work is counted in line solves (never in
//    wall-clock time), so two runs always write the same bytes.
//  - A puzzle that is not finished in its work budget is still answered
//    with its partial grid (unknown cells written empty): a valid answer
//    in the stated format, worth 0 points but never missing.
//
// Input:  /input/<id>/puzzle.txt  ("<width> <height>", then one line of
//         block lengths per row, then one per column; "0" is an empty clue)
// Output: /output/<id>/solution.txt ('#' filled, '.' empty, one line a row)
// Node 22, standard library only, no network, no clock, no randomness.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Puzzle = { width: number; height: number; rows: number[][]; cols: number[][] };

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(/\s+/).map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

/** The block lengths of one line of cells (1 = filled). */
function lineClue(cells: Int8Array | number[]): number[] {
  const out: number[] = [];
  let run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function sameClue(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * One line solved exactly. `line` holds UNKNOWN/FILLED/EMPTY per cell and
 * `clue` its block lengths. Writes every cell all fitting arrangements
 * agree on into `out` (leaving the rest UNKNOWN) and answers true, or
 * answers false when no arrangement fits at all.
 *
 * Forward table fwd[j][i]: the first j blocks fit in the first i cells.
 * Backward table bwd[j][i]: blocks j..k-1 fit in cells [i, L). A cell may
 * be empty when some split (j blocks before it, the rest after it) works,
 * and may be filled when some block can cover it with fitting sides.
 */
function solveLine(line: Int8Array, clue: number[], out: Int8Array): boolean {
  const L = line.length;
  const k = clue.length;
  // Prefix counts, so "no EMPTY in [a, b)" and "no FILLED in [a, b)" are O(1).
  const emptyBefore = new Int32Array(L + 1);
  const filledBefore = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const rangeEmpty = (a: number, b: number) => emptyBefore[b] - emptyBefore[a] === 0;
  const rangeFilled = (a: number, b: number) => filledBefore[b] - filledBefore[a] === 0;

  const W = L + 1;
  const fwd = new Uint8Array((k + 1) * W);
  // Zero blocks: the prefix must hold no filled cell.
  for (let i = 0; i <= L; i++) fwd[i] = rangeFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      // Cell i-1 empty: first j blocks in the first i-1 cells.
      let ok = line[i - 1] !== FILLED && fwd[base + i - 1] === 1;
      if (!ok) {
        // Block j-1 ends at i: it occupies [i-len, i).
        const s = i - len;
        if (s >= 0 && rangeEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W + L] !== 1) return false;

  const bwd = new Uint8Array((k + 1) * (L + 2));
  const W2 = L + 2;
  // All blocks placed: the suffix must hold no filled cell.
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = rangeFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      // Cell i empty: blocks j.. fit from i+1.
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        // Block j starts at i: it occupies [i, i+len).
        const e = i + len;
        if (e <= L && rangeEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  // A cell may be empty when some j blocks fit before it and the rest after.
  const canEmpty = new Uint8Array(L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  // A cell may be filled when some block covers it with fitting sides.
  const canFill = new Uint8Array(L);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!rangeEmpty(s, s + len)) continue;
      const left = j === 0 ? rangeFilled(0, s) : s >= 1 && line[s - 1] !== FILLED && fwd[j * W + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? rangeFilled(e, L) : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      for (let c = s; c < e; c++) canFill[c] = 1;
    }
  }
  for (let c = 0; c < L; c++) {
    const f = canFill[c] === 1;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/**
 * Line solving to a fixed point on `grid` (changed in place). Only the
 * dirty lines are re-solved; a solved line marks its crossing lines
 * dirty. Answers 'solved' | 'stuck' | 'contradiction' and the line solves
 * spent. `budget` caps the work: past it the answer is 'stuck'.
 */
function propagate(
  p: Puzzle,
  grid: Int8Array,
  budget: number,
  dirtyRows: Uint8Array | null = null,
  dirtyCols: Uint8Array | null = null,
): { status: 'solved' | 'stuck' | 'contradiction'; work: number } {
  const { width: W, height: H, rows, cols } = p;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  let work = 0;
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(rowBuf, rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(colBuf, cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  // A grid with no unknown cell left is solved only if every line fits;
  // full lines were skipped above, so check them all now.
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  for (let y = 0; y < H; y++) {
    if (!sameClue(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return { status: 'contradiction', work };
  }
  for (let x = 0; x < W; x++) {
    const col: number[] = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!sameClue(lineClue(col), cols[x])) return { status: 'contradiction', work };
  }
  return { status: 'solved', work };
}

/** One trial: `grid` copied, one cell set, propagated from its line only. */
function trial(
  p: Puzzle,
  grid: Int8Array,
  cell: number,
  value: number,
  budget: number,
): { grid: Int8Array; status: 'solved' | 'stuck' | 'contradiction'; work: number } {
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(p.height);
  const dc = new Uint8Array(p.width);
  dr[(cell / p.width) | 0] = 1;
  dc[cell % p.width] = 1;
  const r = propagate(p, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

/**
 * Probing on `grid` (changed in place): propagate, then try every unknown
 * cell filled and empty. A value that contradicts is ruled out (the other
 * is set); cells both trials agree on are set too. Repeats until a full
 * pass moves nothing.
 */
function probe(
  p: Puzzle,
  grid: Int8Array,
  budget: number,
): { status: 'solved' | 'stuck' | 'contradiction'; work: number } {
  let work = 0;
  let r = propagate(p, grid, budget);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(p, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === 'solved') {
        grid.set(a.grid);
        return { status: 'solved', work };
      }
      const b = trial(p, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: 'stuck', work };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return { status: 'contradiction', work };
      }
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          const rr = propagate(p, grid, budget - work);
          work += rr.work;
          if (rr.status !== 'stuck') return { status: rr.status, work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

/** The unknown cell to branch on: the first unknown cell of the line with the fewest unknown cells. */
function branchCell(p: Puzzle, grid: Int8Array): number {
  const { width: W, height: H } = p;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/**
 * Depth-first search for one solution. `probing` turns probing on at every
 * node (stronger, slower per node); without it only propagation runs.
 * Work is counted in line solves against `budget`; past it the search
 * stops and answers null. Deterministic: no clock, no randomness.
 */
function search(
  p: Puzzle,
  budget: number,
  probing: boolean,
  start: Int8Array | null = null,
): { grid: Int8Array | null; work: number } {
  let work = 0;
  let out = false;
  const settle = (grid: Int8Array): 'solved' | 'stuck' | 'contradiction' => {
    const r = probing ? probe(p, grid, budget - work) : propagate(p, grid, budget - work);
    work += r.work;
    if (work > budget) out = true;
    return r.status;
  };
  const visit = (grid: Int8Array): Int8Array | null => {
    if (out) return null;
    const status = settle(grid);
    if (out || status === 'contradiction') return null;
    if (status === 'solved') return grid;
    const cell = branchCell(p, grid);
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      const res = visit(g);
      if (res) return res;
      if (out) return null;
    }
    return null;
  };
  const grid = visit(start ? start.slice() : new Int8Array(p.width * p.height));
  return { grid, work };
}

/** Work budget (line solves) for one puzzle, by its larger side. */
function budgetFor(p: Puzzle): number {
  const s = Math.max(p.width, p.height);
  if (s <= 30) return 50000;
  if (s <= 50) return 120000;
  return 50000;
}

const GLOBAL_BUDGET = 450000;
let totalWork = 0;

/** Solve one puzzle; always returns a grid (partial when unsolved). */
function solvePuzzle(p: Puzzle, budget: number): Int8Array {
  const grid = new Int8Array(p.width * p.height);
  // Root probing first: it alone finishes the easy puzzles and shrinks
  // the medium ones to a handful of unknown cells.
  const r = probe(p, grid, budget);
  totalWork += r.work;
  if (r.status === 'solved') return grid;
  if (r.work >= budget) return grid;
  const s = search(p, budget - r.work, true, grid);
  totalWork += s.work;
  return s.grid ?? grid;
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const out: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(I).sort()) {
  let text: string;
  try {
    text = readFileSync(join(I, id, 'puzzle.txt'), 'utf8');
  } catch {
    continue;
  }
  const p = parsePuzzle(text);
  let grid: Int8Array;
  if (totalWork >= GLOBAL_BUDGET) {
    // Out of work budget: answer with the line-solved partial grid.
    grid = new Int8Array(p.width * p.height);
    propagate(p, grid, 500);
  } else {
    grid = solvePuzzle(p, Math.min(budgetFor(p), GLOBAL_BUDGET - totalWork));
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(p, grid));
}
