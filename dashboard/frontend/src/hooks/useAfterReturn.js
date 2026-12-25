"use client";
// The browser's back button brings a page back as it was left, buttons still busy: `reset` runs then.
import { useEffect, useRef } from "react";

export function useAfterReturn(reset) {
  const held = useRef(reset);
  held.current = reset;
  useEffect(() => {
    const back = (event) => event.persisted && held.current();
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
}
