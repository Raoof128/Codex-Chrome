import { execFile, spawn } from "node:child_process";
import { cp } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { once } from "node:events";
import assert from "node:assert/strict";

const run = promisify(execFile);
export async function fixturePanel(root, work, state) {
  const dir = join(work, "PanelSmoke.app");
  const target = join(dir, "Contents/MacOS/CompanionPanel");
  await cp(join(root, "dist/Companion Control.app"), dir, { recursive: true });
  const files = ["ControlClient", "PanelModel", "PanelView"].map((f) =>
    join(root, "native/Sources/CompanionPanel/" + f + ".swift"),
  );
  await run(
    "/usr/bin/xcrun",
    ["swiftc", "-parse-as-library", ...files, join(root, "native/Tests/PanelSmoke.swift"), "-o", target],
    { timeout: 120000 },
  );
  await run("/usr/bin/codesign", ["--force", "--sign", "-", dir]);
  const driver = spawn(target, ["--state-dir", state], { stdio: ["pipe", "pipe", "inherit"] });
  const exited = once(driver, "exit");
  const lines = createInterface({ input: driver.stdout })[Symbol.asyncIterator]();
  async function request(...args) {
    driver.stdin.write(JSON.stringify(args) + "\n");
    const line = await Promise.race([lines.next(), delay(14500, null, { ref: false })]);
    assert.ok(line && !line.done, "Swift panel did not complete " + args[0]);
    const result = JSON.parse(line.value);
    assert.equal(result.ok, true);
    return result;
  }
  return {
    request,
    async close() {
      try {
        await request("close");
        assert.deepEqual(await Promise.race([exited, delay(5000, null, { ref: false })]), [0, null]);
      } finally {
        if (driver.exitCode === null && driver.signalCode === null) driver.kill();
      }
    },
    retire() {
      if (driver.exitCode === null && driver.signalCode === null) driver.kill();
    },
  };
}
