# @redkern/node-red-flow-atlas

`@redkern/node-red-flow-atlas` statically analyzes deployed Node-RED flows and writes a deterministic dependency map.
It does not execute flow code or read credentials.

## Install

Requires Node.js 22 or newer and Node-RED `>=4.1.0 <6.0.0` (tested with 4.1.18 and 5.0.10). Install the package in
the Node-RED user directory and restart Node-RED:

```sh
npm install @redkern/node-red-flow-atlas
```

Atlas generation is disabled on workers. Set these environment variables on the instance that owns project writes:

```sh
REDKERN_ATLAS_ENABLED=true
REDKERN_ATLAS_ROLE=master
REDKERN_ATLAS_INSTANCE=orders-api
```

`REDKERN_ATLAS_DIR` defaults to `atlas` in the active project and cannot overlap the Flow Splitter output directory.
The instance name must match `^[a-z0-9][a-z0-9-]{0,62}$`.

The equivalent `settings.js` values use the kit's type-prefixed setting names:

```js
redkernAtlasConfigEnabled: true,
redkernAtlasConfigRole: 'master',
redkernAtlasConfigInstance: 'orders-api',
redkernAtlasConfigDir: 'atlas'
```

Non-empty `REDKERN_ATLAS_*` variables take precedence over these settings. Invalid values disable generation and are
reported through the kit logger.

## CLI

Run in a Node-RED project after dependencies have been installed:

```sh
npx redkern-atlas build .
npx redkern-atlas check .
```

The CLI creates `atlas/atlas.json` and `atlas/ATLAS.md`. `check` exits with status 1 when either output file is missing or
stale.

Version 1.0.0 provides the following features.

### Describers

Install the project's dependencies before running `build` or `check`; a missing `node_modules` is an error. Atlas scans
installed packages for a `redkern.atlas` entry in `package.json`. The referenced CommonJS module must export
`{ version: 1, types: ['node-type'], describe(node, ctx) }`; `ctx.getNode(id)` retrieves a config node. The
`describe` function returns resources with `kind`, `name`, and `edge`, and optional `connection`, `dynamic`, and
`expr`. Palette modules execute as trusted Node.js code.

Project-specific descriptions may be added to `.config.redkern-atlas.json`, validated against
`schema/config.schema.json`. For example:

```json
{
  "describers": {
    "mongodb4": {
      "resources": [
        { "kind": "mongo-collection", "nameFrom": "collection", "edge": "reads" }
      ],
      "connectionFrom": { "configNode": "connection", "field": "uri", "keep": "host" }
    }
  }
}
```

For complex cases, place a module with the same contract at `atlas/describers/<node-type>.js`. **This executes project
code in Node-RED and the CLI:** review it as carefully as any other project code. Set `REDKERN_ATLAS_PROJECT_JS=false`
to disable it. Priority is palette, declarative project configuration, project JS, core, then inferred descriptions.
Inference can be disabled with `REDKERN_ATLAS_INFER=false`. Invalid project entries are reported and skipped.

Built-in fallback coverage currently includes Kafka producer, consumer and history reader from
`@redkern/node-red-kafka` 1.0.0-alpha.1; stream input, output, acknowledge and list input from
`@redkern/node-red-redis` 1.0.2; and query and load nodes from `@redkern/node-red-snowflake` 1.0.0-alpha.2.
It also covers queue operations from `@redkern/node-red-jobs` 1.0.1 and metric nodes from
`@redkern/node-red-prometheus` 1.0.1, and journey operations from `@redkern/node-red-journey` 1.0.0.
Standalone Redis, Jobs and Journey identities include the host, port and database number.
Journey identities also use the definition ID; Jobs and Journey cluster connection identity is not yet resolved.
Selected operations from Gateway 1.0.9 (client/API endpoints), Scheduler 1.0.1 (schedule IDs and completion),
Flow Control 0.2.0 (dynamic Redis state) and Declension 0.1.0 (the `shevchenko` library) are also covered.
Scheduler IDs identify schedules; their static timing fields appear in `expr` so timing changes are visible in diffs.
Project resources can set `"sql": true` with `nameFrom` pointing to a SQL field: only parsed table names are
included, never query text. `suggest` emits these drafts for SQL-only inferred nodes as well.
Other node types require a palette or project describer, inference, or remain undescribed.

