# Changelog

## 1.0.1 - 2026-12-11

- Refresh the Atlas sidebar with resource cards, deployment status, coverage and node source labels.
- Remove Ukrainian interface translations; the English catalog remains available.

## 1.0.0 - 2026-12-08

- Add CLI resource and edge diff and cross-instance platform atlas merge.
- Reject atlas output paths that overlap splitter output through symlinks or parent directories.
- Discover palette describers and support schema-validated project descriptions, project JS, and inference.
- Generate reviewable project description drafts without copying sample values.
- Add an authenticated editor sidebar and selected Kafka, Redis, Snowflake, Jobs, Prometheus and Journey fallback descriptions.
- Define the contents of atlas JSON in its schema and report requirement IDs missing direct references.
- Analyze normal Function bodies with top-level returns and separate scope targets; resolve subflow resources in Markdown.
- Exercise the sidebar in Chromium on real Node-RED and group resources by kind, edge and shared tabs.
- Add source-verified contrib MongoDB, PostgreSQL, MySQL, email, Kafka and Redis fallbacks.
- Generate SQL-only description drafts and check both output files for CLI drift.
- Stage both output files and roll back replacement failures, retaining backups if recovery fails.
- Isolate runtime discovery, describers and file generation in a worker; terminate stalled passes explicitly.
- Keep standalone Redis stream and job queue identities separate across database numbers.

## 0.1.0-alpha.1 - 2026-12-08

- First public alpha release
- Static flow dependency analysis, deterministic atlas output, and CLI build/check
- Runtime plugin aligned with `@redkern/node-red-kit`
- Tested with Node-RED 4.1 and 5.x
