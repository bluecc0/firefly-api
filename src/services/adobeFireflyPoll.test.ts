import assert from "node:assert/strict";
import { test } from "node:test";
import { pollAdobeJob } from "./adobeFireflyPoll.ts";

test("a poll error carrying x-task-status: FAILED ends the job at once", async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response(
      JSON.stringify({ error_code: "image_unsafe", message: "The generated images appear to be unsafe." }),
      { status: 451, headers: { "x-task-status": "FAILED", "content-type": "application/json" } }
    );
  }) as typeof fetch;

  await assert.rejects(
    pollAdobeJob({ pollUrl: "https://example.test/job", accessToken: "t", kind: "image", timeoutMs: 5_000, pollIntervalMs: 10, fetchImpl }),
    (err: any) => err.status === 422 && err.code === "image_unsafe" && /appear to be unsafe/.test(err.message)
  );
  assert.equal(calls, 1);
});

test("a 451 without a failed task status is still retried", async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    if (calls < 3) return new Response("", { status: 451 });
    return new Response(JSON.stringify({ status: "FAILED" }), { status: 200 });
  }) as typeof fetch;

  await assert.rejects(
    pollAdobeJob({ pollUrl: "https://example.test/job", accessToken: "t", kind: "image", timeoutMs: 5_000, pollIntervalMs: 10, fetchImpl }),
    (err: any) => err.code === "job_failed" && err.status === 502
  );
  assert.equal(calls, 3);
});
