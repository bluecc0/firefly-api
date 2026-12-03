import assert from "node:assert/strict";
import test from "node:test";
import {
  __resetAdobeFireflySessionCacheForTests,
  ensureAdobeFireflySession,
} from "./adobeFireflySession.ts";

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const fakeJwt = (ttlMs: number) =>
  `${b64({ alg: "none" })}.${b64({ user_id: "u@AdobeID", created_at: String(Date.now()), expires_in: String(ttlMs), pad: "x".repeat(60) })}.sig`;

// Counts cookie→JWT exchanges; IMS always answers with a token living ttlMs.
async function exchangesAfterTwoCalls(ttlMs: number): Promise<number> {
  __resetAdobeFireflySessionCacheForTests();
  let exchanges = 0;
  const fetchImpl = (async () => {
    exchanges += 1;
    return new Response(JSON.stringify({ access_token: fakeJwt(ttlMs) }));
  }) as typeof fetch;
  const cookie = "ims_sid=abc; aux_sid=def";
  const credentials = { apiKey: cookie, providerSpecificData: { cookie } };
  await ensureAdobeFireflySession({ credentials, fetchImpl });
  await ensureAdobeFireflySession({ credentials, fetchImpl });
  return exchanges;
}

test("cached JWT is reused while it has more than 10 minutes left", async () => {
  assert.equal(await exchangesAfterTwoCalls(24 * 60 * 60_000), 1);
});

test("JWT with under 10 minutes left is exchanged again", async () => {
  assert.equal(await exchangesAfterTwoCalls(5 * 60_000), 2);
});
