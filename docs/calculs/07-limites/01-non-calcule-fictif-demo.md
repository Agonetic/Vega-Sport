# Non calculé ou fictif

Tout chiffre du site n'est pas un calcul d'Agonetic. Cette page liste ce qui est fourni tel quel ou pas encore calculé, pour ne pas le confondre avec le reste.

## Fourni tel quel par une source

| Valeur | Source | Note |
| --- | --- | --- |
| xG, npxG, xG en jeu / CPA, xGOT, xA, buts évités | PitchAPI, ou Opta par PannaData | le [xG d'Agonetic](../02-metriques-attendues/05-xg-agonetic.md) ne sert que sur la fiche d'un match dont la source n'a pas chiffré tous les tirs |
| Classement FIFA, coefficients UEFA clubs et associations | FIFA, UEFA, SportsAPI | collectés par le worker (`backend/vega/sources/fifa.py`, `uefa.py`) |
| Classements officiels (fournisseur, UEFA) | fournisseurs | contrôlés, jamais recalculés |
| Palmarès | Wikipédia / Wikidata | voir [PLAYER_HONOURS.md](../../PLAYER_HONOURS.md) |
| Archives de buts historiques | schochastics/football-data | voir [HISTORICAL_GOALS.md](../../HISTORICAL_GOALS.md) |

La note de match du joueur est calculée par Agonetic sur 100. [Formule et provenance](../08-modeles-agonetic/04-note-du-match.md)

## Pas encore calculé

- **Victoires attendues** : chaque match porte ses trois probabilités (`outcome`), mais leur somme n'est affichée nulle part (voir [xPts](../03-resultats-et-points-attendus/01-points-attendus-xpts.md)).
- **Projection entre championnats** (indice ajusté au niveau d'un autre championnat) : pas de modèle.
- **Compatibilité athlétique** : le suivi physique ne couvre que certaines compétitions ; il n'entre que dans l'« effort » du [remplaçant](../05-joueurs/13-remplacant-compatibilite-equipe.md), sans compatibilité à part.

## Données fictives

Plus aucune depuis le 16 novembre 2026. Les derniers blocs de maquette (effectif du club, physique, profil de jeu, contexte d'équipe, saison précédente des comparaisons) sont calculés sur les données collectées : voir [Blocs du profil lus dans la base](../05-joueurs/14-blocs-du-profil.md). Les pages de maquettes (`/maquettes`) ont été retirées du site.
