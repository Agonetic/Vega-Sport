const unsupported = (error) =>
  [404, 405, 501].includes(
    error?.status ??
      Number(String(error?.message || "").match(/\bHTTP\s+(\d{3})\b/)?.[1]),
  );

/** The match's own route answers for an absent summary, never for a transient failure. */
export async function loadRemoteMatch(id, client, read, options = {}) {
  try {
    const summary = await read(
      "/api/matches/" + encodeURIComponent(id) + "/summary",
      options,
    );
    if (summary?.data?.match) {
      return summary.data.state === "pending"
        ? { ...summary.data.match, summaryState: "pending" }
        : summary.data.match;
    }
  } catch (error) {
    if (!unsupported(error)) throw error;
  }
  return client.normalizedRemote(
    (await client.request("matches/" + encodeURIComponent(id), options)).data,
  );
}

/** A finished match whose summary has its statistics, the last to reach the base of what its « Résumé » shows. */
export const isFull = (match) =>
  match?.status === "finished" && Boolean(match.stats?.length);
