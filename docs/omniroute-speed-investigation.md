# OmniRoute speed metric investigation

## Metric contract

Anca prefers complete, strict version-1 `summary.outputTiming` and computes `output_tokens * 1000 / generationMs`. This remains the only value labeled `tok/s` without qualification; it requires successful status, positive integer output count, and complete gateway output timing.

If that metadata is absent or invalid, Anca may show a separately labeled **request tok/s** only when call-log `summary.tokens.out` is a positive integer, the 2xx status is an integer, and `summary.duration` is a finite positive number. Formula:

```text
positive log-derived output count * 1000 / call-log request duration in ms
```

This is a **log-derived end-to-end request-average**, not measured provider generation throughput or proof of upstream usage provenance. Request duration includes first-token wait and all other request latency. Estimated/absent usage, failures, zero output, unknown/invalid/nonpositive durations yield no fallback. `summary.duration` comes from OmniRoute request start to completion in the active installed runtime; its unit is ms. The generic cross-shape `duration_ms` field is deliberately not used as a fallback source.

## Active runtime and upstream evidence

Anca's `src/main/omniroute-service.ts` launcher points to `%APPDATA%/npm/node_modules/omniroute/bin/omniroute.mjs`, but it attaches to a pre-existing listener. Passive process inspection showed the port-20130 Node listener as a child of the process whose command line contains that installed CLI path and `serve --port 20130`; it was therefore attributed to installed npm package **3.8.52**, rather than inferred from launcher path alone. No process was restarted or modified.

Inspected installed `src/lib/usage/callLogs.ts`: artifact summary writes `duration` and `tokens.out` but no `outputTiming`; duration in active chat attempt logging is `Date.now() - startTime` (ms). The output token count uses OmniRoute's `getLoggedOutputTokens(entry.tokens)`. Usage estimation is explicitly marked in supported estimate paths, while the call-log artifact schema does not carry a general, reliable `reported` marker. Therefore artifact usage is labeled **log-derived** in Anca, not asserted as provider-reported; an estimated marker suppresses output count. The live request-average metric remains best-effort log-derived though positive output counts are included from the stored summary.

Installed `open-sse/utils/generationThroughput.ts` defines generation throughput from output tokens over total duration minus TTFT when TTFT is known; missing TTFT means no generation TPS. This is not a client-observable timing basis for Anca's log fallback.

Upstream Cockpit source is a different measurement design; it does **not** justify presenting Anca's total-duration fallback as generation speed:

- [`sidecars/cockpit-cliproxy/request_output_speed.go`](https://github.com/jlcodes99/cockpit-tools/blob/main/sidecars/cockpit-cliproxy/request_output_speed.go)
- [`src/utils/codexOutputSpeed.ts`](https://github.com/jlcodes99/cockpit-tools/blob/main/src/utils/codexOutputSpeed.ts)

Those implementations use first-fragment-to-completion timing as an explicitly approximate rate, reject non-streaming/failed/short or mismatched requests, and aggregate as total output tokens divided by total measured generation milliseconds. A first fragment may be metadata or buffered text; it is not precise TTFT. Anca does not import that metric/contract.

OmniRoute references:
- [Issue #17349: generation rate vs end-to-end throughput](https://github.com/diegosouzapw/OmniRoute/issues/17349)
- [Installed v3.8.52 `generationThroughput.ts`](https://github.com/diegosouzapw/OmniRoute/blob/release/v3.8.52/open-sse/utils/generationThroughput.ts)
- [Installed v3.8.52 `callLogs.ts`](https://github.com/diegosouzapw/OmniRoute/blob/release/v3.8.52/src/lib/usage/callLogs.ts)

## Passive local call-log sample

Current local log directory is active; exact counts and quantiles shift as calls complete. Regenerate immediately before reuse.

Snapshot: **300 newest JSON artifacts** from `~/.omniroute/call_logs`; 1,133 files were present during last stats run. No paid requests were sent. This rolling directory changes as calls complete; rerun `node scripts/omniroute-speed-stats.cjs` to refresh.

- 300/300 parsed; malformed: 0.
- `outputTiming`: 0/300.
- Status: 255×200, 45×429; non-2xx excluded: 45.
- Included: 255 successful `/v1/chat/completions` rows with positive integer output count and positive duration; explicitly estimated markers: 0; invalid/zero output or duration included: 0.
- Units: **log-derived request-average output tokens/s**, not generation TPS.
- Percentiles use linear interpolation over per-request rates. These are observational rates, not upstream model benchmarks.

| Model alias | n | Median | p10 | p90 |
|---|---:|---:|---:|---:|
| `gpt-6-luna` | 241 | 38.08 | 10.32 | 84.03 |
| `gpt-6.1-sol` | 9 | 19.93 | 2.33 | 21.89 |
| `gemini-3.8-flash-high` | 5 | 5.95 | 5.03 | 57.10 |

## Boundaries

- Passive summaries cannot independently prove the provider authored every usage count; values are labeled log-derived.
- No upstream per-token generation time/TTFT is available in these 300 artifacts. No model-generation TPS claim is made.
- This is request-level arithmetic; no multi-request weighted model aggregates are added to Anca UI.
- Statistics are a snapshot and will change as new call logs arrive.