Contrib fallbacks are based on these published versions:

| Package | Version | Coverage |
| --- | --- | --- |
| `node-red-contrib-mongodb4` | 3.4.0 | Collection operations; dynamic collection fallback |
| `node-red-node-mysql` | 3.0.4 | Message-driven SQL tables (dynamic only) |
| `node-red-contrib-postgresql` | 0.16.2 | Configured SQL tables and message-driven overrides |
| `node-red-node-email` | 5.2.5 | SMTP/IMAP endpoints; no recipient addresses |
| `node-red-contrib-kafka-client` | 0.1.0 | Producer/consumer topics and consumer groups |
| `node-red-contrib-redis` | 1.4.0 | Input/output/command keys and channels; dynamic topic overrides |

Contrib SQL tables use `sql-table`; email endpoints use `mail-server`. These names do not expose message values.
Redis Cluster option discovery and database-level Mongo operations are not described by these fallbacks.

### Editor

The Atlas sidebar searches deployed resources and can filter to the current tab. The authenticated kit route
`GET /redkern/atlas/status` requires `redkern.atlas.read`; without `adminAuth` it fails closed. Worker instances
return `ATLAS_NOT_MASTER`. The route includes the last completed atlas while a new pass runs or after a failure.
The sidebar summarizes the deployed instance, resources and exact coverage. Resources are grouped by kind and edge,
with their source and reveal action shown for each node; shared tabs are listed in current-tab mode.
Integration tests exercise this sidebar in headless Chromium against a real Node-RED instance.
Before running integration tests on a fresh machine, install Chromium with `npx playwright install chromium`.
CI installs the browser and its system dependencies.

Runtime discovery, analysis and output rendering/writing run in an isolated worker thread so a slow describer
does not block Node-RED's event loop. A pass that exceeds 30 seconds is terminated and reports `ATLAS_TIMEOUT`.
CLI uses the same analyzer and writer in its own process. The benchmark includes worker startup and both file writes.
Runtime discovery also resolves names from Node-RED's persisted node registry through the host process's module
search paths, including global installations. Project/user directories remain the fallback for custom installations.

Both output files are staged before replacement. A failed replacement restores previous contents;
if restoration itself fails, the error is explicit and the `.bak` recovery file is retained.
Each replacement is atomic, but the pair is not a filesystem transaction: concurrent readers or process/power loss
between renames can observe different generations. Commit only after the sidebar reports Complete.

### Platform commands

```sh
npx redkern-atlas diff old-atlas.json atlas/atlas.json
npx redkern-atlas merge instance-a/atlas.json instance-b/atlas.json
npx redkern-atlas suggest .
```

`diff` prints added and removed resources and edges as JSON. `merge` writes `platform-atlas.json` and
`PLATFORM-ATLAS.md` in the current directory; each input must have a distinct, non-empty instance name. Resources
are matched by kind, name and connection. Instance-local resources such as context and environment are kept separate.
Dynamic wildcard resources are listed but never treated as cross-instance dependencies, since their actual names are
unknown.

`suggest` writes `atlas/suggested.config.json` without changing the project's configuration. Suggestions contain field
names and counts, not sample values; SQL-only signals generate drafts with `"sql": true`.
Review each proposed kind and direction before using it.

## Version history

Version `0.1.0-alpha.1` includes the graph model, Node-RED runtime hook, deterministic writer, CLI `build`/`check`,
HTTP/link/context/environment/function core analysis, and Snowflake SQL resource extraction.
Version 1.0.0 adds the features described above and is tested with Chromium on Node-RED 4.1 and 5.x.
Fallback coverage is limited to the operations listed above.
