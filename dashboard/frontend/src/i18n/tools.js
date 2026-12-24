"use client";
// The analysis tools' own texts, one file per language, read when a tool opens: they weigh nothing on the other
// pages nor in the JavaScript, French included.
import { useCallback } from "react";
import { toolTexts } from "../services/again.js";
import { useResource } from "../services/resources.js";
import { translate } from "./engine.js";
import { useI18n } from "./I18nProvider.jsx";

/** { tl(key, vars), ready, failed, retry }: the text of `key`, once the language's file is there. */
export function useTools() {
  const { lang } = useI18n();
  const {
    value: pack,
    error,
    retry,
  } = useResource(`tool-texts:${lang}`, () => toolTexts(lang));
  const tl = useCallback(
    (key, vars) => (pack ? translate(pack, key, vars, lang) : ""),
    [pack, lang],
  );
  return { tl, ready: Boolean(pack), failed: !pack && Boolean(error), retry };
}
