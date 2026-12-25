# Failure modes: the site's tests compile a component once

Written before the tests and the code (25 December 2026). Tests: `tests/compile-cache.test.mjs` (the numbers in the names).

The site's tests run one process per file. 40 of them loaded Babel and compiled the components they draw, each for itself, the same ones again and again: about a third
of the processor time of the whole suite (74 s on the Mac), which agents ran 214 times.

**The rule.** `tests/support/compile.mjs` alone compiles. It keeps each result under `dashboard/node_modules/.cache/vega-tests`, named after everything that makes it: the
source, the file's name, the options, the version of Next.js that carries Babel. Each file keeps its own process.

| # | What could go wrong | What must happen |
|---|---|---|
| CC1 | The same source again, in another process | the same code, without loading Babel |
| CC2 | The source, the file, the options or Next.js changed | compiled again |
| CC3 | A kept file is cut short or altered | compiled again and replaced |
| CC4 | The folder cannot be written | compiled, nothing kept, no failure |
| CC5 | The source does not compile | the same error each time, nothing kept |
| CC6 | Several processes compile the same source at once | each has the whole code, no temporary file left |
| CC7 | The folder grows with each version of each component | the oldest files go past a limit |
| CC8 | A new test calls Babel itself | refused by a test |
