Type: perf

Board edits now cache validated document snapshots, stat- and version-verified image assets, shape libraries, and legacy Legends, and share in-flight state preparation across split views while omitting unchanged asset payloads and duplicate publications. Standalone editing now validates in memory without JSON round-trips, serializes lazily, skips redundant read-only publishes, and bounds undo history by both step count (50) and estimated memory (32 MiB).
