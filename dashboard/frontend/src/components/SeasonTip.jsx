"use client";
import React, { useEffect, useRef } from "react";

/**
 * Shows the `data-tip` of whatever is under the pointer or keyboard focus. Its
 * lines are plain text. One bubble serves hundreds of small marks, and a modal
 * panel has its own because the page's bubble would sit behind it.
 */
export default function TipArea({ children, ...props }) {
  const bubble = useRef(null);
  const hide = () => {
    if (bubble.current) bubble.current.hidden = true;
  };
  const show = (text, x, y) => {
    const node = bubble.current;
    if (!node) return;
    node.replaceChildren(
      ...text.split("\n").map((line) => {
        const row = document.createElement("div");
        row.textContent = line;
        return row;
      }),
    );
    node.hidden = false;
    const { width, height } = node.getBoundingClientRect();
    const left = Math.max(
      6,
      Math.min(window.innerWidth - width - 6, x - width / 2),
    );
    const top = y - height - 14 < 4 ? y + 18 : y - height - 14;
    node.style.transform = `translate(${left}px,${top}px)`;
  };
  const point = (e) => {
    const target = e.target.closest?.("[data-tip]");
    if (target?.dataset.tip) show(target.dataset.tip, e.clientX, e.clientY);
    else hide();
  };
  useEffect(() => {
    window.addEventListener("scroll", hide, { passive: true, capture: true });
    return () => window.removeEventListener("scroll", hide, { capture: true });
  }, []);
  return (
    <div
      {...props}
      onPointerMove={point}
      onPointerDown={point}
      onPointerLeave={hide}
      onClick={(e) => {
        if (e.target.closest("a, button, tr")) hide();
      }}
      onFocus={(e) => {
        const target = e.target.closest("[data-tip]");
        if (!target?.dataset.tip || !target.matches(":focus-visible")) return;
        const box = target.getBoundingClientRect();
        show(target.dataset.tip, box.left + box.width / 2, box.top);
      }}
      onBlur={hide}
    >
      {children}
      <div className="sb-tip" role="tooltip" ref={bubble} hidden />
    </div>
  );
}
