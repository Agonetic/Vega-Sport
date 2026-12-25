// The plans' page (/offres), served only when the paywall is on (services/plan-access.js): the three
// plans, then a table of what each one opens. Server component; only the plans know the visitor (PlanChoice.jsx).
import LegalShell from "../components/LegalShell.jsx";
import PlanChoice from "../components/PlanChoice.jsx";
import PlanDrawing from "../components/PlanDrawing.jsx";
import { ASSISTANT_PLANS, MCP_PLANS } from "../../../shared/assistant-plans.js";
import { FEATURES, LEVELS } from "../../../shared/plan-access.js";
import { BRAND_NAME, BRAND_SHARE_IMAGE, SITE_URL } from "../brand-config.js";
import { DEFAULT_LANGUAGE, LANGUAGE_META } from "../i18n/config.js";
import { assistantPlansCopy } from "../i18n/assistant-server.js";
import { translate } from "../i18n/engine.js";
import { PLAN_TABLE, plansCopy } from "../i18n/plans-server.js";
import { orderCopy } from "../i18n/subscription-server.js";
import { loadServerCoreMessages } from "../i18n/server-messages.js";
import { assistantOn, mcpOn } from "../services/account-switch.js";
import { PLANS_PATH } from "../services/plan-access.js";
import "../legal.css";
import s from "./PlansPage.module.css";

const PLANS = Object.keys(LEVELS);
/** Whether a plan opens a row: the grid decides, so the table cannot promise anything else. */
export const opens = (plan, feature) =>
  LEVELS[plan] >= (feature ? FEATURES[feature].level : LEVELS.free);

export function plansMetadata(lang = DEFAULT_LANGUAGE) {
  const { title, metaDescription } = plansCopy(lang);
  return {
    title,
    description: metaDescription,
    alternates: { canonical: PLANS_PATH },
    openGraph: {
      type: "website",
      locale: LANGUAGE_META[lang]?.ogLocale || "fr_FR",
      siteName: BRAND_NAME,
      title: `${title} · ${BRAND_NAME}`,
      description: metaDescription,
      url: `${SITE_URL}${PLANS_PATH}`,
      images: [{ url: BRAND_SHARE_IMAGE, width: 1200, height: 630 }],
    },
  };
}

/** The assistant and the MCP server, each once it is on: how much of it a plan has, from the numbers the servers count with. */
function AssistantRows({ lang, no }) {
  const copy = assistantPlansCopy(lang);
  const rows = [
    assistantOn() && ["assistant", ASSISTANT_PLANS],
    mcpOn() && ["mcp", MCP_PLANS],
  ].filter(Boolean);
  if (!rows.length) return null;
  const count = (value) =>
    new Intl.NumberFormat(LANGUAGE_META[lang]?.locale || lang).format(value);
  const amount = (plan) =>
    plan.trial
      ? translate(copy, "trial", { count: count(plan.trial) }, lang)
      : translate(copy, "month", { count: count(plan.month) }, lang);
  return (
    <tbody>
      <tr>
        <th scope="rowgroup" colSpan={PLANS.length + 1}>
          {copy.group}
        </th>
      </tr>
      {rows.map(([id, plans], row) => (
        <tr key={id} data-feature={id}>
          <th scope="row">
            {copy[id][0]}
            <span>{copy[id][1]}</span>
          </th>
          {PLANS.map((plan) => {
            const own = plans[LEVELS[plan]];
            const last = !rows[row + 1]?.[1][LEVELS[plan]];
            return (
              <td key={plan} data-open={own ? (last ? "last" : "") : undefined}>
                {own ? (
                  <b>{amount(own)}</b>
                ) : (
                  <svg viewBox="0 0 16 16" role="img" aria-label={no}>
                    <path d="M5.5 8h5" />
                  </svg>
                )}
              </td>
            );
          })}
        </tr>
      ))}
    </tbody>
  );
}

function PlanTable({ copy, names, lang }) {
  return (
    <table className={s.table} aria-label={copy.table}>
      <thead>
        <tr>
          <th scope="col">{copy.table}</th>
          {PLANS.map((plan) => (
            <th key={plan} scope="col">
              {names[plan]}
            </th>
          ))}
        </tr>
      </thead>
      {Object.entries(PLAN_TABLE).map(([group, rows]) => (
        <tbody key={group}>
          <tr>
            <th scope="rowgroup" colSpan={PLANS.length + 1}>
              {copy.groups[group]}
            </th>
          </tr>
          {Object.entries(rows).map(([id, feature], row, all) => (
            <tr key={id} data-feature={feature || "free"}>
              <th scope="row">
                {copy.rows[id][0]}
                <span>{copy.rows[id][1]}</span>
              </th>
              {PLANS.map((plan) => {
                const open = opens(plan, feature);
                // In a group the rows go from Free to Pro: a plan's open rows are one band, from the first to « last ».
                const last = !all[row + 1] || !opens(plan, all[row + 1][1]);
                return (
                  <td
                    key={plan}
                    data-open={open ? (last ? "last" : "") : undefined}
                  >
                    <svg
                      viewBox="0 0 16 16"
                      role="img"
                      aria-label={open ? copy.yes : copy.no}
                    >
                      <path d={open ? "m3 8.6 3.2 3.2L13 4.8" : "M5.5 8h5"} />
                    </svg>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      ))}
      <AssistantRows lang={lang} no={copy.no} />
    </table>
  );
}

export default async function PlansPage({ lang = DEFAULT_LANGUAGE }) {
  const copy = plansCopy(lang);
  const {
    rows: _,
    groups: __,
    metaDescription: ___,
    note: ____,
    back: _____,
    ...labels
  } = copy;
  const messages = await loadServerCoreMessages(lang);
  const each = (value) =>
    Object.fromEntries(PLANS.map((plan) => [plan, value(plan)]));
  return (
    <LegalShell path={PLANS_PATH} lang={lang}>
      <article className={s.page}>
        <PlanChoice
          copy={{ ...labels, order: orderCopy(lang) }}
          title={<h1>{copy.title}</h1>}
          drawings={each((plan) => (
            <PlanDrawing plan={plan} />
          ))}
        />
        <PlanTable
          copy={copy}
          lang={lang}
          names={each((plan) => messages[`account.plan.${plan}`])}
        />
        <p className={s.terms}>
          {copy.note} <a href="#main">{copy.back}</a>
        </p>
      </article>
    </LegalShell>
  );
}
