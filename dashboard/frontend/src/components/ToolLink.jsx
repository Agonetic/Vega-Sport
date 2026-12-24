"use client";
// The ways from a page to an analysis tool. Apart from the tools' frame: these weigh on every page.
import React from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useTools } from "../i18n/tools.js";

const LINK = {
  justifySelf: "start",
  width: "fit-content",
  padding: 0,
  border: 0,
  background: "none",
  color: "var(--accent)",
  fontSize: 13,
  textAlign: "left",
  cursor: "pointer",
};
/** The way to a tool inside the page itself. */
export const ToolButton = ({ children, ...props }) => (
  <button type="button" style={LINK} {...props}>
    {children} →
  </button>
);
/** From a page to the tool, or the view, that takes its question further. */
export function ToolLink({ to, text, vars, ...query }) {
  const f = useFootballData();
  const { tl, ready } = useTools();
  return ready ? (
    <Link style={LINK} prefetch={false} href={f.href(to, query)}>
      {tl(text, vars)} →
    </Link>
  ) : null;
}
