/**
 * The page's own files, code and styles, that the connection lost. A page is some seventy files of code: one of them
 * lost, and nothing on it answers any more. The bundler asks again once, within 0.6 s, and only for code that comes
 * later; for the files the page starts with, nobody does. Failure modes: LC-1 to LC-8,
 * docs/audits/2026-12-25/FAILURE_MODES_LOST_CONNECTION.md.
 *
 * In the page's head, so that no lost file can take it away. A failure is heard here before the bundler hears it, and
 * kept from it. One file, for all those lost, is asked until the line is back; then each is asked, and its tag put back
 * once the browser holds it. An answer that refuses a file (404: an older deployment's) is final. After TOLD tries,
 * some seven seconds, a file that does not come although the site answers is told to the bundler, and the site's error
 * page comes as it did at once. While the line itself is down the page stays as it is, for two minutes; or, when the
 * browser says that it is offline, until it no longer says so.
 */
export const PAUSES = [
  200,
  500,
  1000,
  2000,
  3000,
  5000,
  5000,
  ...Array(12).fill(10_000),
];
export const TOLD = 5;

/* Runs alone in the page: nothing else of this module is within its reach. */
function keep(pauses, told) {
  const FILES =
    'script[src^="/_next/static/"],link[rel=stylesheet][href^="/_next/static/"]';
  // Address -> its tags (the page's own, then the copies), how often it failed, whether a copy is on its way.
  const lost = new Map(),
    refused = new Set(),
    heard = new WeakSet();
  let step = 0,
    crowd = 99,
    timer = 0,
    asking = false;

  const address = (tag) => tag.getAttribute("src") || tag.getAttribute("href");
  const tell = (tags, type) => {
    for (const tag of tags) tag.dispatchEvent(new Event(type));
  };
  const waiting = () => [...lost.keys()].filter((url) => !lost.get(url).out);
  const plan = () => {
    if (timer || asking || step >= pauses.length || !waiting().length) return;
    timer = setTimeout(round, pauses[step++] * (0.75 + Math.random() / 2));
  };
  const lose = (tag) => {
    heard.add(tag);
    const url = address(tag),
      file = lost.get(url) || { tags: [], failures: 0 };
    if (!file.tags.includes(tag)) file.tags.push(tag);
    file.out = false;
    lost.set(url, file);
    // The browser gets the file and still refuses it as code: no more of it.
    if (++file.failures > 4) release(url);
    else plan();
  };
  // The page's own tag takes its place back, for that is the one the bundler listens to, and says that it failed.
  const release = (url) => {
    const { tags } = lost.get(url);
    lost.delete(url);
    refused.add(url);
    if (tags.length > 1) tags[tags.length - 1].replaceWith(tags[0]);
    tell(tags, "error");
  };
  const putBack = (url) => {
    const file = lost.get(url),
      tag = file.tags[file.tags.length - 1],
      copy = document.createElement(tag.tagName);
    for (const { name, value } of tag.attributes)
      copy.setAttribute(name, value);
    file.tags.push(copy);
    file.out = true;
    tag.replaceWith(copy);
  };

  /* True once the site has given an answer about this file. */
  const ask = async (url) => {
    try {
      // The site's own answer: the browser keeps for a year a 404 that was only a moment's.
      const answer = await fetch(url, { cache: "no-cache" });
      if (answer.status >= 500) throw answer;
      if (answer.ok) await answer.arrayBuffer();
      if (lost.has(url)) (answer.ok ? putBack : release)(url);
      return true;
    } catch {
      // Another file speaks for all of them next time.
      const file = lost.get(url);
      if (lost.delete(url)) lost.set(url, file);
      return false;
    }
  };
  const answers = () =>
    fetch("/robots.txt", { method: "HEAD", cache: "no-store" }).then(
      () => true,
      () => false,
    );
  async function round() {
    timer = 0;
    const [first, ...others] = waiting().slice(0, crowd + 1);
    if (asking || !first) return;
    asking = true;
    if (await ask(first)) {
      const answered = await Promise.all(others.map(ask));
      // A site that answers one request and refuses the crowd gets half the crowd next time, not all of it.
      crowd = answered.includes(false)
        ? Math.floor(others.length / 2)
        : crowd * 2 + 1;
    } else if (
      (step === told && (await answers())) ||
      (step === pauses.length && navigator.onLine !== false)
    )
      for (const url of waiting()) {
        const [own] = lost.get(url).tags;
        release(url);
        // Nobody took it away: a file the page starts with. Still asked, more and more seldom.
        if (own.isConnected) lose(own);
      }
    asking = false;
    plan();
  }
  const again = () => {
    if (document.hidden) return;
    step = 0;
    refused.clear();
    clearTimeout(timer);
    round();
  };

  const listen = (type, hear) =>
    document.addEventListener(
      type,
      (event) => event.target.matches?.(FILES) && hear(event.target, event),
      true,
    );
  listen("error", (tag, event) => {
    const url = address(tag);
    if (!lost.has(url)) {
      if (refused.has(url)) return;
      // A new trouble: what an older one left of the pauses would let this file wait for minutes, or for ever.
      if (!lost.size || step >= pauses.length) step = 0;
    }
    event.stopImmediatePropagation();
    lose(tag);
  });
  listen("load", (tag) => {
    heard.add(tag);
    const file = lost.get(address(tag));
    if (!file) return;
    lost.delete(address(tag));
    step = 0;
    tell(
      file.tags.filter((other) => other !== tag),
      "load",
    );
  });
  addEventListener("online", again);
  document.addEventListener("visibilitychange", again);

  // This script waits for the styles above it: what was lost meanwhile was not heard. Safari keeps no record of a failed
  // file, only of those that came: the page is looked at again when it has ended loading.
  const before = [...document.querySelectorAll(FILES)];
  const came = (tag, ended) => {
    if ("sheet" in tag)
      try {
        return tag.sheet.cssRules.length > 0;
      } catch {
        return false;
      }
    const seen = performance.getEntriesByName(tag.src)[0];
    return seen ? !seen.responseEnd || seen.responseStatus !== 0 : !ended;
  };
  const missed = (ended) => {
    for (const tag of before)
      if (!heard.has(tag) && !came(tag, ended)) lose(tag);
  };
  missed(false);
  // A browser that keeps no record even of the page (Firefox against fingerprinting) says nothing of its files.
  addEventListener(
    "load",
    () => performance.getEntriesByType("navigation").length && missed(true),
    { once: true },
  );
}

export const codeRetryScript = `(${keep})(${JSON.stringify(PAUSES)},${TOLD})`;
