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

The CLI creates `atlas/atlas.json` and `atlas/ATLAS.md`. `check` exits with status 1 when the JSON atlas is missing or
stale.

## Alpha scope

Version `0.1.0-alpha.1` includes the graph model, Node-RED runtime hook, deterministic writer, CLI `build`/`check`,
HTTP/link/context/environment/function core analysis, and Snowflake SQL resource extraction. Palette autoload,
project describers, inference, editor UI, CLI `diff`/`merge`/`suggest`, and broad contrib-palette coverage are not
included in this alpha.
