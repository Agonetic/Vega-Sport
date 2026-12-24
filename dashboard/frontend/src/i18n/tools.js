"use client";
// The analysis tools' own texts, one file per language, read when a tool opens: they weigh nothing on the other
// pages nor in the JavaScript, French included.
import { useCallback, useEffect, useState } from "react";
import { translate } from "./engine.js";
import { useI18n } from "./I18nProvider.jsx";

const packs = new Map();
const load = (lang) => {
  if (!packs.has(lang))
    packs.set(
      lang,
      fetch(`/i18n/tools/${lang}.json`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
        .catch((error) => {
          packs.delete(lang);
          throw error;
        })
        .then((pack) => {
          packs.set(lang, pack);
          return pack;
        }),
    );
  return packs.get(lang);
};

/** { tl(key, vars), ready }: the text of `key`, once the language's file is there. */
export function useTools() {
  const { lang } = useI18n();
  const held = packs.get(lang);
  const [pack, setPack] = useState(held && !held.then ? held : null);
  useEffect(() => {
    let live = true;
    Promise.resolve(load(lang))
      .catch(() => load("en"))
      .then(
        (next) => live && setPack(next),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [lang]);
  const tl = useCallback(
    (key, vars) => (pack ? translate(pack, key, vars, lang) : ""),
    [pack, lang],
  );
  return { tl, ready: Boolean(pack) };
}
