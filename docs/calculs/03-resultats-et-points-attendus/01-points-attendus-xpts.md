# Points attendus (xPts) et victoires attendues

Les points attendus répondent à la question : **combien de points l'équipe aurait-elle pris en moyenne si ce match était rejoué beaucoup de fois avec les mêmes occasions ?**

Code : la loi est dans la base, `agg.match_xpts_v3` ([259](../../../backend/sql/259_halves_not_minutes.sql)). L'API de lecture envoie ses trois probabilités avec chaque match joué ([match-record.mjs](../../../backend/api/src/match-record.mjs), `outcomeColumn`) ; le site les lit par `matchChances` ([match-outcome.js](../../../dashboard/shared/match-outcome.js)) et les additionne par club dans `teamRows` ([club-scout.js](../../../dashboard/frontend/src/services/club-scout.js)).

## Le modèle : tir par tir

Chaque tir est un but avec une probabilité égale à son xG, indépendamment des autres. Le nombre de buts d'une équipe est donc la somme de ses occasions, chacune réussie ou non (loi de Poisson binomiale) :
- les tirs d'une même équipe **à la même minute de la même période** (un tir, puis le rebond) ne font qu'une occasion, de probabilité 1 − Π(1 − xG) ;
- les tirs au but et les buts contre son camp ne comptent pas ;
- une équipe sans tir et à 0 xG marque 0 but, à coup sûr.

Deux occasions à 0,5 et une occasion à 1,0 n'ont donc pas la même valeur : la seconde donne un but certain, les premières en donnent zéro une fois sur quatre.

**Quand les tirs manquent.** Une équipe qui a du xG mais aucun tir connu ne peut pas être comptée ainsi. Le match est alors compté sur les xG totaux des deux équipes : chacune marque un nombre de buts qui suit une **loi de Poisson** de moyenne son xG (`agg.xpts_v3`, et `outcomeChances` sur le site) :

