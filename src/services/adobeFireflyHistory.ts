/**
 * Generation history cleanup. Firefly saves EVERY generated image (API ones included) into the
 * account's /appassets/firefly-generations folder, which counts against the 100 GB cloud storage
 * (~7 MB per 2K image). cleanGenerationHistory(token) lists it newest first, keeps the newest
 * HISTORY_KEEP items and permanently deletes the rest; call it on whatever schedule suits the
 * deployment. Image responses already carry b64_json, and the presigned URL keeps working after the
 * history item is deleted, so clients lose nothing.
 *
 * Wire captured from firefly.adobe.com:
 *   list:   POST platform-cs-edge.adobe.io/graphql  resolveUserHome → assetByRelativePath → childrenConnection
 *   delete: POST platform-cs-edge.adobe.io/content/directory/ops  [{op:"delete", id, target:{repo:assetId, repo:repositoryId}}]
 *           → 202 (async, monitor link in Location); the same op the web's "Delete permanently" sends.
 */

const EDGE = "https://platform-cs-edge.adobe.io";
export const HISTORY_KEEP = 20;
const PAGE = 100;
const BATCH = 50;

const LIST_QUERY = `query GH($after: String, $first: Int!) {
  home: resolveUserHome { ... on DirectoryImpl {
    gen: assetByRelativePath(relativePath: "/appassets/firefly-generations") { ... on DirectoryImpl {
      c: childrenConnection(first: $first, after: $after, orderBy: [{ field: CREATE_DATE, direction: DESCENDING }]) {
        pageInfo { hasNextPage endCursor }
        edges { node { ... on Asset { repo_assetId repository { repo_repositoryId } } } }
      } } } } } }`;

export type HistoryItem = { id: string; repo: string };
type Fetch = typeof fetch;

function headers(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    "x-api-key": "clio-playground-web",
    origin: "https://firefly.adobe.com",
    referer: "https://firefly.adobe.com/",
    "user-agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
    ...extra,
  };
}

/** Whole history, newest first. */
export async function listGenerationHistory(token: string, fetchImpl: Fetch = fetch): Promise<HistoryItem[]> {
  const items: HistoryItem[] = [];
  let after: string | null = null;
  for (;;) {
    const res = await fetchImpl(`${EDGE}/graphql`, {
      method: "POST",
      headers: headers(token, { "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({ operationName: "GH", variables: { first: PAGE, after }, query: LIST_QUERY }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`history list HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as any;
    const c = json?.data?.home?.gen?.c;
    if (!c) return items; // nothing generated yet → no folder
    for (const e of c.edges ?? []) {
      const n = e?.node;
      if (n?.repo_assetId && n?.repository?.repo_repositoryId) items.push({ id: n.repo_assetId, repo: n.repository.repo_repositoryId });
    }
    if (!c.pageInfo?.hasNextPage) return items;
    after = c.pageInfo.endCursor;
  }
}

/** Permanently delete in batches; returns how many were sent (Adobe processes them async). */
export async function deleteHistoryItems(token: string, items: HistoryItem[], fetchImpl: Fetch = fetch): Promise<number> {
  let sent = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    const ops = items.slice(i, i + BATCH).map((it) => ({
      op: "delete",
      id: it.id,
      target: { "repo:assetId": it.id, "repo:repositoryId": it.repo },
      recursive: false,
    }));
    const res = await fetchImpl(`${EDGE}/content/directory/ops`, {
      method: "POST",
      headers: headers(token, {
        "content-type": "application/vnd.adobe.asset-operation+json",
        directive: "link-2023",
        "link-options": "absolute-base,long-form-rel",
        prefer: "respond-async, wait=5",
      }),
      body: JSON.stringify(ops),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`history delete HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    sent += ops.length;
  }
  return sent;
}

/** One pass: keep the newest HISTORY_KEEP items. */
export async function cleanGenerationHistory(token: string, fetchImpl: Fetch = fetch): Promise<{ total: number; deleted: number }> {
  const all = await listGenerationHistory(token, fetchImpl);
  const deleted = await deleteHistoryItems(token, all.slice(HISTORY_KEEP), fetchImpl);
  return { total: all.length, deleted };
}
