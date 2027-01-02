# Calculs d'Agonetic — comment chaque chiffre est obtenu

Ce dossier explique, formule par formule, comment le site calcule ce qu'il affiche : xG, xA, xGOT, points attendus (xPts), probabilités de victoire, centiles, indices Agonetic, similarités, classements, sélections éditoriales de l'accueil.

Il décrit le code tel qu'il est mis à jour après l'audit complet des calculs de décembre 2026 (Score Agonetic v11.1, Ballon d'Or v3, modèles Phase 2 RDS : xG calibré, xPts tir par tir avec repli rebonds, attaque/défense bivariée, CTMC temps réel, embeddings par sous-espace gardien/champ, PPDA zonal et repli Opta `core.match_actions` pour zones/passes/mi-temps). Chaque page renvoie aux fichiers et aux fonctions concernés ; si le code change, le code fait foi.

## Ce qu'Agonetic calcule, et ce qu'il ne calcule pas

| Valeur | Origine |
| --- | --- |
| xG, xG hors penalty, xG en jeu / sur CPA, xGOT, xA, buts évités | **Fournies par la source** (PitchAPI, ou Opta par PannaData). Agonetic lit, additionne et compare ces valeurs ; son propre xG ([Le xG d'Agonetic](02-metriques-attendues/05-xg-agonetic.md)) les double et ne s'affiche que sur la fiche d'un match dont la source n'a pas chiffré tous les tirs. |
| Points attendus (xPts), probabilités victoire / nul / défaite | **Calculés par Agonetic**, [tir par tir](03-resultats-et-points-attendus/01-points-attendus-xpts.md), et à partir des xG d'équipe (loi de Poisson) quand les tirs manquent. |
| Écarts « réel − attendu » (finition, gardien, qualité de frappe, points) | **Calculés par Agonetic**. |
| Totaux, moyennes par match, valeurs par 90 minutes, taux | **Calculés par Agonetic** à partir des observations par match. |
| Centiles, rangs, indice Agonetic club et joueur, similarités, tags de style | **Calculés par Agonetic**, toujours relativement à un groupe de comparaison. |
| Classements dérivés des résultats, zones européennes | **Calculés par Agonetic** quand aucun classement officiel n'est utilisé. |
| Classements FIFA, coefficients UEFA | **Collectés** par le worker (`backend/vega/sources/fifa.py`, `uefa.py`), jamais recalculés. |
| Score Agonetic, Ballon d'Or, Joueur de la saison, Note du match, Elo clubs/sélections et Elo championnats | **Calculés par Agonetic** (`backend/vega/level.py`, `award.py`, `rounds.py`, `power.py`, `arrival_grades.py`). Un seul document de référence par modèle dans **[Modèles Agonetic & Elo](08-modeles-agonetic/01-score-agonetic.md)**. |

## Sections

### 1. Sources et conventions
- [Provenance des données](01-sources-et-conventions/01-provenance-des-donnees.md) — champs PitchAPI lus, correspondance des noms, Transfermarkt, ancienne voie Pro.
- [Valeurs absentes et fiabilité](01-sources-et-conventions/02-valeurs-absentes-et-fiabilite.md) — absent ≠ zéro, zéros suspects, couverture.
- [Postes et groupes de comparaison](01-sources-et-conventions/03-postes-et-groupes.md) — du `positionId` au groupe G / D / M / O / F.
- [PannaData et modèles recalculables](01-sources-et-conventions/04-pannadata-et-modeles-recalculables.md) — données Opta/FBref/Understat ingérées (blocs A–D) et inventaire complet des modèles dérivés Panna (bloc E) pour les recalculer ultérieurement depuis `core.*`.
- [PitchAPI : couverture complète, physique et écarts](01-sources-et-conventions/05-pitchapi-couverture-et-ecarts.md) — audit des 45 opérations, 88 métriques, 22 champs de tir, métriques physiques (vitesse/distance) et données Live / Exports non encore exploitées.

### 2. Métriques « attendues »
- [xG, xG hors penalty, xGOT](02-metriques-attendues/01-xg-npxg-xgot.md)
- [xA — passes décisives attendues](02-metriques-attendues/02-xa.md)
- [Buts évités (gardien)](02-metriques-attendues/03-buts-evites.md)
- [Le xG d'Agonetic](02-metriques-attendues/05-xg-agonetic.md)

### 3. Résultats et points attendus
- [Points attendus (xPts) et victoires attendues](03-resultats-et-points-attendus/01-points-attendus-xpts.md)
- [Classements calculés](03-resultats-et-points-attendus/02-classements.md)
- [Zones européennes, montée et relégation](03-resultats-et-points-attendus/03-zones-europeennes-et-relegation.md)

### 4. Clubs
- [Indicateurs d'équipe](04-clubs/01-indicateurs-club.md) — les 51 indicateurs du profil club et leur formule.
- [Centiles, rangs et indice Agonetic club](04-clubs/02-centiles-rangs-et-indice-agonetic.md)
- [Référentiels et niveau européen](04-clubs/03-referentiels-et-niveau-europeen.md)
- [Style, tags et clubs similaires](04-clubs/04-style-et-similarite.md)
- [États de match, tirs et effectif](04-clubs/05-etats-de-match-tirs-et-effectif.md)

### 5. Joueurs
- [Agrégation d'une saison](05-joueurs/01-agregation-saison.md) — totaux, par match, par 90, taux.
- [Centiles et cohortes](05-joueurs/02-centiles-et-cohortes.md) — par match et par saison.
- [Indices Agonetic et profils de rôle](05-joueurs/03-indices-agonetic-et-roles.md)
- [Similarité, radar, pizza et traits](05-joueurs/04-similarite-radar-et-traits.md)
- [Classements joueurs](05-joueurs/05-classements-joueurs.md) — Score Agonetic, buteurs, passeurs, efficaces, maladroits.
- [Carte « Lecture du scout »](05-joueurs/07-lecture-du-scout.md) — les quatre phrases de synthèse de la vue d'ensemble et d'où vient chaque chiffre.
- [Retour d'absence et forme](05-joueurs/09-retour-d-absence.md)
- [Révélations](05-joueurs/10-revelations.md) — les joueurs sous le seuil de minutes du classement qui jouent déjà comme ses titulaires, et ce qu'ils deviennent un an après.
- [Valeur des actions](05-joueurs/11-valeur-des-actions.md) — les VAEP, PV et xT du fournisseur, lues par 90 minutes du championnat du joueur et situées parmi son poste ; pourquoi le classement ne s'appuie pas dessus.
- [Et si un joueur en remplaçait un autre ?](05-joueurs/12-et-si-un-joueur-en-remplacait-un-autre.md) — ce que les compositions de départ changent aux résultats au-delà de l'Elo, et l'estimation en points d'un remplacement.
- [Remplaçant : compatibilité avec l'équipe](05-joueurs/13-remplacant-compatibilite-equipe.md) — quels joueurs conviennent pour en remplacer un dans son équipe : profil, rôle, style du club, travail défensif, effort, discipline.
- [Blocs du profil lus dans la base](05-joueurs/14-blocs-du-profil.md) — effectif et âge pondéré, physique, profil de jeu (zones, pied, surface), contexte d'équipe et comparaison saison précédente.
- [S'il signe là](05-joueurs/15-s-il-signe-la.md) — la chance d'être titulaire dans un autre club des cinq grands selon le prix, ce qu'il y ferait, et la vérification sur les transferts passés.
- [Scouting d'un joueur et tableau d'un match](05-joueurs/16-scouting-et-tableau-du-match.md) — finition face à un finisseur moyen, passes progressives, horloge du tableau et trajet du ballon.

### 6. Accueil et fiches de match
- [Accueil](06-accueil-et-matchs/01-accueil.md) — semaine affichée, match de la semaine, joueur de la semaine, séries.
- [Fiche de match](06-accueil-et-matchs/02-fiche-match.md) — courbe des xG, carte des tirs, contexte avant match, discipline.
- [Pronostics et projections](06-accueil-et-matchs/03-pronostics-et-projections.md) — probabilités d’un match à venir, championnat, coupe européenne ou nationale et Ligue des nations rejoués jusqu’à leur terme, vérifications ; clubs sans Elo.
- [Recommandation de l'accueil](06-accueil-et-matchs/04-recommandation-accueil.md) — proposition, rien n'est construit : la rangée « Pour vous », quatre ordres choisis par un bandit, la loi Bêta et le nombre de visites qu'il faut pour trancher.
- [Journées, équipe de la journée et joueur de la saison](06-accueil-et-matchs/05-journees.md) — quand une journée se ferme (reports compris), ce qui l'attend, l'équipe type choisie par affectation exacte, la course au joueur de la saison.

### 7. Limites
- [Non calculé ou fictif](07-limites/01-non-calcule-fictif-demo.md)
- [Points d'attention relevés dans le code](07-limites/02-points-d-attention.md)

### 8. Modèles Agonetic & Elo (un seul document de référence par modèle)
- [Score Agonetic](08-modeles-agonetic/01-score-agonetic.md) — note globale de niveau par 90 minutes (en service, `v11.1` : matchs de club de la saison et, à moitié, de la précédente, 9 postes, a priori club léger `PSI = 5,0` ; cible : clubs + sélections, fenêtre glissante continue 24 mois $H = 240$ j, moteur hybride, enjeux doux, filtre garbage time).
- [Ballon d'Or](08-modeles-agonetic/02-ballon-dor.md) — course rétrospective de la saison (`v3`, Article 4 `60 / 30 / 10`, volume cumulé sur les 9 postes, enjeux du match, `env_bonus = 0`, parité P95 et trophées acquis uniquement ; le registre d'actions et le momentum sont une cible, pas en service).
- [Joueur de la saison d'une compétition](08-modeles-agonetic/03-joueur-de-la-saison.md) — moteur Score Agonetic restreint aux seuls matchs d'une compétition-saison donnée (zéro autre compétition, zéro saison $N-1$, zéro a priori club, priors $c_E$ unifiés et padding KO).
- [Note du match](08-modeles-agonetic/04-note-du-match.md) — note individuelle sur 100 sur un match seul (en service, `match-grade-v1`, affichée sur 10 ; cible `v2` : moteur 9 postes centré/standardisé, alignement entrées en jeu, BLP sans inflation, discipline post-quantile, parité `arrival_grades.py` et Note moyenne).
- [Elo des clubs et des sélections](08-modeles-agonetic/05-elo-clubs-et-selections.md) — force Elo continue (`agg.team_elo`), protocole `v2` (en service : marge bornée normalisée et avantage domicile ; étudiés : rappel conservatif, signal hybride xG, attaque/défense) et pont hybride Clubs ↔ Sélections par effectifs (cible).
- [Elo des championnats](08-modeles-agonetic/06-elo-championnats.md) — niveaux de ligues (`agg.league_levels` & `agg.league_level_seasons`), hotfix membres courants `v4.1` et univers féminin (en service), filtre d'espace d'états `v5` et migration anti-circulaire `league_moves` `v11` (cible).

### 9. Audit des calculs du 16 novembre 2026
- [Modes de défaillance et contrats](09-audit-2026-11/FAILURE_MODES.md) — écrits avant les tests, puis avant le code (en anglais).
- [Traçabilité de l'audit](09-audit-2026-11/TRACEABILITY.md) — chaque point de l'audit, son statut (corrigé et vérifié, transmis à son propriétaire, choix de modèle, validation réelle indisponible), ses preuves ; la migration et le recalcul de toutes les éditions.

## Quatre règles qui reviennent partout

1. **Une valeur absente n'est jamais un zéro.** Une moyenne ou un total ne prend que les matchs où la valeur est observée, et le « par 90 » divise par les minutes de ces matchs seulement.
2. **Un centile n'existe que si la comparaison est sérieuse** : assez de minutes pour le joueur, assez de pairs (30 pour les joueurs, 5 pour les clubs), et pour la saison une mesure renseignée sur tous les matchs joués.
3. **Un taux est un rapport de sommes, pas une moyenne de taux** : précision des passes = 100 × Σ passes réussies / Σ passes tentées sur les mêmes matchs. De même, un **écart** (buts − xG, points − xPts, xG pour − xG contre) se lit sur les matchs où ses deux termes sont connus (audit du 16 novembre 2026).
4. **Seuls les matchs terminés comptent** dans une saison, et un match se lit avec ce qu'il a vraiment mesuré : un nombre absent, `NaN` ou infini n'est jamais une observation.

## Fichiers de code principaux

| Domaine | Fichier |
| --- | --- |
| Profil club, xPts, indicateurs, centiles, indice Agonetic, niveau européen | [club-scout.js](../../dashboard/frontend/src/services/club-scout.js) |
| Résumé club (fiche match, effectif) | [club-analysis.js](../../dashboard/frontend/src/services/club-analysis.js) |
| Agrégation saison joueur | [season-player.js](../../dashboard/frontend/src/services/season-player.js) |
| Cohortes, indices, similarité joueur | [scouting.js](../../dashboard/frontend/src/services/scouting.js) |
| Profil d'une performance, postes, centile | [shared/player-profile.js](../../dashboard/shared/player-profile.js) |
| Accueil (semaine, sélections, meneurs) | [home.mjs](../../backend/api/src/routes/home.mjs) |
| Classements dérivés et zones | [competition-standings.js](../../dashboard/frontend/src/services/competition-standings.js), [standings-zones.js](../../dashboard/frontend/src/services/standings-zones.js), [nations-standings.js](../../dashboard/frontend/src/services/nations-standings.js) |
| Lecture des données fournisseur | [normalize.py](../../backend/vega/normalize.py), [panna/ingest.py](../../backend/vega/panna/ingest.py) |
| Agrégats saison côté base | [performance.mjs](../../backend/api/src/routes/performance.mjs), [calculator.py](../../backend/vega/calculator.py), migrations 128–131 |
| Indicateurs club du serveur (version 2) | [club_indicators.py](../../backend/vega/club_indicators.py) |
| Évaluation datée du xG d'Agonetic | [evaluate_xg.py](../../backend/tools/evaluate_xg.py) |
| Évaluation des pronostics de match (pronostics gardés, API, rejeu daté, cotes de clôture) | [evaluate_forecast.py](../../backend/tools/evaluate_forecast.py) |

## Audit du 16 novembre 2026

[Vérification de production du 18 novembre](../audits/2026-11-17/SITUATION.md) · [Formules et évolutions recensées](../audits/2026-11-17/registres/requirements-README.md)

[Revue et corrections](09-audit-2026-11/REVIEW.md) · [Suivi de chaque constat](09-audit-2026-11/TRACEABILITY.md) · [Audit original inchangé](09-audit-2026-11/SOURCE_AUDIT.md).
