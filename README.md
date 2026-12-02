# Nonogram Solver

Entry for https://make.fun/bounty/nonogram-solver-01-run-20261202 — build the
best nonogram solver. One program (`main.ts`, Node 22, standard library only)
answers all 10 puzzles of a set in a single run.

## How it solves

- **Exact line solving.** Each row and column clue is solved exactly with a
  forward/backward dynamic program: a cell is forced when every arrangement
  of its line agrees on it. Lines are re-solved to a fixed point
  (propagation), with dirty-line tracking so only changed lines are redone.
- **Probing.** Every unknown cell is tried filled and empty; a value that
  makes propagation contradict is ruled out, and cells both trials agree on
  are fixed. This is what cracks the medium puzzles that line solving alone
  leaves unfinished.
- **Depth-first search.** Whatever is left is searched one cell at a time,
  branching on the first unknown cell of the line with the fewest unknowns,
  with propagation at every node.
- **Deterministic work budgets.** Work is counted in line solves, never in
  wall-clock time, so two executions write the same bytes. Each puzzle gets
  a budget by size, and the whole set a global budget; a puzzle that is not
  finished in its budget is still answered with its partial grid (unknown
  cells written empty), so every instance is always answered in format.

## Practice set results (kit `grade-local`, driver process)

- Score **600,000** — i001–i006 solved (1,000,000 each), i007–i010 unanswered
  in their budgets (0 each); all 10 instances answered in format (passed).
- House baseline line-guess 1.0.0 scores **200,000** on the same set.
- Two executions: 13.6 s and 13.2 s of the 60 s wall budget; the regrade
  reproduced the outputs byte for byte (deterministic).
