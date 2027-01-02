# S'il signe là : la chance d'être titulaire dans un autre club

Onglet « S'il signe là » de `/joueurs` ([Transfer.jsx](../../../dashboard/frontend/src/components/tools/Transfer.jsx)), offre Pro (ouvert à tous jusqu'au 1er février 2027 inclus). Calcul : [signing.py](../../../backend/vega/signing.py), une fois par jour. Lecture : `/api/forecasts/signing` et, ouverte à tous pour un seul joueur, `/api/forecasts/signing-example` ([signing.mjs](../../../backend/api/src/routes/signing.mjs)). Cas limites : [FAILURE_MODES_SIGNING.md](../../FAILURE_MODES_SIGNING.md).

Question posée : si ce joueur signait dans ce club, à ce prix, aurait-il une place, et que ferait-il là-bas ?

## Titulaire

Un joueur est titulaire s'il joue **plus de la moitié des minutes de championnat** du club, de son arrivée à la fin de la saison. Une recrue de janvier est jugée de janvier à mai, une recrue de l'été sur toute la saison.

## Les transferts dont le modèle apprend

Chaque arrivée depuis juillet 2022 : un joueur que le club n'avait pas aligné ni mis sur le banc depuis trois ans, venu d'un autre club. Les compositions suffisent à la voir, la base des transferts n'est pas nécessaire. Il faut :

- 900 minutes de championnat dans les douze mois d'avant, pour le joueur ;
- 8 matchs de championnat restants, pour le club ;
- une saison terminée à la date du calcul.

Les gardiens ne sont pas traités. Toutes les ligues suivies servent à apprendre ; seuls les clubs des cinq grands championnats sont proposés.

Depuis `signing-v3`, chaque club compte dans le dernier championnat où il a joué avant la date étudiée. Le niveau du championnat est la moyenne des derniers Elo connus de ces clubs. Le poste retenu est celui où le joueur a cumulé le plus de minutes observées sur douze mois. Sans placement connu, on utilise son poste le plus joué sur une des deux dernières années de classement terminées au 31 juillet. Les résultats publiés pour les versions antérieures restent ceux de ces versions.

## La chance

Une régression logistique sur 26 valeurs connues le jour de l'arrivée, chacune centrée et réduite, avec un a priori normal de précision 1 :

| Ce qui est lu | Valeurs |
| --- | --- |
| Son temps de jeu | part des minutes du club sur un an, sur les six derniers mois, part de titularisations |
| L'écart de force | Elo du nouveau club moins celui de l'ancien, sa part positive, son produit avec le temps de jeu, écart de niveau des deux ligues, place des deux clubs dans leur ligue |
| Lui | âge et (âge − 26)², ligne, sept qualités comparées aux joueurs de sa ligne dans son championnat (occasions, passes clés, réussite des passes, dribbles, défense, dernier tiers, duels) |
| La concurrence | nombre de joueurs du club à son poste au-dessus de 1 500 minutes, minutes du premier d'entre eux |
| Le contexte | même championnat, mercato d'hiver, arrivée dans un des cinq grands |

**Le prix.** Il dit combien le club compte sur lui. Il s'ajoute au logit : une constante, un effet du prêt, un effet de ln(1 + prix en M€) et un effet de plus au-dessus de 15 M€. Ces quatre nombres partent d'un ajustement sur 3 851 arrivées de 2015 à janvier 2023 au prix public, et les arrivées de la base les corrigent, dans la même régression que les 26 valeurs. Un prix inconnu ne change rien au calcul.

**Bornes.** La chance affichée reste entre 3 et 92 % : au-delà, les transferts passés ne permettent pas de dire mieux.

## Les cent saisons

Pour chaque chance entière, cent parts de minutes tirées des arrivées des cinq grands qui avaient à peu près cette chance (noyau normal de 0,2 sur le logit). Le nombre de points au-dessus de 50 % est exactement la chance affichée.

## Ce qu'il ferait là-bas

Pour dix statistiques par 90 minutes, on part de la moyenne de sa ligne dans le championnat d'arrivée, déplacée par : son écart à sa ligne dans son championnat, l'écart de niveau des deux ligues, le produit des deux, la place des deux clubs dans leur ligue, ce que chaque club fait de cette statistique, l'âge et la saison. Les poids sont ceux de moindres carrés sur les joueurs qui ont changé de club avant lui, une régression par ligne et par statistique (au moins 200 déménagements).

La barre contient le résultat **8 fois sur 10** pour 1 200 minutes : 10ᵉ et 90ᵉ centiles des erreurs passées. Les buts sont hors penalty. Une statistique que l'un des deux championnats ne publie pas n'est pas montrée.

## Vérification

Chaque mercato depuis juillet 2023 est annoncé par un modèle ajusté **uniquement sur les saisons terminées avant son ouverture**. C'est de là que viennent « Annoncé, puis arrivé », les transferts passés et leur chance annoncée. Un modèle qui ne fait pas mieux que la moyenne n'est pas publié.

Mesuré le 26 décembre 2026 sur une base de travail remplie avec les fichiers publics d'Opta (saisons 2021/2022 à 2026/2027), avec les prix que le site publie : 10 216 arrivées pour apprendre, dont 1 776 au prix connu, et 1 431 recrues des cinq grands annoncées à l'avance.

| Annoncé | Devenus titulaires | Recrues |
| --- | --- | --- |
| 14 % | 11 % | 223 |
| 25 % | 27 % | 271 |
| 35 % | 36 % | 278 |
| 45 % | 44 % | 276 |
| 55 % | 52 % | 204 |
| 69 % | 63 % | 179 |

Erreur quadratique moyenne : 0,2100, contre 0,2346 en annonçant la moyenne à tout le monde. Le gain est réel et modeste.

**Le prix compté une fois (`signing-v2`).** La première version ajustait les 26 valeurs seules, puis ajoutait l'effet du prix. Or la moyenne apprise sans le prix contient déjà les recrues payées cher : le prix comptait deux fois. Sur les mêmes 1 431 recrues :

| | Première version | `signing-v2` | Arrivé |
| --- | --- | --- | --- |
| Chance moyenne annoncée | 41,0 % | 38,9 % | 37,6 % |
| Annonces de 50 % et plus | 62 % annoncé, 55 % arrivé (448) | 62 % annoncé, 57 % arrivé (383) | |
| Erreur quadratique | 0,2114 | 0,2100 | |

L'erreur baisse de 0,0014, à 0,0006 près. En production, la première version annonçait 62 % et 53 % étaient titulaires, sur 491 recrues : la base de travail retrouve l'écart.

**Ce qui reste.** Au-dessus de 50 %, le modèle annonce encore 5 points de trop, surtout pour les recrues arrivées depuis janvier 2025 (60 % annoncé, 50 % arrivé, 124 recrues) ; avant, l'écart est de 2 points. Quatre remèdes ont été essayés sans mieux annoncer ces recrues-là : un a priori plus fort, plus de poids aux saisons récentes, une pente propre aux cinq grands, un recalage sur les annonces déjà vérifiées.

## Limites

- Le modèle ne connaît ni les blessures à venir, ni l'entraîneur, ni les autres recrues du même mercato.
- Il apprend de transferts qui ont eu lieu. Un club ne recrute pas au hasard : pour un transfert que personne n'envisagerait, la chance est moins sûre que son chiffre ne le laisse croire.
- Le choix entre « le club compte sur lui » et « il est cher » n'est pas séparable : le prix est un signe, pas une cause.
