# Vega Sport et Agonetic

**Vega Sport** reste le nom de la plateforme dans la navigation, les titres, le manifeste et les liens de partage. **Agonetic** est son éditeur. Les fichiers graphiques proviennent du kit Agonetic 1.0 de décembre 2026.

## Fichiers et usages

Les [fichiers du kit](../../dashboard/frontend/public/branding/agonetic/) sont servis sous `/branding/agonetic/`. Les logos comportent des tracés vectoriels. Conserver leurs proportions et leur marge de protection, égale au quart de la largeur de la matrice.

| Surface | Fichier ou composant |
| --- | --- |
| Barre de navigation et chargement | Symbole Transitions à 64 points, à partir de 32 px |
| Pied de page et connexion | Logo horizontal à partir de 160 px, blanc sur fond sombre et encre sur fond clair |
| Onglet | Matrice compacte à 16 points sur sa propre tuile, identique dans les deux thèmes |
| Installation | [Manifeste](../../dashboard/frontend/app/manifest.js) avec icônes standard de 192 et 512 px et une icône adaptable distincte |
| Partage général | `og.png`, déclinaison Papier de 1 200 × 630 px |
| Fiches sportives et rapports | [Logo encre intégré](../../dashboard/frontend/src/brand-mark.js) sans requête réseau au moment du rendu |
| GitHub | [Bannière Papier](../../.github/branding/github-social-preview-1280x640.png) de 1 280 × 640 px |

Le [composant de logo](../../dashboard/frontend/src/components/StatarenaLogo.jsx) suit le thème de l’application, qui peut différer du réglage système. Le nom Vega Sport reste visible à côté du logo en pied de page. L’ancienne route `/api/vega-image` reste disponible pour les installations existantes.

## Interface

Les vues statistiques gardent leur police Inter, leurs couleurs de données et leur navigation. Le thème clair utilise le fond Papier. Les cartes de partage et de rapport gardent ce fond dans les deux thèmes. Les écrans du compte et les pages légales utilisent les couleurs Nuit et Papier du kit. Le signe après certains titres est un astérisque éditorial. Le chargement respecte la préférence de réduction des animations.

## Archives

Les anciens fichiers Vega conservent leurs URL pour les liens existants. La photo du stade de la page de connexion reste dans [le dossier Vega](../../dashboard/frontend/public/branding/vega/). Les références historiques STATARENA et Vega sont conservées dans ce dossier de documentation.
