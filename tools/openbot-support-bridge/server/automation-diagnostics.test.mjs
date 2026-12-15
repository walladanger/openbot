import assert from "node:assert/strict";
import test from "node:test";
import { inspectAutomation } from "./automation-diagnostics.mjs";

const base = {
  readUrl: async () => "http://127.0.0.1:12345",
  readToken: async () => "test-credential-for-fixture-only",
  request: async () => [{ id: "agent-1" }],
};

test("reports missing configuration without revealing paths", async () => {
  const missing = Object.assign(Error("private path"), { code: "ENOENT" });
  const result = await inspectAutomation("private", { ...base, readUrl: async () => { throw missing; } });
  assert.equal(result.state, "not-configured");
  assert.doesNotMatch(JSON.stringify(result), /private path/);
});
test("rejects non-loopback URLs before reading credentials", async () => {
  let read = false;
  const result = await inspectAutomation("private", {
    ...base, readUrl: async () => "http://example.com:12345", readToken: async () => { read = true; },
  });
  assert.equal(result.state, "invalid-url");
  assert.equal(read, false);
});
test("distinguishes denied and unavailable services without exposing errors", async () => {
  for (const [message, expected] of [["Service returned HTTP 401.", "access-denied"], ["sensitive detail", "service-unavailable"]]) {
    const result = await inspectAutomation("private", { ...base, request: async () => { throw Error(message); } });
    assert.equal(result.state, expected);
    assert.doesNotMatch(JSON.stringify(result), /sensitive detail|test-credential/);
  }
});
test("reports connected agent count and validates response shape", async () => {
  assert.deepEqual(await inspectAutomation("private", base), { state: "connected", agentCount: 1 });
  assert.equal((await inspectAutomation("private", { ...base, request: async () => ({}) })).state, "unexpected-response");
});
