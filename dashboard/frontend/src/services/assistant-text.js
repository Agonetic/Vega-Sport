/**
 * The assistant's answer, from the little Markdown it writes to blocks the page draws (components/AssistantAnswer.jsx).
 * The text is a model's: nothing here makes HTML, and a link is one only when it leads to a page of the site, a path
 * with a single slash. Everything else stays the words it was. Tests: tests/assistant-page.test.mjs.
 */
const PAGE = /^\/(?![/\\])[^\s\\]*$/;
const INLINE = /\*\*(.+?)\*\*|!?\[([^\]]*)\]\(([^()\s]*)\)|`([^`]+)`/g;

/** A line's pieces: a string, { strong: pieces } or { href, text }. */
export function inline(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    if (m[1] !== undefined) out.push({ strong: inline(m[1]) });
    else if (m[4] !== undefined) out.push(m[4]);
    else if (m[0][0] !== "!" && PAGE.test(m[3]))
      out.push({ href: m[3], text: m[2].replaceAll("**", "") });
    else out.push(m[2]);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const cells = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());
const RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const ITEM = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/;
/** A figure, its sign and its unit: the column is then set on the right. */
const FIGURE = /^[-+−]?[\d\s.,:/–-]*\d[\d\s.,:/–-]*(?:%|€|M|k|min)?$/u;

/**
 * The blocks of a text: { type: "p" | "h", text }, { type: "list", ordered, start, items }, { type: "table", head,
 * rows, figures }. `isWriting`: the end may be half a link or half a table, left out until the rest arrives.
 */
export function blocksOf(source, isWriting = false) {
  let text = String(source ?? "").replace(/\r/g, "");
  if (isWriting) text = text.replace(/!?\[[^\]\n]*(?:\]\([^)\n]*)?$/, "");
  const lines = text.split("\n");
  const out = [];
  let open = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*(?:-{3,}|\*{3,})\s*$/.test(line)) {
      // A blank line between two items does not end their list.
      if (open?.type !== "list") open = null;
      continue;
    }
    if (line.trim().startsWith("|") || RULE.test(lines[i + 1] ?? "")) {
      if (RULE.test(lines[i + 1] ?? "") && lines[i + 1].includes("-")) {
        const head = cells(line);
        const rows = [];
        for (i += 2; i < lines.length && lines[i].includes("|"); i++)
          rows.push(head.map((_, n) => cells(lines[i])[n] ?? ""));
        i--;
        out.push({
          type: "table",
          head,
          rows,
          figures: head.map(
            (_, n) =>
              rows.length > 0 &&
              rows.every((row) =>
                FIGURE.test(row[n].replaceAll("**", "") || "0"),
              ),
          ),
        });
        open = null;
        continue;
      }
      if (isWriting && line.trim().startsWith("|")) continue;
    }
    const title = /^#{1,6}\s+(.*)$/.exec(line);
    if (title) {
      out.push({ type: "h", text: title[1].replaceAll("**", "") });
      open = null;
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const ordered = item[1] !== undefined;
      if (open?.type !== "list" || open.ordered !== ordered)
        out.push(
          (open = {
            type: "list",
            ordered,
            start: Number(item[1] ?? 1),
            items: [],
          }),
        );
      open.items.push(item[2]);
    } else if (open?.type === "list" && /^\s/.test(line))
      open.items[open.items.length - 1] += ` ${line.trim()}`;
    else if (open?.type === "p") open.text += `\n${line.trim()}`;
    else out.push((open = { type: "p", text: line.trim() }));
  }
  return out;
}
