// The plans' page (/offres), served only when the paywall is on (services/plan-access.js): the three
// plans, then a table of what each one opens. Server component; only the plans know the visitor (PlanChoice.jsx).
import LegalShell from "../components/LegalShell.jsx";
import PlanChoice from "../components/PlanChoice.jsx";
import PlanDrawing from "../components/PlanDrawing.jsx";
import { FEATURES, LEVELS, freeUntil } from "../../../shared/plan-access.js";
import { BRAND_NAME, BRAND_SHARE_IMAGE, SITE_URL } from "../brand-config.js";
import { DEFAULT_LANGUAGE, LANGUAGE_META } from "../i18n/config.js";
import { translate } from "../i18n/engine.js";
import { loadServerDetails, readTextsJson } from "../i18n/details-server.js";
import { PLAN_PLACES, PLAN_TABLE, plansCopy } from "../i18n/plans-server.js";
import { orderCopy } from "../i18n/subscription-server.js";
import { loadServerCoreMessages } from "../i18n/server-messages.js";
import { PLANS_PATH } from "../services/plan-access.js";
import { lastDay } from "../services/transfer.js";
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

function PlanTable({ copy, names, place, everyone }) {
  return (
    <table id="plan-table" className={s.table} aria-label={copy.table}>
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
            <th scope="rowgroup">{copy.groups[group]}</th>
            {PLANS.map((plan) => (
              <td key={plan} data-count="">
                {Object.values(rows).filter((f) => opens(plan, f)).length}
              </td>
            ))}
          </tr>
          {Object.entries(rows).map(([id, feature], row, all) => (
            <tr key={id} data-feature={feature || "free"}>
              <th scope="row">
                {copy.rows[id][0]}
                <span>{copy.rows[id][1]}</span>
                {feature && <small>{place(id)}</small>}
                {feature && freeUntil(FEATURES[feature]) > 0 && (
                  <small>{everyone(freeUntil(FEATURES[feature]))}</small>
                )}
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
    </table>
  );
}

/** `country`: one with an offer of its own (services/visitor-offer.js), or nothing. */
export default async function PlansPage({ lang = DEFAULT_LANGUAGE, country }) {
  const copy = plansCopy(lang);
  const {
    rows: _,
    groups: __,
    metaDescription: ___,
    note: ____,
    back: _____,
    ...labels
  } = copy;
  const [messages, details, tools] = await Promise.all([
    loadServerCoreMessages(lang),
    loadServerDetails(lang),
    readTextsJson("tools", lang),
  ]);
  const each = (value) =>
    Object.fromEntries(PLANS.map((plan) => [plan, value(plan)]));
  return (
    <LegalShell path={PLANS_PATH} lang={lang}>
      <article className={s.page}>
        <PlanChoice
          copy={{ ...labels, order: orderCopy(lang) }}
          country={country}
          title={<h1>{copy.title}</h1>}
          drawings={each((plan) => (
            <PlanDrawing plan={plan} />
          ))}
        />
        <PlanTable
          copy={copy}
          names={each((plan) => messages[`account.plan.${plan}`])}
          place={(id) =>
            PLAN_PLACES[id]
              .map((key) => details[key] || messages[key])
              .join(" › ")
          }
          everyone={(until) =>
            tools &&
            translate(
              tools,
              "transfer.everyone",
              { date: lastDay(until, lang) },
              lang,
            )
          }
        />
        <p className={s.terms}>
          {copy.note} <a href="#main">{copy.back}</a>
        </p>
      </article>
    </LegalShell>
  );
}
