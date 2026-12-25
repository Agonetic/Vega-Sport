# Palmarès des joueurs

L’onglet **Palmarès** présente les titres collectifs et les distinctions individuelles sur l’ensemble de la carrière, avec les éditions et les équipes précisées par la source. Les résultats proviennent de la section « Honours » de Wikipédia en anglais, sous licence CC BY-SA, dont la révision exacte est liée sur la fiche. Ils peuvent être incomplets ; une fiche absente ne signifie pas qu’un joueur n’a remporté aucun titre.

`backend/archives/builders/player_honours.py` rapproche les joueurs PitchAPI de Wikidata par nom exact et par équipe observée à la date d’un match, en refusant les identités ambiguës. Il extrait ensuite les listes de titres de la page Wikipédia associée. Les places de finaliste, les distinctions de joueur du match ou du mois et les décorations ne sont pas présentées comme des titres. Le traitement est limité aux palmarès structurés et datés ; il ne déduit jamais un titre du seul classement d’une équipe ou d’une participation à un match. Des variantes de nom, des données manquantes, des présentations différentes et des erreurs des contributeurs peuvent limiter ou affecter les résultats.

Le worker choisit les joueurs et enregistre les résultats dans `core.player_honours` (`backend/vega/sources/honours.py`) : quelques joueurs par passage, parmi ceux des deux dernières saisons, chacun relu au plus une fois par semaine ; Messi passe en premier, au plus une fois par jour. Une erreur ou une identité ambiguë ne remplace pas un palmarès déjà enregistré.

La fiche utilise d’abord ce palmarès et indique la révision Wikipédia consultée. Pour Messi, le palmarès vérifié intégré reste disponible si la source n’est pas accessible ; les éditions supplémentaires vérifiées par le worker s’y ajoutent. Pour les autres joueurs sans palmarès enregistré, le repli existant vers TheSportsDB reste disponible.

Les fiches de match ne présentent un homme du match que lorsqu’une désignation explicite est fournie. PitchAPI documente des notes de performance, mais aucune désignation de ce type n’a été identifiée dans les réponses vérifiées. La meilleure note reste donc affichée séparément et n’est pas considérée comme une désignation officielle.
