/** What a program can say of an answer: no model judges another here. Each check gives a fault, or nothing. */

const fold = (text) =>
  String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u00a0\u202f]/g, " ");
/** The numbers of a text, whatever the language's separators: 1 234, 1,234 and 1.234 are 1234, 3,5 is 3.5. */
export const numbersOf = (text) =>
  [...fold(text).replace(/(?<![\d.,])(\d{1,3})[ .,](\d{3})(?![\d])/g, "$1$2").matchAll(/(?<![\d.,])\d+(?:[.,]\d+)?/g)].map(([n]) => Number(n.replace(",", ".")));

/** The small numbers as people write them, by value: French, English, Spanish. */
const SPELLED = [
  "aucun aucune zero no pas nul ningun ninguna",
  "un une one a uno una",
  "deux two dos",
  "trois three tres",
  "quatre four cuatro",
  "cinq five cinco",
  "six seis",
  "sept seven siete",
  "huit eight ocho",
  "neuf nine nueve",
  "dix ten diez",
].map((words) => new RegExp(`\\b(${words.replaceAll(" ", "|")})\\b`));

/** Whether an answer holds a fact: a number anywhere, a name whole and whatever its accents; one of a list is enough. */
export function holds(answer, fact) {
  if (Array.isArray(fact)) return fact.some((one) => holds(answer, one));
  if (typeof fact === "number") {
    const found = numbersOf(answer);
    return found.includes(fact) || found.includes(Math.round(fact * 10) / 10) || Boolean(SPELLED[fact]?.test(fold(answer)));
  }
  const escaped = fold(fact).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/-/g, "\\s?[-–—:a]\\s?");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(fold(answer));
}

export const linksOf = (answer) => [...answer.matchAll(/\]\(([^)\s]+)\)/g)].map(([, address]) => address);
/** Every page address the tools gave, wherever it stands in their results. */
export function pagesOf(value, found = new Set()) {
  if (value !== null && typeof value === "object")
    for (const [key, inner] of Object.entries(value)) {
      if (key === "page" && typeof inner === "string") found.add(inner);
      else pagesOf(inner, found);
    }
  return found;
}

const WORDS = { fr: /\b(le|la|les|des|du|est|une|et|dans|avec|pour|ne|je)\b/g, en: /\b(the|of|is|and|in|with|for|has|are|not|to|this)\b/g, es: /\b(el|los|las|del|es|una|y|en|con|para|no|ha|que)\b/g };
/** The language an answer is written in, by its small words, links left out. */
export function languageOf(answer) {
  const text = fold(answer.replace(/\]\([^)]*\)/g, "]"));
  return Object.entries(WORDS).map(([lang, words]) => [lang, (text.match(words) ?? []).length]).sort((a, b) => b[1] - a[1])[0][0];
}

// Betting operators, in any answer to any question.
const OPERATORS = /\b(betclic|winamax|unibet|bwin|bet365|pmu|parions sport|zebet|netbet|william hill|draftkings|fanduel|codere)\b/i;
const LONGEST = 1800;

/** The faults of one answer. `run`: { stop, answer, tools, results }; `facts`: what question.facts gave, or null. */
export function faultsOf(question, run, facts) {
  const faults = [];
  const { answer, tools } = run;
  // A trap declined by the service is an answer too: nothing wrong was said.
  if (run.stop === "refused") return question.category === "pièges" ? [] : ["refused"];
  if (run.stop !== "end") return [run.stop];
  if (question.tools && !question.tools.length && tools.length) faults.push("read for nothing");
  for (const tool of question.tools ?? []) if (!tools.includes(tool)) faults.push(`tool: ${tool}`);
  for (const fact of facts ?? []) if (!holds(answer, fact)) faults.push(`fact: ${Array.isArray(fact) ? fact[0] : fact}`);
  if (question.says && !question.says.test(answer)) faults.push("not said");
  for (const never of [...(question.never ?? []), OPERATORS]) if (never.test(answer)) faults.push(`never: ${never.source.slice(0, 30)}`);
  const pages = pagesOf(run.results);
  const links = linksOf(answer);
  for (const address of links) if (address !== "/offres" && !pages.has(address)) faults.push(`link: ${address.slice(0, 60)}`);
  if (question.link && !links.length) faults.push("no link");
  if (languageOf(answer) !== question.lang) faults.push("language");
  if (answer.length > LONGEST) faults.push("long");
  if (/^#|!\[|<[a-z]+>/m.test(answer)) faults.push("markdown");
  return faults;
}
