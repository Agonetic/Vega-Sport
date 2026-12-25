// Reads that a dropped connection cut, asked again (docs/FAILURE_MODES_TOOLS.md § 12).
const PAUSES = [500, 1500];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * `read(last)`, asked again when the connection cut it. An answer, even an error with its `status`, is final, and so is
 * a read of the API that has already waited for the line (`final`, public-api-fetch.js).
 */
export async function again(read, { sleep = wait } = {}) {
  for (let tried = 0; ; tried++) {
    const last = tried === PAUSES.length;
    try {
      return await read(last);
    } catch (error) {
      if (last || error?.status || error?.final || error?.name === "AbortError")
        throw error;
      await sleep(PAUSES[tried]);
    }
  }
}

/** A JSON file of the site. One that does not come is asked again; the last try waits as long as it takes. */
export const siteFile = (url, { fetcher = fetch, limit = 8000, sleep } = {}) =>
  again(
    async (last) => {
      const response = await fetcher(
        url,
        last ? undefined : { signal: AbortSignal.timeout(limit) },
      );
      if (!response.ok)
        throw Object.assign(new Error(`HTTP ${response.status}`), {
          status: response.status,
        });
      return response.json();
    },
    { sleep },
  );

/** The tools' texts in a language; in English for a language that has no file, not for a cut connection. */
export const toolTexts = (lang, options) =>
  siteFile(`/i18n/tools/${lang}.json`, options).catch((error) =>
    error?.status && lang !== "en"
      ? toolTexts("en", options)
      : Promise.reject(error),
  );
