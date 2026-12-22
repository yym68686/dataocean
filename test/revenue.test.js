import assert from "node:assert/strict";
import test from "node:test";
import { singleFlight } from "../server/singleFlight.js";
import { getSub2ApiSummary } from "../server/sub2api.js";

test("identical work is shared only while pending, even after failure", async () => {
  let calls = 0;
  const run = singleFlight(async (value) => {
    calls++;
    if (calls === 1) throw new Error("unavailable");
    return value;
  });
  const first = run("USD");
  assert.equal(first, run("USD"));
  await assert.rejects(first, /unavailable/);
  assert.deepEqual(await Promise.all([run("USD"), run("USD"), run("CNY")]), ["USD", "USD", "CNY"]);
  assert.equal(calls, 3);
  await run("USD");
  assert.equal(calls, 4);
});

test("an unavailable Sub2API has a deadline, then concurrent summaries recover together", async (t) => {
  process.env.SUB2API_ADMIN_API_KEY = "test-only";
  process.env.SUB2API_BASE_URL = "https://example.invalid";
  process.env.SUB2API_TIMEOUT_MS = "50";
  process.env.SUB2API_START_DATE = "2020-01-01";
  let calls = 0;
  let offline = true;
  const aborted = [];
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    calls++;
    if (!offline) return Response.json({ data: { groups: [] } });
    const request = new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error("missing timeout")), 500);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason);
      });
    });
    aborted.push(request);
    return request;
  });
  await assert.rejects(getSub2ApiSummary(), { status: 504 });
  await Promise.allSettled(aborted);
  await new Promise((resolve) => setImmediate(resolve));
  offline = false;
  await assert.rejects(getSub2ApiSummary(), { status: 504 });
  assert.equal(calls, 2);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 31_000);
  await assert.rejects(getSub2ApiSummary(), { status: 504 });
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.all([getSub2ApiSummary(), getSub2ApiSummary()]);
  assert.equal(calls, 4);
});
