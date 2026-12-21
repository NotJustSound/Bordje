# Canvas performance baseline

Run `npm run perf:boards` to generate three ordinary, openable boards in
`test-results/performance-boards/`:

| Board                     | Objects | Connections |
| ------------------------- | ------: | ----------: |
| `objects.bordje.json`     |   1,000 |           0 |
| `connections.bordje.json` |     100 |       2,000 |
| `mixed.bordje.json`       |   1,000 |       2,000 |

The connections workload needs endpoint objects. All fixtures have fixed UUIDs,
grid positions, colours, elbow routes and a label on every fifth connection.
Connections use distinct directed endpoint pairs without self loops. No layout
engine or randomness runs during generation. Generated boards are disposable;
generation replaces these files, so save manual edits elsewhere.

Run `npm run test:performance` to build the current canvas and benchmark each board
three times, serially in Chromium at 1280 × 800 with bundling enabled. Install the
browser first with `npx playwright install chromium` if needed. The existing
`BORDJE_CHROMIUM_PATH` override also works. For a quick smoke run, use
`npm run test:performance -- --repeat-each=1`.

The default run starts at Fit View. Use `BORDJE_PERF_VIEW=100% npm run test:performance`
for a restored viewport at the board origin. Keep a separate fixed baseline
for each view. The harness fingerprint includes the starting view.

The benchmark validates the board format and counts all React Flow wrappers
independently of mounted artwork. It checks node measurements, visible objects,
a known visible connection and complete artwork at Fit View. It records:

- State-message-to-render readiness in milliseconds (including test observation
  overhead and two animation frames).
- Median, p95 and maximum animation-frame gaps, and gaps above 50 ms, during a
  fixed middle-button pan and twelve zoom wheel inputs.
- Browser version, viewport, workload counts and repetition index.
- Per-phase pan and zoom p95 gaps, mounted objects, paths and viewport descendant
  counts in the Playwright metrics attachment and console output.

It verifies that pan and zoom change the viewport and fails on uncaught page
errors. The performance reporter compares medians with the previous complete run,
prints absolute and percentage changes, and marks every measured increase
`REVIEW increase`. Timing values have no fixed pass/fail thresholds: the user or AI
evaluates which increases matter in the context of the feature's benefit and
complexity. Frame gaps measure rendering
responsiveness, not individual event latency. This uses the actual webview bundle
with a minimal simulated host; extension activation, disk I/O and native host edits
are outside its measurements. Normal browser tests exclude the benchmark.

Metrics are printed and attached to the Playwright JSON report at
`test-results/performance-results.json`. Complete successful runs also write
`test-results/performance-samples.json` and a readable
`test-results/performance-comparison.md`. The reporter snapshots the previous
samples before replacing them. Partial, failed, and smoke runs retain the previous
samples and report that comparison is unavailable. The first run reports
`NO BASELINE`, so a green functional result alone never establishes acceptable
performance. Generated results are ignored by Git and other test commands can
clear them.

## Review feature cost against its benefit

For performance-affecting features, preserve a fixed before-feature baseline
outside `test-results` and explicitly select it for every candidate run. Do not
compare only with the most recent slower candidate: incremental regressions can
otherwise hide the total cost.

1. Before implementation, benchmark the unmodified base commit with the same
   harness and workloads that will measure the feature. Run serially on the same
   machine, browser, build mode, power settings and viewport, without other tests
   or heavy applications running. Save the baseline in the worktree's persistent,
   Git-ignored `.local/` directory. Choose a fresh filename for each feature.

   ```sh
   npm run test:performance
   mkdir -p .local
   cp -i test-results/performance-samples.json .local/before-feature.json
   ```

2. Implement the feature, then run:

   ```sh
   BORDJE_PERF_BASELINE=.local/before-feature.json npm run test:performance
   ```

   The explicit baseline stays untouched. The report checks machine/CPU, OS,
   Node/browser versions, build mode, viewport, bundling, workload sizes,
   measurement-harness fingerprint and repetition counts. Mismatches are marked
   `NOT COMPARABLE`; missing/invalid baselines are marked `NO BASELINE`. Neither
   establishes performance acceptance. Remeasure the base under the new conditions.
   Source commit, dirty state and bundle hash accompany each sample to identify
   what actually ran. A dirty checkout's commit alone does not identify its build.

3. Review absolute and relative deltas together. For example, 10 ms before and
   15 ms after is **+5 ms / +50% cost**, not a 50% benefit or a 50% speed increase.
   All measured increases are surfaced; there is no hardcoded percentage that
   decides their significance or acceptability. A small visual convenience on
   every pointer move can warrant a tighter budget than an essential, rarely used
   operation. Implementation complexity alone does not justify overhead.

4. The user or AI identifies meaningful changes and records:
   - The baseline/candidate source and environment, per-workload before/after
     medians, absolute/percentage deltas and spread across repetitions.
   - Which user interactions pay the cost, how often, and the feature's value and
     complexity. Separate feature-on cost from overhead when the feature is idle
     or disabled where applicable.
   - Whether the increase survives repeat measurements rather than reflecting
     noise. Repeat close or noisy comparisons; alternate before/after runs for
     consequential decisions. Do not label every positive sample a proven regression.
   - An **accept**, **optimize**, or **defer** recommendation and rationale. For
     disproportionate cost, investigate attribution and cheaper designs, then
     remeasure after optimization. Do not silently accept it because tests pass.

Keep the fixed baseline while evaluating and optimizing a feature. Preserve raw
results outside disposable test output and record the decision in the PR or a
focused benchmark note. A later feature gets a fresh baseline from the accepted
code. If the standard boards do not exercise a new feature, add representative
feature-on/idle workloads or a targeted benchmark and run that same harness on
the base and candidate; missing coverage cannot demonstrate zero cost.

These frame-gap measurements cover rendered pan/zoom behavior, not all CPU work,
native-host latency or every feature interaction. Use targeted profiling when
needed and retain the independent correctness checks. Measurements are local comparisons, not portable performance budgets.

For manual profiling, open the generated boards in VS Code and use the webview
developer tools while panning, zooming, selecting or dragging. Regenerate the boards
before repeating a manual comparison to restore their exact initial state.
