import { useLayoutEffect, useState } from "react";

/** The width a chart is laid out at, measured: drawn at it, its text keeps its size. A callback
 * ref, since the box may appear after the first rendering (data still loading). Measured before the
 * browser paints: at the fallback's width, a phone's page widened for an instant (SP-12). */
export default function useBoxWidth(fallback) {
  const [node, setNode] = useState(null);
  const [width, setWidth] = useState(fallback);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!node) return undefined;
    const read = () => {
      if (!node.clientWidth) return;
      setWidth(Math.round(node.clientWidth));
      setHeight(Math.round(node.clientHeight));
    };
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width, height];
}
