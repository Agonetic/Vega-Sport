"use client";
import React, { useContext, useLayoutEffect } from "react";
import {
  notifyDetailsListeners,
  seedDetails,
  translateDetailFrom,
} from "../i18n/details-registry.js";
import { I18nContext } from "../i18n/I18nProvider.jsx";

const onServer = typeof window === "undefined";

/** Gives a page its language's longer texts, without bloating RootLayout HTML. The browser keeps them for the pages that
 *  follow. The server hands them to this page alone: its registry serves every page of the process, and one without a
 *  pack read what another had left there, where the browser, given none, first draws French (React #418). */
export default function DetailsSeed({ lang, details, children }) {
  const i18n = useContext(I18nContext);
  if (!onServer && lang && details)
    seedDetails(lang, details, { silent: true });
  useLayoutEffect(() => {
    if (lang && details) {
      seedDetails(lang, details, { silent: true });
      notifyDetailsListeners();
    }
  }, [lang, details]);
  const page =
    onServer && lang && details
      ? {
          ...i18n,
          td: (key, vars) => translateDetailFrom(details, key, vars),
        }
      : i18n;
  return <I18nContext.Provider value={page}>{children}</I18nContext.Provider>;
}
