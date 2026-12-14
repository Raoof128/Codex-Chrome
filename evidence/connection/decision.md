# Existing Chrome connection decision

**Historical Playwright experiment.** This decision covers the original extension-mode adapter. Codex Shared Tab uses a separate native host and a user-selected HTTPS tab. See [current pairing instructions](../../README.md#use-your-signed-in-tab) and [the 0.6.0 results](../runtime/companion-0.6.0.md).

**7 December 2026 · G1 failed the selected-tab test.** Keep the current permission scope and hold the personal-profile broker. The operator confirmed that they approved only **Case dashboard** in a fresh test profile. The pinned extension-mode driver's listing included **Review queue** and another entry. The final trial disabled automatic tab grouping and produced the same result. The probe stopped on the mismatch before issuing a snapshot or page action. The cause of the discrepancy has not been established.

| Experiment | Observed result | Evidence |
| --- | --- | --- |
| Discover the pinned extension-mode server from each Codex host | CLI 0.174.0 and the desktop-bundled host 0.174.0-alpha.17 each returned the configured catalog. No interactive GUI tool call was exercised. | [Client discovery](client-discovery.json) |
| Default grouping, attempt 1 | Two listing rows and no single-tab pass. This first parser could count a repeated metadata row, so it cannot establish which pages were present. | [Attempt 1](selected-tab-01.json) |
| Default grouping, attempts 2 and 3 | The tool's Result section contained two rows. The dashboard did not match. The queue was present. Attempt 3 retained only coarse classes for the other row. | [Attempt 2](selected-tab-02.json) · [Attempt 3](selected-tab-03.json) |
| Automatic grouping disabled, attempt 4 | Again two rows, one matching the queue and one outside the two expected fixture URLs. The unrecognized URL and title were discarded. | [Attempt 4](selected-tab-04.json) |
| Close the first of two visually identical blank tabs in an isolated Chrome context | The second tab moved from index 1 to 0 with the same URL and title as the former tab 0. The public ordinal cannot identify a previously authorized tab. | [Index reuse](index-reuse.json) |
| Deterministic local Chrome replay | 24/24 H0 attempts passed across three families. Eight intended record updates were durable. No duplicate or wrong effects were observed. No model participated. | [Run ledger](smoke-runs/run-F52IQS/attempts.jsonl) |

The selection trial used the Chrome build, extension and package versions in the [environment manifest](../compatibility/manifest.json). The bridge advertised 25 tools; the pairing harness only calls `browser_tabs(list)` and, after an exact match, `browser_snapshot`. Existing-tab snapshot, verified disconnect/reconnect, GUI transfer, cancellation and quiescence remain unqualified. An SDK transport returning from close supplies no evidence about pending website effects. The separate headless tab test closed only a blank tab created in that disposable context.

After the four live trials, the harness parser was tightened to reject unrecognized listing text and contradictory repeated metadata. Three regression tests verify the exact-match and rejection paths. The per-attempt receipts above retain their original outcomes. The local fixture server for the supervised run was stopped after testing. A subsequent review tightened metadata validation, exercised the real reader on a disposable profile, and verified both Codex hosts. [Follow-up results](follow-up.md)

The plan gives T04 a hard dependency on T02. Implementing the broker or enabling user-profile mutations now would depend on an identity guarantee that failed. A new connection must discard old tab references. A future passing candidate needs either a stable in-generation binding and fresh trusted reselection after disconnect, or equivalent supported identity evidence, plus non-interference and quiescence checks. No tab index, window title or URL alone satisfies the requirement.

The operator chose to keep the Playwright permission scope. Skyvern and Chrome DevTools MCP were compared against their published interfaces. A new workstation pairing or browser-wide debugging grant was outside the chosen scope. No additional driver was installed. The strongest compatible existing-profile baseline and any speed advantage remain undetermined. [Adapter review](alternatives.md) · [Artifact channels](artifacts.md) · [Microsoft release](https://github.com/microsoft/playwright-mcp/releases/tag/v0.0.86)

## Reproducing the supervised probe

Use the verified Node lockfile and an isolated Chrome profile. From the project root:

```sh
npm ci --prefix spikes/connection --ignore-scripts
python3 spikes/connection/open_test_profile.py
```

In the new Chrome window, install the official Microsoft Playwright extension. Leave the fixture terminal open. In a second terminal, substitute its printed run identifier in the command below. Approve only the individual **Case dashboard** tab. Exit status 1 preserves the failed check.

```sh
node spikes/connection/selected_tab.mjs pairing-XXXXXXXX ungrouped
```

The probe accepts only test-profile directories created inside this workspace, has no arbitrary URL or action argument, and ends its own driver connection. Ctrl-C in the fixture terminal stops the local web server. The operator retains control of the Chrome window and its on-disk test profile.