$$
P(\text{l'équipe marque } k \text{ buts}) = e^{-\lambda}\,\frac{\lambda^k}{k!}, \qquad k = 0, 1, \dots, n, \quad n = \lceil \lambda + 12\sqrt{\lambda} + 12 \rceil
$$

Le support s'adapte au xG : la masse laissée au-delà de *n* buts est inférieure à 10⁻¹² (audit 10).

**Domaine.** Un xG négatif, `NaN` ou infini n'a pas de loi (`null`), ni un xG au-dessus de **100** pour l'un des deux camps : une garde technique, pas une limite sportive (aucun match n'en approche). Un grand xG n'est jamais ramené en silence à 100.

## Probabilités victoire / nul / défaite

$$
P(V) = \sum_{i > j} P_A(i)\,P_B(j) \qquad
P(N) = \sum_{i} P_A(i)\,P_B(i) \qquad
P(D) = \sum_{i < j} P_A(i)\,P_B(j)
$$

Les trois sont additionnées séparément, puis divisées par leur somme (qui vaut 1 à 10⁻¹² près) : la loi est symétrique, P(V) d'un camp est P(D) de l'autre. L'API n'envoie donc que celles de l'équipe à domicile, `outcome: [victoire, nul, défaite]`, arrondies à quatre décimales. Plus rien ne lit `agg.xpts_v1` ni `agg.xpts_v2`, les lois d'avant.

## Points attendus

$$
\text{xPts} = 3 \times P(V) + 1 \times P(N)
$$

Le calcul n'est fait que si **les deux xG d'équipe sont connus** et les statistiques du match fiables ; sinon `xpts = null` et le match est exclu de toutes les sommes d'attendus.

**Points réels et attendus sur les mêmes matchs.** `record.points` (tous les matchs) et `xptsTotal` (les matchs avec xPts) gardent leur sens ; leur écart ne se lit plus par soustraction. La cohorte d'un club porte `pairedMatches`, `pairedActualPoints`, `pairedExpectedPoints` et `pairedPointsDelta`, sur les seuls matchs dont les xPts sont connus, et de même `pairedXgMatches`, `pairedXgFor`, `pairedXgAgainst`, `pairedXgDelta`, `pairedXgDeltaPerMatch` pour la différence de xG (audit 9, N5). Le classement aux points attendus range sur les totaux seulement dans une cohorte d'un championnat où tous les clubs sont couverts, sinon par match couvert, les clubs sans xPts en dernier (N7). Les écrans du chantier des profils (VI-22) soustraient encore `record.points − xptsTotal` : ce branchement leur est transmis ([traçabilité](../09-audit-2026-11/TRACEABILITY.md)).

## Exemples (valeurs du code)

| Occasions de l'équipe | Occasions de l'adversaire | P(V) | P(N) | P(D) | xPts | Avec les seuls xG totaux |
| --- | --- | --- | --- | --- | --- | --- |
| une à 1,0 | aucune | 100 % | 0 % | 0 % | **3,00** | 2,26 |
| deux à 0,5 | aucune | 75,0 % | 25,0 % | 0 % | **2,50** | 2,26 |
| un penalty (0,76) | huit petites (0,76 en tout) | 34,2 % | 39,5 % | 26,3 % | **1,42** | 1,32 |
| cinq, dont un penalty (1,80 en tout) | neuf à 0,1 (0,90) | 63,5 % | 22,7 % | 13,7 % | **2,13** | 1,99 |
| douze à 0,15 (1,80) | neuf à 0,1 (0,90) | 59,8 % | 23,0 % | 17,2 % | **2,02** | 1,99 |
| aucune | aucune | 0 % | 100 % | 0 % | **1,00** | 1,00 |

À xG total égal, de grosses occasions valent plus de points attendus que beaucoup de petites : elles donnent plus sûrement un but ou deux.

## Victoires attendues

Chaque match porte P(V), P(N) et P(D). Les **victoires attendues** d'une saison s'obtiennent en les additionnant :

$$
\text{Victoires attendues} = \sum_m P_m(V), \quad
\text{Nuls attendus} = \sum_m P_m(N), \quad
\text{Défaites attendues} = \sum_m P_m(D)
$$

Aujourd'hui **aucune page n'affiche ces trois sommes**. `teamRows` garde les probabilités du match (`chances`) : la liste des matchs qui auraient mérité un autre résultat les lit, dans l'analyse d'un club.

## Utilisations sur le site

| Où | Calcul |
| --- | --- |
| Indicateur « xPts / match » | moyenne des xPts des matchs où ils existent |
| Total xPts d'un club (`xptsTotal`) | somme des xPts des matchs de la compétition |
| Rang aux points attendus (`xptsPosition`) | sur les totaux (`pairedExpectedPoints`) seulement dans une cohorte d'un championnat dont chaque club est couvert sur tous ses matchs ; sinon, et dans un référentiel mixte, par match couvert (`pairedExpectedPoints / pairedMatches`) ; les clubs sans xPts en dernier (N7) |
| Courbe « Points et points attendus » | cumul des points et cumul des xPts, **sur les seuls matchs avec xPts** ; info-bulle : points pris, xPts du match, écart ([ClubScoutUI.jsx](../../../dashboard/frontend/src/components/ClubScoutUI.jsx#L881)) |
| Écart réel − attendu | points et xPts **des mêmes matchs**, ceux dont les xPts sont connus (`pairedPoints`, [club-supported.js](../../../dashboard/frontend/src/services/club-supported.js), qui lit `pairedPointsDelta` et `pairedMatches` de la cohorte) : « +3,2 pts vs attendu », suivi de « sur 9 matchs » quand ils sont moins nombreux que le bilan ; par match dans le tableau européen (`ExpectedGapTable`) ; « — » sans aucun match avec xPts |
| Classement aux points attendus | même tableau que le championnat, trié par `xptsPosition`, avec flèches ▲ / ▼ quand le rang réel est meilleur / moins bon |

Lecture proposée par le site : un écart positif durable signale une finition ou un gardien au-dessus de la moyenne, ou de la réussite ; ces écarts tendent à se résorber.

## Un seul calcul

Les pages club, championnat, comparaison, journée et Europe, le total de la saison en base (`agg.team_season_stats.xpts`, [calculator.py](../../../backend/vega/calculator.py)), `api.match_xpts` et le classement « aux xPts » de l'avant-match comptent de la même façon. Un club a donc un seul total et un seul rang.

Une exception d'écriture : le résumé Europe lit toute une saison d'un coup. L'API y refait la même loi à partir des tirs qu'elle lit déjà ([europe.mjs](../../../backend/api/src/routes/europe.mjs), `outcomeOf`) au lieu d'appeler la fonction une fois par match ; `read-10x.test.mjs` (F5) compare les deux.

Jusqu'au 25 décembre 2026, ces pages appliquaient une loi de Poisson au xG total de chaque équipe, avec un plancher de 0,01. Mesuré ce jour-là sur la saison 2026/2027 (Premier League, Ligue 1, LaLiga, Serie A, Bundesliga) : 0,8 point d'écart moyen avec la base sur les 56 clubs dont les deux totaux étaient connus, 2,1 au plus ; 38 clubs sur 96 n'avaient pas le même rang, de 4 places au plus. Manchester United : 21,6 xPts et 10ᵉ sur sa fiche, 19,9 et 13ᵉ avant un match.

## Hypothèses du modèle

- Les tirs sont **indépendants** les uns des autres, sauf ceux d'une même minute : pas d'effet du score sur le jeu.
- L'avantage du terrain n'est pas ajouté (il est déjà dans les xG observés).
- La minute sert à reconnaître un rebond : deux occasions sans rapport dans la même minute n'en font qu'une.

## Point d'attention

Depuis le 17 novembre 2026 (VI-22), les écarts « points − xPts » de la carte d'identité, de la carte « Résultats et attendus », du classement aux points attendus et du tableau européen comparent les points et les xPts des mêmes matchs. Avant, ils soustrayaient `xptsTotal` (matchs avec xG) aux points de **tous** les matchs. Le classement garde les points de tous les matchs ; la cellule xPts et l'écart disent, en info-bulle, sur combien de matchs ils reposent.

Côté base, l'index des clubs (`models._team_index`, colonne `agg.team_index.xpts_position`) range encore les xPts sur les totaux même quand la couverture est inégale. Aucune route ne lit cette position stockée : N7 n'est corrigé que sur le site. C'est une limite du producteur, consignée ici, pas une correction du serveur. `api.match_xpts` appelle la loi une fois par ligne (une seule fonction lue dans le plan ; étape 5, sans changement des valeurs, ni gain de vitesse revendiqué).

Depuis le 25 décembre 2026, le worker ne calcule plus cet index, que rien ne lisait : `agg.team_index` garde ses dernières lignes.
