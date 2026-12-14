# Read timeout and owned-driver retirement

This test isolates a disposable driver timeout. To test native host restart and recovery of an idle shared tab, use [the separate reconnect test](../../README.md#verification).

Run from the project root after installing the pinned probe dependencies.

```sh
node --test tests/connection/retirement.test.mjs
node spikes/connection/retirement.mjs
```

The command starts a read-only HTTP fixture on an ephemeral IPv4 loopback port. An isolated sandboxed Chrome instance performs an ordinary read, then navigates to an endpoint that deliberately holds its response. An independent HTTP event proves the read reached the fixture before the SDK deadline. The caller requests a second read while the original call is pending, again after timeout, during retirement and after retirement. The recorded MCP transport observes each dispatched tool call and outbound cancellation notification. Every refusal must occur locally.

The retiring generation permanently loses its slot. The observer tracks the spawned driver, sampled descendants and their observed private process groups, including the browser. It requires two consecutive empty process samples and a closed pending fixture socket before the harness creates the replacement generation. If the observer cannot establish exit, the test fails. Sampling cannot establish the absence of every possible detached descendant on every platform. The fixture's watchdog is 15 seconds, its client deadline is 1.5 seconds and the retirement observation window is 7.5 seconds.

The receipt records event offsets from a monotonic clock, counts and exact local versions. It identifies delivery of the cancellation notification to the transport. The evidence of safe replacement in this experiment comes from separately observing owned process exit and socket closure. This read-only case leaves post-commit ambiguity, extension reconnect, personal-profile writer quiescence and macOS process configurations outside the observed combination open.

[Recorded receipt](../../evidence/connection/retirement-t0npI2/receipt.json)
