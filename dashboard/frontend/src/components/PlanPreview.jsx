"use client";
// Preview builds only (services/plan-access.js): plays each plan on the real pages. It shows once ?plan= was used in
// this tab, and leaves with its cross. Never in production, so its few words are not in the language packs.
import { usePlayedPlan } from "../hooks/useAccess.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { playPlan } from "../services/plan-access.js";
import s from "./PlanPreview.module.css";

export default function PlanPreview() {
  const { t, lang } = useI18n();
  const played = usePlayedPlan();
  if (!played) return null;
  return (
    <div className={s.dock} role="group" aria-label="Plan preview">
      {["visitor", "free", "plus", "pro", "founder"].map((plan) => (
        <button
          key={plan}
          type="button"
          data-play={plan}
          aria-pressed={plan === played}
          onClick={() => playPlan(plan)}
        >
          {plan === "visitor"
            ? lang === "fr"
              ? "Visiteur"
              : "Visitor"
            : t(`account.plan.${plan}`)}
        </button>
      ))}
      <button
        type="button"
        aria-label={t("ui.close")}
        onClick={() => playPlan(null)}
      >
        ×
      </button>
    </div>
  );
}
