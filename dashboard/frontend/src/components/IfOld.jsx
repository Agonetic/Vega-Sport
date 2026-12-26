"use client";
import React from "react";
import { useHydrated } from "../hooks/useStaticRender.js";
import { useResourceBootstrap } from "../services/resource-bootstrap.js";

/** Runs in the page's HTML, before what follows it is drawn. */
export const ifOldScript = (until) =>
  `if(location.hash[1]||Date.now()>${until})document.head.insertAdjacentHTML("beforeend","<style>.if-old{display:block!important}.if-old~*{display:none!important}</style>")`;

/**
 * Before the page's code, `children` (its skeleton) in the place of what follows: when the HTML is too old to show it
 * (`resourceUntil`, server/shown-until.js), or when the address asks for another view of it (#scatter). Then the read's own state does (services/resources.js).
 */
export default function IfOld({ resource, children }) {
  const until = useResourceBootstrap()?.resourceUntil?.[resource];
  if (useHydrated() || !until) return null;
  return (
    <div className="if-old" style={{ display: "none" }}>
      {children}
      {/* In the server's HTML only: a script React renders itself never runs. */}
      <div
        hidden
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html:
            typeof window === "undefined"
              ? `<script>${ifOldScript(until)}</script>`
              : "",
        }}
      />
    </div>
  );
}
