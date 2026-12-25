// A reporter for `node --test` (api_suites.py): one line `duration api/<file> <seconds>` per test file, from the start of its
// process to its end, so its hooks count (a file's data is often built in before()). durations.py reads them in the logs.
import { basename } from "node:path";

export default async function* fileSeconds(events) {
  for await (const { type, data } of events)
    if (type === "test:complete" && data.nesting === 0 && data.name.endsWith(".test.mjs"))
      yield `duration api/${basename(data.name)} ${(data.details.duration_ms / 1000).toFixed(1)}\n`;
}
