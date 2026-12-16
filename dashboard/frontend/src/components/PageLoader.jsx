"use client";
import React, { useState } from "react";
import styles from "./PageLoader.module.css";
import { useI18n } from "../i18n/I18nProvider.jsx";

export default function PageLoader({ overlay = false }) {
  const { t } = useI18n();
  const [spark, setSpark] = useState(0);
  const follow = (event) => {
    if (event.pointerType !== "mouse") return;
    const node = event.currentTarget;
    const box = node.getBoundingClientRect();
    node.style.setProperty(
      "--logo-x",
      `${((event.clientX - box.left) / box.width - 0.5) * 10}px`,
    );
    node.style.setProperty(
      "--logo-y",
      `${((event.clientY - box.top) / box.height - 0.5) * 10}px`,
    );
  };
  const reset = (event) => {
    event.currentTarget.style.removeProperty("--logo-x");
    event.currentTarget.style.removeProperty("--logo-y");
  };
  return (
    <div
      className={`${styles.loader}${overlay ? ` ${styles.overlay}` : ""}`}
      data-page-loader=""
    >
      <div className={styles.content}>
        <button
          type="button"
          className={styles.control}
          aria-label={t("notFound.sparkLogoAria")}
          onPointerMove={follow}
          onPointerLeave={reset}
          onPointerCancel={reset}
          onClick={() => setSpark((value) => value + 1)}
        >
          <span className={styles.follow}>
            <span
              key={spark}
              className={spark ? styles.spark : undefined}
              aria-hidden="true"
            >
              <span className={styles.sign} />
            </span>
          </span>
        </button>
        <span role="status" className={styles.status}>
          {t("ui.loading")}
        </span>
      </div>
    </div>
  );
}
