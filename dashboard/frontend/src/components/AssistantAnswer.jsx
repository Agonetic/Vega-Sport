"use client";
// An answer of the assistant, drawn from its blocks (services/assistant-text.js): never HTML of the model's.
import { memo } from "react";
import Link from "next/link";
import { blocksOf, inline } from "../services/assistant-text.js";

function Pieces({ text }) {
  const draw = (piece, index) =>
    typeof piece === "string" ? (
      piece
    ) : piece.strong ? (
      <strong key={index}>{piece.strong.map(draw)}</strong>
    ) : (
      <Link key={index} prefetch={false} href={piece.href}>
        {piece.text}
      </Link>
    );
  return inline(text).map(draw);
}

function Block({ block }) {
  if (block.type === "h")
    return (
      <h3>
        <Pieces text={block.text} />
      </h3>
    );
  if (block.type === "list") {
    const List = block.ordered ? "ol" : "ul";
    return (
      <List start={block.ordered ? block.start : undefined}>
        {block.items.map((item, index) => (
          <li key={index}>
            <Pieces text={item} />
          </li>
        ))}
      </List>
    );
  }
  if (block.type === "table") {
    const cell = (Cell, text, index, scope) => (
      <Cell
        key={index}
        scope={scope}
        data-figure={block.figures[index] || undefined}
      >
        <Pieces text={text} />
      </Cell>
    );
    return (
      <div tabIndex={0} role="group" aria-label={block.head.join(", ")}>
        <table>
          <thead>
            <tr>{block.head.map((text, n) => cell("th", text, n, "col"))}</tr>
          </thead>
          <tbody>
            {block.rows.map((row, index) => (
              <tr key={index}>{row.map((text, n) => cell("td", text, n))}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <p>
      <Pieces text={block.text} />
    </p>
  );
}

export default memo(function AssistantAnswer({ text, isWriting }) {
  return blocksOf(text, isWriting).map((block, index) => (
    <Block key={index} block={block} />
  ));
});
