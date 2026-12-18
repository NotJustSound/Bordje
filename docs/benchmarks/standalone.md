# Standalone browser build performance

## Shared canvas

The [standard benchmark](canvas-performance.md) ran three repetitions per board
on the unmodified `992cc11` baseline and on each of two builds of the issue #14
changes. Both used the same fixed baseline, development bundles, Chromium
159.0.8154.6 at 1280 × 800, Node 22.23.4 and Linux x64 on a Ryzen 5 5600X.
The extension loads its own host and excludes the standalone implementation.
Shared changes add a key to reset the canvas between documents and check for
workspace access when rendering controls. They add no pointer or wheel handlers.

Times are milliseconds. Each cell gives the median and range, with changes
relative to the baseline. Frame gaps cover pan and zoom. The development bundle
hashes start with `2a832da5` (base) and `f4259241` (both candidates).

| Workload    | Metric     |                      Base |                 First run |           Change |                Second run |           Change |
| ----------- | ---------- | ------------------------: | ------------------------: | ---------------: | ------------------------: | ---------------: |
| Objects     | Load       | 1,637.4 (1,627.5–1,674.3) | 1,838.6 (1,621.9–1,838.7) | +201.2 (+12.29%) | 1,561.2 (1,555.0–1,649.7) |   -76.2 (-4.65%) |
| Objects     | Median gap |          33.4 (33.4–66.7) |          33.4 (33.3–33.4) |           0 (0%) |          33.4 (33.3–66.7) |           0 (0%) |
| Objects     | p95 gap    |       100.1 (100.0–100.1) |       100.0 (100.0–100.0) |    -0.1 (-0.10%) |       100.1 (100.0–100.1) |           0 (0%) |
| Objects     | Max gap    |       283.4 (283.3–416.6) |       283.3 (283.2–283.3) |    -0.1 (-0.04%) |       283.3 (283.3–283.3) |    -0.1 (-0.04%) |
| Connections | Load       | 3,093.3 (3,077.6–3,218.9) | 3,068.3 (3,068.1–3,130.2) |   -25.0 (-0.81%) | 2,935.2 (2,920.9–3,106.2) |  -158.1 (-5.11%) |
| Connections | Median gap |          16.7 (16.7–16.7) |          16.7 (16.7–16.7) |           0 (0%) |          16.7 (16.7–16.7) |           0 (0%) |
| Connections | p95 gap    |       183.3 (166.7–199.9) |       183.3 (166.7–199.9) |           0 (0%) |       183.3 (150.1–183.3) |           0 (0%) |
| Connections | Max gap    |       583.3 (583.3–683.3) |       566.7 (566.6–583.3) |   -16.6 (-2.85%) |       533.2 (516.6–600.0) |   -50.1 (-8.59%) |
| Mixed       | Load       | 4,158.3 (4,122.3–4,166.9) | 4,129.7 (4,071.7–4,166.1) |   -28.6 (-0.69%) | 3,882.3 (3,862.7–3,966.3) |  -276.0 (-6.64%) |
| Mixed       | Median gap |          50.0 (49.9–50.0) |          33.4 (33.4–50.0) |  -16.6 (-33.20%) |          33.4 (33.4–50.0) |  -16.6 (-33.20%) |
| Mixed       | p95 gap    |       250.0 (233.4–250.0) |       250.0 (249.9–250.1) |           0 (0%) |       233.4 (233.4–233.4) |   -16.6 (-6.64%) |
| Mixed       | Max gap    |       950.0 (950.0–983.2) |       950.0 (950.0–983.2) |           0 (0%) |       783.3 (766.6–816.7) | -166.7 (-17.55%) |

**Accept** the shared changes. Loading 1,000 objects took 201.2 ms longer on
the first run and 76.2 ms less on the second. The ranges overlap and the
increase did not repeat. Frame gaps vary by whole frames and the worst gaps
remain large on dense boards. Neither run showed a repeatable increase during
pan or zoom. The new host makes offline editing possible while keeping its
file handling and history code out of the extension bundle.

## Offline file

The new host has no prior offline build to compare against. A separate local
Playwright check used the production HTML via a file URL with networking off.
Each of three fresh pages opened the generated mixed board with 1,000 objects
and 2,000 connections, renamed it and downloaded the result. Timings include
automation overhead and two animation frames after each render.

| Operation                                      | Median (ms) |  Range (ms) |
| ---------------------------------------------- | ----------: | ----------: |
| Open HTML to enabled board name                |         389 |     382–391 |
| Choose file to rendered object and edge counts |       2,651 | 2,578–2,700 |
| Commit name to updated title                   |       2,416 | 2,382–2,459 |
| Request download to completed file             |          50 |       49–55 |

Large boards can pause on edits. Even renaming currently publishes the full
validated document and refreshes the graph. The 50-step history also retains
whole boards. Profile these separately before optimizing. Reusing the graph
for metadata-only changes and limiting history by bytes are possible follow-ups.
