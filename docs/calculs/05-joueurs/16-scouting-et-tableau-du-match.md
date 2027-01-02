# Scouting d'un joueur et tableau d'un match

Onglet « Terrain » de la fiche joueur (« Scouting » jusqu'au 2 janvier 2027) ([PlayerScouting.jsx](../../../dashboard/frontend/src/components/PlayerScouting.jsx), calculs dans [player-scouting.js](../../../dashboard/frontend/src/services/player-scouting.js) et [player-passes.js](../../../dashboard/frontend/src/services/player-passes.js)) et onglet « Tableau » d'un match fini ([MatchBoard.jsx](../../../dashboard/frontend/src/components/MatchBoard.jsx), [match-board.js](../../../dashboard/frontend/src/services/match-board.js), [ball-track.js](../../../dashboard/frontend/src/services/ball-track.js)). Tout se calcule dans le navigateur à partir des lectures du site.

| Bloc | Offre | Lecture |
| --- | --- | --- |
| Tirs : la carte de la saison | tous | tirs de la saison |
| Tirs : dans le but, filtres, saisons passées, match par match ; Occasions | Plus (depuis le 29 décembre 2026) | tirs et statistiques de la saison |
| Zones : la carte de la saison | tous | carte de chaleur de la saison |
| Zones : match par match et mesure à suivre | Plus | statistiques de la saison |
| Passes | Pro | `/api/players/{id}/passes` |
| Partenaires de passe, tirs subis d'un gardien | Plus | `/api/players/{id}/partners`, `/api/players/{id}/faced` |
| Tableau du match | tous | tirs, compositions, événements et probabilités du match |
| Ballon et buts depuis le premier ballon | Plus | `/api/matches/{id}/advanced/actions` |

## Finition

- Les penalties ne comptent que sous leur propre filtre. La séance de tirs au but n'est jamais comptée.
- « Un finisseur moyen » marque chaque tir avec une probabilité égale à son xG. Les probabilités de 0, 1, 2… buts sur ses tirs sont calculées exactement, tir après tir, sans simulation.
- La phrase donne la part des finisseurs moyens qui feraient **au moins aussi bien** quand il a marqué autant que ses xG ou plus, **au plus aussi bien** sinon. Il faut 10 tirs.
- La courbe est « buts − xG » après chaque tir. La bande contient 8 finisseurs moyens sur 10 (du 1ᵉʳ au 9ᵉ décile des buts).
- Le score au moment d'un tir (il mène, égalité, il est mené) vient des buts tirés avant lui. Si les tirs ne redonnent pas le score final, il est inconnu pour tout le match et ces trois filtres écartent ses tirs.

## Passes

- Une passe est comptée comme sur le reste du site : sans les centres ni les touches. Le centre a son filtre.
- **Progressive** : elle rapproche le ballon du but d'au moins 30 m si elle part et arrive dans sa moitié, 15 m si elle change de moitié, 10 m si elle part et arrive dans l'autre moitié. C'est la définition de Wyscout.
- **Dernier tiers** : partie avant 70 m, arrivée après. **Surface** : partie hors de la surface, arrivée dedans.
- Ces trois familles comptent les passes **tentées** dans le jeu, centres compris, coups de pied arrêtés exclus ; le taux est la part des réussies.
- **Avant un tir** : la passe est la dernière avant un tir. **Longue**, **en profondeur**, **changement d'aile** : marques du fournisseur.
- Rose des directions : 16 secteurs, le premier droit devant. Départs et arrivées : 6 × 5 zones, part des passes. Routes : passes d'une zone à une autre (7 × 5), dès 3 passes et 6 m, entre leurs places moyennes.
- Un match sans passes positionnées ne compte pas ; la page dit combien de matchs sont lus.

## Tableau du match

- Une seule horloge : le temps additionnel de la première mi-temps tient entre la 45ᵉ et la 46ᵉ minute, celui de la deuxième s'étire après la 90ᵉ.
- Les joueurs sont à leur place de la composition, pas à leur position réelle : le site n'a pas de suivi des joueurs. Un remplaçant prend la place de celui qui sort.
- **Ballon** : d'une action à la suivante. Les deux sources ne donnent pas la même seconde à un tir : les actions entre deux tirs sont étalées entre leurs deux minutes, pour que le ballon parte quand le tir s'affiche.
- La durée d'une passe à l'écran dépend de sa longueur, pas de sa durée réelle, que les données ne donnent pas. En mode Ballon, un joueur est montré là où il a touché le ballon en dernier.
- **Buts depuis le premier ballon** : l'action du but, de la récupération au tir ([règles des séquences](../06-accueil-et-matchs)). Un but contre son camp n'y est pas.
