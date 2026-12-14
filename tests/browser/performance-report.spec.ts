import { expect, test } from '@playwright/test';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  FullResult,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';
import PerformanceReporter, {
  comparePerformance,
  completePerformanceRun,
  performanceSamples,
  type PerformanceSample,
} from './performance-report';

function sample(loadMs: number, repeat = 0): PerformanceSample {
  return {
    workload: { name: 'objects', objects: 1000, connections: 0 },
    repeat,
    loadMs,
    frameMedianMs: 10,
    frameP95Ms: 20,
    frameMaxMs: 30,
    browser: '153',
    viewport: { width: 1280, height: 800 },
    bundleConnections: true,
    environment: {
      machine: 'test',
      cpu: 'cpu/8',
      platform: 'linux/x64',
      node: '22',
      build: 'development',
      harness: 'fixture',
    },
    source: { commit: 'before', dirty: false, bundleHash: 'bundle' },
  };
}

test('reports 10ms to 15ms as a 50% cost increase requiring human or AI review', () => {
  const review = comparePerformance([sample(10)], [sample(15)]);
  expect(review).toContain(
    '| objects / loadMs | 10.00 | 15.00 | 5.00 | 50.00% | REVIEW increase |',
  );
  expect(review).toContain('No fixed regression budget');
  expect(comparePerformance([sample(10)], [sample(10.01)])).toContain(
    'REVIEW increase',
  );
});

test('compares repetition medians, preserves improvements and handles a zero baseline', () => {
  const review = comparePerformance(
    [sample(9, 0), sample(10, 1), sample(100, 2)],
    [sample(14, 0), sample(15, 1), sample(200, 2)],
  );
  expect(review).toContain(
    '| objects / loadMs | 10.00 | 15.00 | 5.00 | 50.00% |',
  );
  expect(comparePerformance([sample(15)], [sample(10)])).toContain(
    '-33.33% | decreased',
  );
  expect(comparePerformance([sample(0)], [sample(10)])).toContain(
    'n/a (zero baseline)',
  );
  expect(comparePerformance([sample(0)], [sample(0)])).toContain(
    '0.00% | unchanged',
  );
});

test('refuses mismatched environments, workloads, missing workloads and repetition counts', () => {
  const before = sample(10);
  const variants = [
    { ...sample(15), browser: '154' },
    { ...sample(15), viewport: { width: 800, height: 600 } },
    {
      ...sample(15),
      workload: { name: 'objects', objects: 2000, connections: 0 },
    },
    {
      ...sample(15),
      environment: { ...before.environment, build: 'production' },
    },
    {
      ...sample(15),
      environment: { ...before.environment, harness: 'changed' },
    },
    { ...sample(15), environment: { ...before.environment, machine: 'other' } },
  ];
  for (const candidate of variants)
    expect(comparePerformance([before], [candidate])).toContain(
      'NOT COMPARABLE',
    );
  expect(comparePerformance([before], [])).toContain('NOT COMPARABLE');
  expect(comparePerformance([before], [sample(15), sample(16, 1)])).toContain(
    'NOT COMPARABLE',
  );
  expect(
    comparePerformance(
      [before],
      [
        {
          ...sample(15),
          source: { commit: 'after', dirty: true, bundleHash: 'new' },
        },
      ],
    ),
  ).toContain('50.00%');
});

test('rejects invalid measurements and prevents partial or duplicated runs replacing the reference', () => {
  expect(
    performanceSamples.safeParse([{ ...sample(10), loadMs: -1 }]).success,
  ).toBe(false);
  expect(
    performanceSamples.safeParse([{ ...sample(10), frameP95Ms: Infinity }])
      .success,
  ).toBe(false);
  const full = ['objects', 'connections', 'mixed'].flatMap((name) =>
    [0, 1, 2].map((repeat) => ({
      ...sample(10, repeat),
      workload: { name, objects: 1000, connections: 0 },
    })),
  );
  expect(completePerformanceRun(full)).toBe(true);
  expect(completePerformanceRun(full.slice(1))).toBe(false);
  expect(completePerformanceRun([...full.slice(1), full[1]])).toBe(false);
});

test('reporter snapshots old results, preserves an explicit baseline and retains references on failure', () => {
  // Reporter integration runs in an isolated cwd so real local baselines stay untouched.
  const directory = mkdtempSync(join(tmpdir(), 'bordje-performance-report-'));
  const previous = process.cwd();
  const baseline = process.env.BORDJE_PERF_BASELINE;
  try {
    process.chdir(directory);
    const samples = ['objects', 'connections', 'mixed'].flatMap((name) =>
      [0, 1, 2].map((repeat) => ({
        ...sample(10, repeat),
        workload: { name, objects: 1000, connections: 0 },
      })),
    );
    writeFileSync('baseline.json', JSON.stringify(samples));
    process.env.BORDJE_PERF_BASELINE = 'baseline.json';
    // The test runner normally creates test-results before reporter onEnd.
    mkdirSync('test-results');
    const reporter = new PerformanceReporter();
    reporter.onBegin();
    for (const entry of samples)
      reporter.onTestEnd(
        {} as TestCase,
        {
          status: 'passed',
          attachments: [
            {
              name: 'metrics',
              body: Buffer.from(JSON.stringify({ ...entry, loadMs: 15 })),
            },
          ],
        } as TestResult,
      );
    reporter.onEnd({ status: 'passed' } as FullResult);
    expect(
      readFileSync('test-results/performance-comparison.md', 'utf8'),
    ).toContain('50.00%');
    expect(JSON.parse(readFileSync('baseline.json', 'utf8'))).toEqual(samples);
    const saved = readFileSync('test-results/performance-samples.json', 'utf8');
    delete process.env.BORDJE_PERF_BASELINE;
    const failed = new PerformanceReporter();
    failed.onBegin();
    failed.onEnd({ status: 'failed' } as FullResult);
    expect(readFileSync('test-results/performance-samples.json', 'utf8')).toBe(
      saved,
    );
    // Default mode takes a snapshot before its destination is overwritten.
    const automatic = new PerformanceReporter();
    automatic.onBegin();
    writeFileSync('test-results/performance-samples.json', 'overwritten later');
    for (const entry of samples)
      automatic.onTestEnd(
        {} as TestCase,
        {
          status: 'passed',
          attachments: [
            {
              name: 'metrics',
              body: Buffer.from(JSON.stringify({ ...entry, loadMs: 30 })),
            },
          ],
        } as TestResult,
      );
    automatic.onEnd({ status: 'passed' } as FullResult);
    expect(
      readFileSync('test-results/performance-comparison.md', 'utf8'),
    ).toContain('100.00%');
    process.env.BORDJE_PERF_BASELINE = 'missing.json';
    const noBaseline = new PerformanceReporter();
    noBaseline.onBegin();
    for (const entry of samples)
      noBaseline.onTestEnd(
        {} as TestCase,
        {
          status: 'passed',
          attachments: [
            { name: 'metrics', body: Buffer.from(JSON.stringify(entry)) },
          ],
        } as TestResult,
      );
    noBaseline.onEnd({ status: 'passed' } as FullResult);
    expect(
      readFileSync('test-results/performance-comparison.md', 'utf8'),
    ).toContain('NO BASELINE');
  } finally {
    process.chdir(previous);
    if (baseline === undefined) delete process.env.BORDJE_PERF_BASELINE;
    else process.env.BORDJE_PERF_BASELINE = baseline;
    rmSync(directory, { recursive: true, force: true });
  }
});
