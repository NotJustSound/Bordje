import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';
import { z } from 'zod';
import { workloads } from './performance-boards';

const metricNames = [
  'loadMs',
  'frameMedianMs',
  'frameP95Ms',
  'frameMaxMs',
] as const;
const milliseconds = z.number().finite().nonnegative();
const sample = z.object({
  workload: z.object({
    name: z.string(),
    objects: z.number(),
    connections: z.number(),
  }),
  repeat: z.number().int().nonnegative(),
  loadMs: milliseconds,
  frameMedianMs: milliseconds,
  frameP95Ms: milliseconds,
  frameMaxMs: milliseconds,
  browser: z.string(),
  viewport: z.object({ width: z.number(), height: z.number() }),
  bundleConnections: z.boolean(),
  environment: z.object({
    machine: z.string(),
    cpu: z.string(),
    platform: z.string(),
    node: z.string(),
    build: z.string(),
    harness: z.string(),
  }),
  source: z.object({
    commit: z.string().nullable(),
    dirty: z.boolean().nullable(),
    bundleHash: z.string(),
  }),
});
export type PerformanceSample = z.infer<typeof sample>;
export const performanceSamples = z.array(sample).min(1);

export function completePerformanceRun(samples: PerformanceSample[]) {
  return (
    samples.length > 0 &&
    samples.every((s) => workloads.some((w) => w.name === s.workload.name)) &&
    workloads.every((w) => {
      const repeats = samples
        .filter((s) => s.workload.name === w.name)
        .map((s) => s.repeat);
      return repeats.length >= 3 && new Set(repeats).size === repeats.length;
    })
  );
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function comparePerformance(
  before: PerformanceSample[],
  after: PerformanceSample[],
) {
  const lines = [
    'Performance cost review (medians across repetitions; positive deltas require evaluation):',
    `Before source: ${JSON.stringify(before[0]?.source ?? null)}`,
    `After source: ${JSON.stringify(after[0]?.source ?? null)}`,
    '',
    '| Workload / metric | Before ms | After ms | Delta ms | Delta % | Review | Min–max ms (before / after) |',
    '| --- | ---: | ---: | ---: | ---: | --- | --- |',
  ];
  const names = new Set([...before, ...after].map((s) => s.workload.name));
  for (const name of names) {
    const old = before.filter((s) => s.workload.name === name);
    const current = after.filter((s) => s.workload.name === name);
    const identity = (s: PerformanceSample) =>
      JSON.stringify([
        s.workload,
        s.browser,
        s.viewport,
        s.bundleConnections,
        s.environment,
      ]);
    if (
      !old.length ||
      !current.length ||
      old.length !== current.length ||
      [...old, ...current].some((s) => identity(s) !== identity(old[0]))
    ) {
      lines.push(
        `| ${name} | — | — | — | — | NOT COMPARABLE: workload, environment or repetition count differs | — |`,
      );
      continue;
    }
    for (const metric of metricNames) {
      const base = median(old.map((s) => s[metric]));
      const candidate = median(current.map((s) => s[metric]));
      const delta = candidate - base;
      const range = (samples: PerformanceSample[]) => {
        const values = samples.map((s) => s[metric]);
        return `${Math.min(...values).toFixed(2)}–${Math.max(...values).toFixed(2)}`;
      };
      const percent =
        base === 0
          ? delta === 0
            ? '0.00%'
            : 'n/a (zero baseline)'
          : `${((100 * delta) / base).toFixed(2)}%`;
      lines.push(
        `| ${name} / ${metric} | ${base.toFixed(2)} | ${candidate.toFixed(2)} | ${delta.toFixed(2)} | ${percent} | ${delta > 0 ? 'REVIEW increase' : delta < 0 ? 'decreased' : 'unchanged'} | ${range(old)} / ${range(current)} |`,
      );
    }
  }
  lines.push(
    '',
    'No fixed regression budget: the user or AI must evaluate noise, feature value, complexity, frequency and optimization options. A functional pass is not performance acceptance.',
  );
  return lines.join('\n');
}

export default class PerformanceReporter implements Reporter {
  private samples: PerformanceSample[] = [];
  private baseline?: PerformanceSample[];
  private baselineError?: string;
  private baselinePath =
    process.env.BORDJE_PERF_BASELINE ?? 'test-results/performance-samples.json';

  onBegin() {
    // Read before onEnd replaces the previous run. Explicit baselines stay untouched.
    try {
      if (
        process.env.BORDJE_PERF_BASELINE &&
        resolve(this.baselinePath) ===
          resolve('test-results/performance-samples.json')
      )
        throw new Error(
          'Copy the explicit baseline outside test-results before running; the current samples path is reserved.',
        );
      this.baseline = performanceSamples.parse(
        JSON.parse(readFileSync(this.baselinePath, 'utf8')),
      );
      if (!completePerformanceRun(this.baseline)) {
        this.baseline = undefined;
        throw new Error(
          'Baseline must contain all workloads with at least three distinct repetitions each.',
        );
      }
    } catch (error) {
      this.baselineError = String(error);
    }
  }

  onTestEnd(_test: TestCase, result: TestResult) {
    if (result.status !== 'passed') return;
    for (const attachment of result.attachments) {
      if (attachment.name === 'metrics' && attachment.body)
        this.samples.push(sample.parse(JSON.parse(attachment.body.toString())));
    }
  }

  onEnd(result: FullResult) {
    const samplesPath = 'test-results/performance-samples.json';
    const reviewPath = 'test-results/performance-comparison.md';
    let review: string;
    // A partial/failed run must not become the next reference result.
    if (result.status !== 'passed' || !completePerformanceRun(this.samples)) {
      review =
        'Performance comparison unavailable: expected a successful full run (three workloads, three repetitions). Previous reference retained.';
    } else {
      review = this.baseline
        ? `${process.env.BORDJE_PERF_BASELINE ? 'Fixed baseline' : 'Previous run (not an accepted feature baseline)'}: ${this.baselinePath}\n\n${comparePerformance(this.baseline, this.samples)}`
        : `NO BASELINE: performance has not been evaluated against an old result.\n${this.baselineError}\n\nCapture a before-feature run; see docs/benchmarks/canvas-performance.md.`;
      if (
        !process.env.BORDJE_PERF_BASELINE ||
        resolve(this.baselinePath) !== resolve(samplesPath)
      )
        writeFileSync(
          samplesPath,
          JSON.stringify(this.samples, null, 2) + '\n',
        );
    }
    writeFileSync(reviewPath, review + '\n');
    console.log(`\n${review}\n\nPerformance review: ${reviewPath}`);
  }
}
