# Debugger

Review date: 2026-11-26.

## What was exercised

The Debug view launches Python through debugpy and Node through the inspector. Monaco has a glyph margin. Continue, step over, step in, step out, and stop are buttons. The view shows the call stack, variables, a watch expression, and a debug console. Launch configs come from `.harbor/launch.json`.

On `samples/debug-notes/app.py`, the stop is inside `add` at the `return` line. Variables are `left = 2` and `total = 3`. The watch and the debug console both show `total = 3`. Screenshot: `debug-01-python.png`. The same sample’s `app.js` stops with `total = 3` (`debug-03-node.png`).

Vitest drives both adapters without Electron. The electron test opens the sample, starts Python, steps, then starts Node.

## Findings

The first Python client connected twice and debugpy accepted only the probe. The session now keeps the first successful socket. Node’s `--inspect-brk` pause is released with `Runtime.runIfWaitingForDebugger`, and breakpoints use a `file://` URL. An empty watch result was the DAP variable object; the value is now read from that object.

## Counts

| | |
| --- | --- |
| Open high | 0 |
