# Skydive access and Chrome Companion speed

2 January 2027 · Local build 0.15.4 · Chrome 159.0.8154.6

## What we can use

OpenAI offers Skydive in the ChatGPT desktop app. The public engineering material explains its interaction model. I found no supported endpoint to start a Skydive session from a local MCP server, subscribe to its live decisions, or download the product’s model runtime and control loop. The following are distinct options.

| Access | What it means for Companion |
| --- | --- |
| [Skydive in ChatGPT](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows) | On a Mac, macOS 26 or later is required. In Australia the published ongoing options include Pro 100, 200 and 500 and Business Premium. Eligible Plus and Business Standard users have a limited holiday promotion through 3 January 2027 at 5 am Sydney time. Verify access in the app. |
| [Browser and desktop drivers](https://developers.openai.com/api/docs/guides/tools-computer-use-sdk-drivers) and [OpenAI’s example](https://github.com/openai/openai-node/blob/v7.33.0/examples/browser-use-demo/README.md) | An application can run its own browser driver. Completed tool calls can start early under an explicit policy. A runner must still handle stale targets, ordering, approvals, interruption and recorded outcomes. The example offers local scripted rehearsal. |
| [Programmatic Tool Calling](https://developers.openai.com/api/docs/guides/tools-programmatic-tool-calling) | A separate Responses integration can coordinate eligible tools in a hosted program. MCP approval can pause it. This chat’s local stdio tools would need an integration of their own. The new settings path works locally. |
| [Terra API](https://developers.openai.com/api/docs/models/gpt-6.1-terra), [GPT-Live WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc) and [delegation](https://developers.openai.com/api/docs/guides/live-delegation) | Terra accepts text and images. GPT-Live can see a video stream. A delegated Responses task can get up to eight sampled frames per delegation. That does not give a browser driver the private Skydive action stream. |
| [Independent Mac CLI](https://github.com/PallavAg/skydive-mac-cli) | Its author describes an Accessibility wrapper around the English desktop UI. That route depends on desktop labels and permissions and could disturb a foreground task. It was neither installed nor run. |

[OpenAI’s published measurements](https://openai.com/index/meet-skydive/) report a 17× improvement on Default and 26× on Fastest for responses to a visual change requiring a click, relative to existing ChatGPT computer use with Terra on Fast. OSWorld 2.1 tasks averaged roughly two minutes versus eleven at similar accuracy. These figures concern different software and measurements from the local tests below.

## Decisions that matter for speed

OpenAI describes an agent that can see the screen as its actions run. The [safety addendum](https://deploymentsafety.openai.com/gpt-6-1-terra/introducing-skydive) also describes checks on actions before dispatch. For a browser extension with access to a single background tab, the useful signal is often the moment a specific setting or message becomes visible.

1. **Wake on change.** A bounded literal read can wait in Chrome for a page change. Only a fresh, protected read confirms a match. A worker timer covers throttled background tabs. Navigation or Stop invalidates the wait. This uses the page on demand and adds no continuous screen recording or remote streaming.
2. **Keep intermediate results local.** For known settings on a previously verified automatic tab, one MCP request checks the current origin, reads once, resolves all labels together and passes the resulting references to the ordinary form validator. The model receives the receipt. Free text, sign-in, submission and arbitrary clicks stay outside the shortcut.
3. **Check the entire form twice.** Each preflight groups field validation within one browser pass. User review separates the passes. Each actual change still gets a fresh check. Matching spinbuttons and dropdowns can skip input events. Dependent options that require upstream events still receive them.
4. **Keep the failure boundary.** A trial with a shorter delay allowed later controls to change when the page reversed the first edit after 60 ms. The released code retains the 80 ms per-write gate and 150 ms final verification. Forms can be partially applied. Inspect the receipt before any further action.

## Measured results

Median client time in milliseconds, including actual site delay. P90 is the nearest-rank 90th percentile. Each build has 14 measured trials per form case and 18 delayed text trials. [Raw samples, site events and refusal checks](settings-latency-0.15.4.json)

| Selected-tab operation | 0.15.3 median | 0.15.4 median | Median reduction | P90 before → after | MCP calls per trial |
| --- | ---: | ---: | ---: | ---: | ---: |
| All four settings change | 614.9 | 585.4 | 4.8% | 636.3 → 647.6 | 2 → 1 |
| Only one of four changes | 618.3 | 296.45 | 52.1% | 661.7 → 319.9 | 2 → 1 |
| All four already match | 515.4 | 202.4 | 60.7% | 559.6 → 217.7 | 2 → 1 |
| Read delayed preview text | 397.75 | 166.25 | 58.2% | 897.6 → 402.6 | 1 → 1 |

Changing all four fields has a small median gain and a slightly slower P90. The best-supported gain there is avoiding an assistant round trip. The all-change case returned 247 bytes of MCP text versus 833, a 70% reduction. This measures the reply’s text content only. If the assistant already has fresh refs, both versions need just one form call.

The text appeared after requested delays of 50, 160 and 395 ms. With 395 ms requested, the page reported the change at about 398 ms on both builds. Median receipt time fell from 888.2 to 400.8 ms. This is where waiting for a page signal helps most.

## Reproduce and interpret

Run `make settings-latency` from the configured checkout. The [test](../../tests/settings_latency.mjs) uses a disposable browser, a localhost HTTPS fixture, the actual extension, native bridge and MCP client. It verifies both time fields, the dropdown, the switch, key events, selection changes and foreground preservation. Duplicate and disabled targets must produce no input events. For the older package, use the same test helper and [smoke entry point](../../tests/shared_tab_smoke.mjs) in a separate 0.15.3 checkout. The comparison order was 0.15.4, 0.15.3, 0.15.3, 0.15.4. Each run discards a warm-up for each path. The tests include other machine activity.

Selection and cleanup are outside the timed interval. The old form path starts without fresh refs and reads before calling the form. The new path knows the exact labels. Both verify the same result. These small synthetic samples exclude model inference, human review time, live network conditions and account-specific application behavior. There is no head-to-head Skydive measurement.

The local serial test run passed 561 Node tests. Another 126 contract, 20 fixture and 113 runtime tests passed in Python. Syntax, contract, generated type and packaging checks accompany the release. Three foreground browser suites were excluded to keep the user’s desktop undisturbed.

## How to use it

With a verified automatic tab and no fresh refs, send the following arguments to `tab_form` for a known panel. Use an actual verified HTTPS origin and the exact labels on the site.

```json
{"expectOrigin":"https://example.org","settings":[{"label":"Hours","spin":14},{"label":"Minutes","spin":0},{"label":"Also share","checked":false}]}
```

Use `fields` if the prior action already returned fresh refs. A site origin alone cannot distinguish between two drafts or accounts. For item-specific work inspect the target and use its refs. For a text receipt that loads later, use `tab_read({"query":"Preview","timeoutMs":3000})`. For a specific next control, use `waitFor` on the action that reveals it. Keep publishing separate.

The next performance question is how much time a real task spends waiting for the model to choose another action. Measure elapsed time from the user’s request to the verified outcome, counting every MCP call. Record timings and outcome categories only. Compare the same authorized task and never repeat a real submission to get a second sample.
