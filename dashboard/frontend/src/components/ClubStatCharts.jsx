"use client";
/* Club profile, « Statistiques »: the charts that place the club among those it is compared to, above the
 * figures of their family. */
import React from "react";
import {
  Card,
  ExpectedGapTable,
  LeaguePlot,
  MirrorBars,
  clubStyles as c,
} from "./ClubScoutUI.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";

/** « Attaque »: what the club creates against what it allows, then line by line. */
function Chances({ dossier }) {
  const { td } = useI18n();
  return (
    <div className={c.grid2}>
      <Card
        className={c.grow}
        title={td("club.adv.mapTitle")}
        term="Carte du référentiel"
        text={td("club.adv.mapText")}
      >
        <LeaguePlot
          dossier={dossier}
          fill
          x="xg"
          y="xga"
          invertY
          xLabel={td("club.adv.xgForAxis")}
          yLabel={td("club.adv.xgAgainstAxis")}
          quadrants={[
            [td("club.adv.qSolidSterile"), "top-left"],
            [td("club.adv.qDominates"), "top-right"],
            [td("club.adv.qUnderPressure"), "bottom-left"],
            [td("club.adv.qSpectacular"), "bottom-right"],
          ]}
        />
      </Card>
      <Card
        className={c.grow}
        title={td("club.adv.offProdTitle")}
        term="Production offensive, pour et contre"
      >
        <MirrorBars
          dossier={dossier}
          rows={[
            {
              label: td("club.shots.fig.goals"),
              own: "goalsFor",
              opp: "goalsAgainst",
              digits: 2,
            },
            { label: "xG", own: "xg", opp: "xga", digits: 2 },
            {
              label: td("club.adv.mirror.xgOpen"),
              own: "xgOpen",
              opp: "xgOpenAgainst",
              digits: 2,
            },
            {
              label: td("club.adv.mirror.bigChances"),
              own: "bigChances",
              opp: "bigChancesAgainst",
            },
            {
              label: td("club.shots.fig.shots"),
              own: "shots",
              opp: "shotsAgainst",
            },
            {
              label: td("club.adv.mirror.sot"),
              own: "shotsOnTarget",
              opp: "shotsOnTargetAgainst",
            },
            {
              label: td("club.adv.mirror.touchesBox"),
              own: "touchesBox",
              opp: "touchesBoxAgainst",
            },
            {
              label: td("match.passes"),
              own: "passes",
              opp: "passesAgainst",
              digits: 0,
            },
          ]}
        />
      </Card>
    </div>
  );
}

/** « Finition et gardien »: whether its attack or its goalkeeper makes the difference. */
function BothBoxes({ dossier }) {
  const { td } = useI18n();
  return (
    <Card
      title={td("club.adv.bothBoxesTitle")}
      term="Efficacité des deux surfaces"
      text={td("club.adv.bothBoxesText")}
    >
      <LeaguePlot
        dossier={dossier}
        x="finishing"
        y="keeper"
        xLabel={td("club.adv.goalsMinusXgAxis")}
        yLabel={td("club.adv.goalsPreventedAxis")}
        ratio="21 / 8"
        quadrants={[
          [td("club.adv.qDecisiveKeeper"), "top-left"],
          [td("club.adv.qEfficientEverywhere"), "top-right"],
          [td("club.adv.qUnderperforming"), "bottom-left"],
          [td("club.adv.qClinicalAttack"), "bottom-right"],
        ]}
      />
    </Card>
  );
}

/** « Résultats et attendus » across several leagues: no common table there, but each club's gap per match. */
export function GapCard({ dossier }) {
  const { td } = useI18n();
  if (dossier.clubs.length < 2) return null;
  return (
    <Card
      title={td("club.adv.gapTableTitle")}
      term="Écart aux points attendus, par match"
      text={td("club.adv.gapTableText")}
    >
      <ExpectedGapTable dossier={dossier} />
    </Card>
  );
}

/** The chart drawn above a family's figures, for the families that have one. */
export const FAMILY_CHARTS = { attack: Chances, finishing: BothBoxes };
