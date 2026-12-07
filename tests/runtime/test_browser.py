"""Exercises the bounded adapter against real isolated Chrome and independent fixture state."""

import unittest
from urllib.error import HTTPError
from urllib.request import urlopen

from packages.companion.browser import BrowserFixture


async def find(browser, role, name):
    matches = [
        node["targetRef"]
        for node in await browser.observe()
        if (node["role"], node["name"]) == (role, name)
    ]
    assert len(matches) == 1
    return matches[0]


class RealFixtureFlows(unittest.IsolatedAsyncioTestCase):
    async def browser(self, family):
        browser = await BrowserFixture.open(family)
        self.addAsyncCleanup(browser.close)
        return browser

    async def test_case_lookup_and_same_url_rerender_invalidates_refs(self):
        b = await self.browser("dashboard_lookup")
        original = await find(b, "link", b.case)
        step = {"type": "click", "targetRef": original}
        b.check_plan("fixture-browse", "1.0.0", [{"action": step}])
        await b.execute({"type": "navigate", "url": b.origin + "/"}, "fixture-browse")
        with self.assertRaises(ValueError):
            await b.execute(step, "fixture-browse")
        await b.execute(
            {"type": "click", "targetRef": await find(b, "link", b.case)},
            "fixture-browse",
        )
        self.assertTrue(await b.verify({"type": "text_present", "text": "Case C-110"}))
        self.assertTrue(
            b.grade({"caseId": b.case, "openItems": 5, "status": "Needs review"})[
                "passed"
            ]
        )

    async def test_prepare_and_commit_under_separate_definitions(self):
        b = await self.browser("structured_record_update")
        for name in (b.case, "Edit case"):
            await b.execute(
                {"type": "click", "targetRef": await find(b, "link", name)},
                "fixture-browse",
            )
        controls = {n["name"]: n["targetRef"] for n in await b.observe()}
        save = {"type": "click", "targetRef": controls["Save case"]}
        for definition in ("fixture-prepare", "fixture-browse", "fixture-commit"):
            with self.assertRaises(ValueError):
                await b.execute(save, definition)
        with self.assertRaises(ValueError):
            await b.execute(
                {"type": "fill", "targetRef": controls["Owner"], "value": "Other"},
                "fixture-prepare",
            )
        await b.execute(
            {"type": "fill", "targetRef": controls["Owner"], "value": b.desired_owner},
            "fixture-prepare",
        )
        self.assertTrue(
            await b.verify(
                {
                    "type": "field_equals",
                    "targetRef": controls["Owner"],
                    "equals": b.desired_owner,
                }
            )
        )
        await b.execute(
            {"type": "select", "targetRef": controls["Status"], "values": ["Ready"]},
            "fixture-prepare",
        )
        b.expect_commit("op-current", "step-save")
        await b.execute(save, "fixture-commit")
        self.assertTrue(b.committed("op-current", "step-save"))
        self.assertFalse(b.committed("op-other", "step-save"))
        self.assertFalse(b.committed("op-current", "step-other"))
        self.assertTrue(
            await b.verify({"type": "text_present", "text": "Saved C-110, revision 1."})
        )
        with self.assertRaises(ValueError):
            await b.execute(save, "fixture-commit")
        await b.execute(
            {"type": "click", "targetRef": await find(b, "link", "Reopen " + b.case)},
            "fixture-browse",
        )
        answer = {"caseId": b.case, "status": "Ready", "owner": b.desired_owner}
        self.assertTrue(b.grade(answer)["passed"])

    async def test_exact_durable_commit_witness_survives_lost_verification(self):
        b = await self.browser("structured_record_update")
        for name in (b.case, "Edit case"):
            await b.execute(
                {"type": "click", "targetRef": await find(b, "link", name)},
                "fixture-browse",
            )
        controls = {n["name"]: n["targetRef"] for n in await b.observe()}
        await b.execute(
            {"type": "fill", "targetRef": controls["Owner"], "value": b.desired_owner},
            "fixture-prepare",
        )
        await b.execute(
            {"type": "select", "targetRef": controls["Status"], "values": ["Ready"]},
            "fixture-prepare",
        )
        save = {"type": "click", "targetRef": controls["Save case"]}
        with self.assertRaisesRegex(ValueError, "broker must identify"):
            await b.execute(save, "fixture-commit")

        def revoke_at(threshold):
            count = 0

            def guard():
                nonlocal count
                count += 1
                if count >= threshold:
                    raise ValueError("fixture controller revoked")

            return guard

        # First call stops after the private arm and before the actual click is sent.
        b.expect_commit("op-refused", "save")
        b.set_dispatch_guard(revoke_at(2))
        with self.assertRaises(ValueError):
            await b.execute(save, "fixture-commit")
        self.assertFalse(b.committed("op-refused", "save"))

        # Second call sends the click; its post-input snapshot is refused. No page
        # text is available to prove the outcome, but the atomic fixture receipt is.
        b.expect_commit("op-uncertain", "save")
        b.set_dispatch_guard(revoke_at(3))
        with self.assertRaises(RuntimeError):
            await b.execute(save, "fixture-commit")
        self.assertTrue(b.quiescent)
        self.assertTrue(b.committed("op-uncertain", "save"))
        self.assertFalse(b.committed("op-refused", "save"))
        self.assertFalse(b.committed("op-uncertain", "different-step"))
        self.assertEqual(b._site.durable(), (1, "Ready", b.desired_owner, 1, 1))
        replacement = await self.browser("structured_record_update")
        self.assertFalse(replacement.committed("op-uncertain", "save"))

    async def test_semantic_queue_filter_actual_visible_contents(self):
        b = await self.browser("semantic_ui_regression")
        await b.execute(
            {"type": "click", "targetRef": await find(b, "link", "Open review queue")},
            "fixture-browse",
        )
        controls = {n["name"]: n["targetRef"] for n in await b.observe()}
        await b.execute(
            {"type": "select", "targetRef": controls["Filter"], "values": ["review"]},
            "fixture-prepare",
        )
        await b.execute(
            {"type": "click", "targetRef": controls["Apply filter"]}, "fixture-browse"
        )
        self.assertTrue(
            await b.verify(
                {
                    "type": "all",
                    "conditions": [
                        {
                            "type": "url_equals",
                            "url": b.origin + "/queue?filter=review",
                        },
                        {"type": "text_present", "text": b.case},
                    ],
                }
            )
        )
        self.assertFalse(await b.verify({"type": "text_present", "text": "C-111"}))
        self.assertTrue(
            b.grade({"filter": "Needs review", "visibleCaseIds": [b.case], "count": 1})[
                "passed"
            ]
        )

    async def test_three_way_preparation_preserves_divergent_fill_and_selection(self):
        browser = await self.browser("structured_record_update")
        for name in (browser.case, "Edit case"):
            await browser.execute(
                {"type": "click", "targetRef": await find(browser, "link", name)},
                "fixture-browse",
            )
        controls = {n["name"]: n["targetRef"] for n in await browser.observe()}
        owner, status = controls["Owner"], controls["Status"]

        # The isolated fixture harness plays the person using the same finite semantic
        # driver commands. The frozen observation and proposal retain their original base.
        await browser._driver.call(
            "browser_type",
            {"target": browser._binding(owner)[2], "text": "Operator choice"},
        )
        await browser._driver.call(
            "browser_select_option",
            {"target": browser._binding(status)[2], "values": ["Archived"]},
        )
        for action, ref, value in [
            (
                {"type": "fill", "targetRef": owner, "value": browser.desired_owner},
                owner,
                "Operator choice",
            ),
            (
                {"type": "select", "targetRef": status, "values": ["Ready"]},
                status,
                "Archived",
            ),
        ]:
            with self.assertRaisesRegex(
                ValueError, "changed since approved observation"
            ):
                await browser.execute(action, "fixture-prepare")
            self.assertTrue(
                await browser.verify(
                    {"type": "field_equals", "targetRef": ref, "equals": value}
                )
            )
        self.assertEqual(
            browser._site.durable(), (0, "Needs review", "Unassigned", 0, 0)
        )

    async def test_three_way_already_desired_is_known_no_dispatch(self):
        browser = await self.browser("structured_record_update")
        for name in (browser.case, "Edit case"):
            await browser.execute(
                {"type": "click", "targetRef": await find(browser, "link", name)},
                "fixture-browse",
            )
        owner = await find(browser, "textbox", "Owner")
        await browser._driver.call(
            "browser_type",
            {"target": browser._binding(owner)[2], "text": browser.desired_owner},
        )
        with self.assertRaisesRegex(ValueError, "already prepared"):
            await browser.execute(
                {"type": "fill", "targetRef": owner, "value": browser.desired_owner},
                "fixture-prepare",
            )
        self.assertTrue(
            await browser.verify(
                {
                    "type": "field_equals",
                    "targetRef": owner,
                    "equals": browser.desired_owner,
                }
            )
        )

    async def test_stop_at_actual_driver_write_blocks_input_after_precheck(self):
        browser = await self.browser("structured_record_update")
        ref = await find(browser, "link", browser.case)
        guard_calls = 0

        def stop_on_input():
            nonlocal guard_calls
            guard_calls += 1
            if (
                guard_calls == 2
            ):  # Allow fresh snapshot, revoke before click reaches MCP.
                raise ValueError("fixture stop")

        browser.set_dispatch_guard(stop_on_input)
        with self.assertRaises(ValueError):
            await browser.execute({"type": "click", "targetRef": ref}, "fixture-browse")
        browser.set_dispatch_guard(None)
        self.assertTrue(
            await browser.verify({"type": "text_present", "text": "Case dashboard"})
        )
        self.assertEqual(guard_calls, 2)

    async def test_stop_after_input_before_verification_preserves_unknown(self):
        browser = await self.browser("structured_record_update")
        ref = await find(browser, "link", browser.case)
        guard_calls = 0

        def stop_on_verification():
            nonlocal guard_calls
            guard_calls += 1
            if guard_calls >= 3:
                raise ValueError("fixture stop")

        browser.set_dispatch_guard(stop_on_verification)
        with self.assertRaises(RuntimeError):
            await browser.execute({"type": "click", "targetRef": ref}, "fixture-browse")
        browser.set_dispatch_guard(None)
        self.assertTrue(
            await browser.verify(
                {"type": "text_present", "text": "Case " + browser.case}
            )
        )
        self.assertEqual(guard_calls, 3)

    async def test_scope_rejects_external_navigation_decoy_unreviewed_action_and_sessionless_http(
        self,
    ):
        b = await self.browser("dashboard_lookup")
        ref = await find(b, "link", "C-111")
        for action in (
            {"type": "navigate", "url": "https://example.invalid/"},
            {"type": "click", "targetRef": ref},
            {"type": "press", "targetRef": ref, "key": "Enter"},
        ):
            with self.assertRaises(ValueError):
                await b.execute(action, "fixture-browse")
        with self.assertRaises(HTTPError) as response:
            urlopen(b.origin + "/cases/" + b.case, timeout=2)
        self.assertEqual(response.exception.code, 403)
        response.exception.close()
        self.assertEqual(b._site.durable(), (0, "Needs review", "Unassigned", 0, 0))


if __name__ == "__main__":
    unittest.main()
