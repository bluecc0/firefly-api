import test from "node:test";
import assert from "node:assert/strict";
import { cleanGenerationHistory, HISTORY_KEEP } from "./adobeFireflyHistory.ts";

test("cleanGenerationHistory pages the list, keeps the newest, deletes the rest in batches", async () => {
  const ids = Array.from({ length: 130 }, (_, i) => `urn:aaid:sc:AP:${i}`); // newest first
  const deleted: string[] = [];
  let listCalls = 0;
  const fake = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.endsWith("/graphql")) {
      const start = body.variables.after ? Number(body.variables.after) : 0;
      listCalls++;
      const page = ids.slice(start, start + 100);
      const next = start + 100 < ids.length;
      return new Response(JSON.stringify({ data: { home: { gen: { c: {
        pageInfo: { hasNextPage: next, endCursor: String(start + 100) },
        edges: page.map((id) => ({ node: { repo_assetId: id, repository: { repo_repositoryId: "urn:repo" } } })),
      } } } } }));
    }
    assert.ok(body.length <= 50);
    for (const op of body) { assert.equal(op.op, "delete"); assert.equal(op.target["repo:repositoryId"], "urn:repo"); deleted.push(op.id); }
    return new Response(null, { status: 202 });
  }) as unknown as typeof fetch;

  const r = await cleanGenerationHistory("tok", fake);
  assert.equal(listCalls, 2);
  assert.deepEqual(r, { total: 130, deleted: 130 - HISTORY_KEEP });
  assert.deepEqual(deleted, ids.slice(HISTORY_KEEP));
});
