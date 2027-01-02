// Server-only texts of the plans' page (/offres) in 8 languages, as legal-server.js: imported by server components
// alone, so the client only receives the active language's copy. tests/plans-page.test.mjs holds the table to the
// grid of dashboard/shared/plan-access.js and the names of its rows to the titles of the blocks they stand for.
import { DEFAULT_LANGUAGE, normalizeLanguage } from "./config.js";

/** The table: for each page of the site its blocks, with the feature of the grid that locks them (null: free). */
export const PLAN_TABLE = {
  matches: {
    scores: null,
    lineups: null,
    stats: null,
    odds: null,
    record: null,
    exact: "matchScores",
    chances: "matchAnalysis",
    turns: "matchAnalysis",
    zones: "matchAnalysis",
    matchModels: "matchAnalysis",
    bench: "matchAnalysis",
    network: "matchAnalysis",
    threat: "matchAnalysis",
    pressing: "matchAnalysis",
    sequences: "matchAnalysis",
    momentum: "matchAnalysis",
    impact: "matchAnalysis",
    filters: "matchAnalysis",
    ball: "matchAnalysis",
    preStyle: "matchStyle",
    gamePlan: "matchPlan",
    absence: "simulator",
    costs: "simulator",
    csv: "exports",
  },
  players: {
    profile: null,
    percentiles: null,
    compare: null,
    career: null,
    scope: "playerStats",
    advanced: "playerStats",
    scouting: "playerStats",
    roles: "playerStats",
    level: "playerStats",
    reliability: "playerStats",
    contexts: "playerStats",
    compareAll: "playerStats",
    actions: "playerDepth",
    partners: "playerDepth",
    halves: "playerDepth",
    faced: "playerDepth",
    physical: "playerDepth",
    models: "playerDepth",
    follow: "matchAnalysis",
    alike: "similar",
    finds: "finds",
    replacements: "replacements",
    swap: "simulator",
    transfer: "transfer",
    passMaps: "passMaps",
  },
  clubs: {
    clubProfile: null,
    clubCompare: null,
    nations: null,
    clubStats: "clubStats",
    style: "clubStats",
    trends: "clubStats",
    deserved: "clubStats",
    atlas: "clubStats",
    circuits: "clubDepth",
    changes: "clubDepth",
    ages: "clubDepth",
    clubsAlike: "similar",
    gains: "simulator",
    signing: "simulator",
  },
  rankings: { tables: null, power: null, ballon: null, season: "finalPlaces" },
  account: { sync: null, lists: null, weekly: null },
};

/** Where each paid block is: the tabs that lead to it, by the names the site gives them (« Joueurs › Remplaçant »). */
const MATCH = "chart.form.match",
  PLAYER = "home.colPlayer",
  CLUB = "home.club",
  ANALYSES = "match.tab.analysis",
  PREVIEW = "match.tab.preview",
  ANALYSIS = "analysis.tab",
  STATS = "player.tab.stats",
  ADVANCED = "player.tab.advanced";
export const PLAN_PLACES = {
  exact: [MATCH, PREVIEW],
  chances: [MATCH, ANALYSES],
  turns: [MATCH, ANALYSES],
  zones: [MATCH, ANALYSES],
  matchModels: [MATCH, ANALYSES],
  bench: [MATCH, ANALYSES],
  network: [MATCH, ANALYSES],
  threat: [MATCH, ANALYSES],
  pressing: [MATCH, ANALYSES],
  sequences: [MATCH, ANALYSES],
  momentum: [MATCH, ANALYSES],
  impact: [MATCH, ANALYSES],
  filters: [MATCH, ANALYSES],
  ball: [MATCH, "match.tab.board"],
  preStyle: [MATCH, PREVIEW],
  gamePlan: [MATCH, PREVIEW, "match.mx.teamStyle"],
  absence: [MATCH, PREVIEW, ANALYSIS],
  costs: [MATCH, PREVIEW, ANALYSIS],
  csv: [MATCH, ANALYSES, "match.review.chances"],
  scope: [PLAYER, STATS],
  advanced: [PLAYER, ADVANCED],
  scouting: [PLAYER, "player.tab.scouting"],
  roles: [PLAYER, "player.tab.overview"],
  level: [PLAYER, ANALYSIS],
  reliability: [PLAYER, ANALYSIS],
  contexts: [PLAYER, STATS],
  compareAll: ["nav.players", "research.compare"],
  actions: [PLAYER, ADVANCED],
  partners: [PLAYER, ADVANCED],
  halves: [PLAYER, STATS, "player.x.paneContext"],
  faced: [PLAYER, STATS, "player.x.paneMaps"],
  physical: [PLAYER, "player.tab.physical"],
  models: ["nav.players", "research.compare", "player.cmp.models"],
  follow: [PLAYER, "player.tab.games"],
  alike: [PLAYER, "player.tab.similar"],
  finds: ["nav.players"],
  replacements: ["nav.players", "players.replacementTab"],
  swap: [PLAYER, ANALYSIS],
  transfer: ["nav.players", "nav.transfer"],
  passMaps: [PLAYER, "player.tab.scouting"],
  clubStats: [CLUB, "club.tab.stats"],
  style: [CLUB],
  trends: [CLUB, ANALYSIS],
  deserved: [CLUB, ANALYSIS],
  atlas: ["nav.clubs", "nav.styles"],
  circuits: [CLUB, "club.tab.style"],
  changes: [CLUB, "club.tab.matches"],
  ages: [CLUB, "club.tab.squad"],
  clubsAlike: [CLUB, "club.tab.similar"],
  gains: [CLUB, ANALYSIS],
  signing: [CLUB, ANALYSIS, "analysis.signing.tab"],
  season: ["nav.competitions", "competitions.projectionTab"],
};

const COPY = {
  fr: {
    title: "Offres",
    metaDescription:
      "Les offres d’Agonetic Sport : ce que Gratuit, Plus et Pro ouvrent, et leur prix au mois ou à l’année.",
    period: "Facturation",
    month: "Au mois",
    year: "À l’année",
    perMonth: "/ mois",
    perYear: "/ an",
    trial: "{days} jours gratuits pour commencer",
    choose: "Passer à {plan}",
    start: "Créer un compte",
    current: "Votre offre",
    included: "Déjà dans votre offre",
    manage: "Gérer mon abonnement",
    soon: "Les paiements ouvrent bientôt.",
    notYet: "Pas encore en vente",
    unsold: "Le paiement n’est pas encore ouvert dans votre pays.",
    failed: "La page de paiement n’a pas pu s’ouvrir. Réessayez.",
    terms: "Prix TTC. Résiliable à tout moment, paiement par Stripe.",
    termsLink: "Conditions de vente",
    groups: {
      matches: "Matchs",
      players: "Joueurs",
      clubs: "Clubs et sélections",
      rankings: "Compétitions et classements",
      account: "Compte",
    },
    pitch: {
      free: "Scores, résumés de match et chiffres de la saison, même sans compte",
      plus: "Tout Gratuit, avec toutes les analyses, toutes les statistiques et le scouting",
      pro: "Tout Plus, avec recrutement, simulations et exports",
    },
    table: "Ce que chaque offre ouvre",
    note: "Selon les données disponibles pour chaque match et chaque compétition.",
    back: "Revenir aux offres",
    yes: "Inclus",
    no: "Non inclus",
    rows: {
      scores: ["Scores et calendrier", "En direct, à venir et passés"],
      lineups: [
        "Compositions et notes",
        "Le onze probable, puis l’officiel et la note Agonetic de chaque joueur",
      ],
      stats: [
        "Résumé et statistiques",
        "Les moments du match, la carte des tirs et les chiffres des deux équipes",
      ],
      odds: [
        "Pronostics",
        "Les chances de chaque équipe selon nos modèles et les cotes",
      ],
      record: ["Précision", "Nos pronostics comparés aux vrais résultats"],
      exact: [
        "Score exact",
        "Les scores les plus probables et les buts attendus de chaque équipe",
      ],
      chances: [
        "Occasions",
        "Les buts attendus (xG) par zone, le score mérité et chaque tir à rejouer",
      ],
      turns: [
        "Tournants",
        "Ce que chaque but a changé aux chances de victoire",
      ],
      zones: ["Zones d’activité", "Où chaque équipe a joué"],
      matchModels: [
        "Prévu et réel",
        "Nos pronostics d’avant-match face à ce qui s’est passé",
      ],
      bench: [
        "Quand attaquer ?",
        "Le meilleur choix à chaque minute, selon le score",
      ],
      network: ["Réseaux de passes", "Qui trouve qui, et où"],
      threat: ["Menace", "Par où passe le danger, qui le crée, qui le reçoit"],
      pressing: ["Pressing", "Où et en combien de temps le ballon est repris"],
      sequences: [
        "Séquences offensives",
        "Les actions avant chaque tir, à rejouer",
      ],
      momentum: ["Temps forts", "Menace et terrain gagné, minute par minute"],
      impact: ["Style et impact", "La valeur des actions de chaque joueur"],
      filters: [
        "Filtres et rejeu",
        "Les analyses par période ou selon le score, et le match à rejouer",
      ],
      ball: [
        "Suivre le ballon",
        "Le match rejoué action par action sur le tableau, et chaque but depuis le premier ballon.",
      ],
      preStyle: [
        "Style collectif",
        "Avant le match : où chaque équipe attaque, et ce que l’autre concède",
      ],
      gamePlan: ["Plan de jeu", "Où attaquer cet adversaire et quoi défendre"],
      absence: [
        "Et si un titulaire probable manquait ?",
        "Les chances de victoire recalculées sans lui",
      ],
      costs: [
        "Les absences les plus coûteuses",
        "Les joueurs dont l’équipe peut le moins se passer",
      ],
      csv: [
        "Tirs par zone en CSV",
        "Le tableau du match, à ouvrir dans un tableur",
      ],
      profile: [
        "Fiche et statistiques",
        "Ses matchs et les chiffres principaux de sa saison",
      ],
      percentiles: [
        "Percentiles",
        "Ses chiffres principaux face aux joueurs du même poste",
      ],
      compare: [
        "Comparaison",
        "Plusieurs joueurs ou saisons, sur les chiffres principaux",
      ],
      career: ["Carrière et marché", "Clubs, transferts et valeur marchande"],
      scope: [
        "Période et niveau des clubs",
        "Les chiffres entre deux dates, face aux joueurs de clubs du même niveau",
      ],
      advanced: [
        "Stats avancées",
        "Tous ses chiffres face aux joueurs du même poste",
      ],
      scouting: [
        "Scouting",
        "Finition, création et jeu sans ballon. Les cartes de passes sont réservées à Pro.",
      ],
      roles: [
        "Profil statistique",
        "Les rôles qui lui vont, ses qualités et ce qu’un recruteur en retient",
      ],
      level: ["Son niveau selon l’âge", "Comparé aux meilleurs à son poste"],
      reliability: [
        "Fiabilité",
        "Ce que valent ses chiffres une fois la chance écartée",
      ],
      contexts: [
        "Contextes",
        "Ses chiffres selon la période, la compétition et le repos",
      ],
      compareAll: [
        "Comparaison sur toutes les statistiques",
        "Chaque famille de chiffres, un joueur face à l’autre",
      ],
      actions: [
        "Valeur des actions",
        "Ce que chaque action ajoute aux chances de marquer",
      ],
      partners: ["Partenaires de passe", "Avec qui il joue le plus"],
      halves: [
        "Par mi-temps",
        "Ses chiffres en première et en seconde période",
      ],
      faced: [
        "Tirs cadrés subis",
        "Pour les gardiens, les buts évités face aux tirs reçus",
      ],
      physical: [
        "Suivi physique",
        "Distance, sprints, vitesse et charge de matchs, dans les compétitions suivies",
      ],
      models: [
        "Comparaison par les modèles",
        "Ce que les actions de chaque joueur rapportent, côte à côte",
      ],
      follow: [
        "Ses matchs, action par action",
        "La suite de ses actions et ses passes par zone",
      ],
      alike: ["Profils similaires", "Les joueurs qui jouent comme lui"],
      finds: ["Pépites", "Qui est vraiment bon malgré peu de minutes ?"],
      replacements: [
        "Trouver un remplaçant",
        "Les profils similaires filtrés par âge et valeur",
      ],
      swap: [
        "Et s’il jouait à sa place ?",
        "Les résultats du club sans lui, ou avec un autre à sa place",
      ],
      transfer: [
        "S’il signe là",
        "Un joueur, un club, un prix : sa chance d’être titulaire et ce qu’il ferait là-bas.",
      ],
      passMaps: [
        "Passes sur le terrain",
        "Toutes les passes d’un joueur sur la saison : d’où elles partent, où elles arrivent, lesquelles font avancer le jeu.",
      ],
      clubProfile: [
        "Fiche, effectif et statistiques",
        "Matchs, blessés, suspendus et chiffres principaux",
      ],
      clubCompare: ["Comparaison de clubs", "Deux clubs côte à côte"],
      nations: [
        "Sélections nationales",
        "Matchs, joueurs et classement mondial",
      ],
      clubStats: [
        "Toutes les statistiques",
        "Chaque chiffre du club, avec son rang",
      ],
      style: ["Style de jeu", "Comment l’équipe attaque et défend"],
      trends: [
        "Évolution",
        "Son niveau match par match, et ce qui a vraiment changé",
      ],
      deserved: [
        "Points mérités",
        "Les points que ses occasions valaient, face aux points gagnés",
      ],
      atlas: [
        "Carte des styles",
        "Tous les clubs placés selon leur façon de jouer",
      ],
      circuits: [
        "Circuits de passes",
        "Le trio et le duo qui se passent le plus le ballon",
      ],
      changes: [
        "Évolution du score après le 1er changement",
        "Ce que ses remplacements ont donné",
      ],
      ages: [
        "Profil d’âge de l’effectif",
        "Les minutes jouées par tranche d’âge",
      ],
      clubsAlike: ["Clubs similaires", "Les clubs qui jouent comme lui"],
      gains: [
        "Qui lui ferait gagner des points",
        "Pour un titulaire choisi, qui ferait mieux à sa place",
      ],
      signing: [
        "Recruter",
        "Quel joueur d’un autre club acheter, et à quel prix",
      ],
      tables: [
        "Classements et archives",
        "Toutes les compétitions, saison par saison, et la place finale la plus probable",
      ],
      power: ["Power Ranking", "Clubs, joueurs et sélections"],
      ballon: ["Ballon d’Or", "La course, mise à jour toute la saison"],
      season: [
        "Place finale",
        "Les chances de chaque club de finir à chaque place",
      ],
      sync: ["Favoris et réglages", "Gardés d’un appareil à l’autre"],
      lists: [
        "Listes de joueurs",
        "3 listes de 10 joueurs avec Gratuit, 100 listes de 30 avec Plus et Pro",
      ],
      weekly: [
        "Une analyse de match par semaine",
        "Toutes les analyses d’un match au choix, avec un compte",
      ],
    },
  },
  en: {
    title: "Plans",
    metaDescription:
      "Agonetic Sport plans: what Free, Plus and Pro open, with monthly and yearly prices.",
    period: "Billing",
    month: "Monthly",
    year: "Yearly",
    perMonth: "/ month",
    perYear: "/ year",
    trial: "{days} free days to start",
    choose: "Go {plan}",
    start: "Create an account",
    current: "Your plan",
    included: "Already in your plan",
    manage: "Manage my subscription",
    soon: "Payments open soon.",
    notYet: "Not on sale yet",
    unsold: "Payment is not open in your country yet.",
    failed: "The payment page could not open. Try again.",
    terms: "Prices include tax. Cancel any time, payment by Stripe.",
    termsLink: "Terms of sale",
    groups: {
      matches: "Matches",
      players: "Players",
      clubs: "Clubs and national teams",
      rankings: "Competitions and rankings",
      account: "Account",
    },
    pitch: {
      free: "Scores, match summaries and season figures, even without an account",
      plus: "Everything in Free, with every analysis, every stat and scouting",
      pro: "Everything in Plus, with recruitment, simulations and exports",
    },
    table: "What each plan opens",
    note: "Depending on the data available for each match and competition.",
    back: "Back to the plans",
    yes: "Included",
    no: "Not included",
    rows: {
      scores: ["Scores and fixtures", "Live, upcoming and past"],
      lineups: [
        "Line-ups and grades",
        "The probable eleven, then the official one with every player’s Agonetic grade",
      ],
      stats: [
        "Summary and statistics",
        "The match’s key moments, the shot map and both teams’ numbers",
      ],
      odds: [
        "Forecasts",
        "Each team’s chances, from our models and the bookmakers’ odds",
      ],
      record: ["Accuracy", "Our forecasts against the real results"],
      exact: [
        "Exact score",
        "The most likely scores and the goals expected of each team",
      ],
      chances: [
        "Chances",
        "Expected goals (xG) by zone, the deserved score and every shot to replay",
      ],
      turns: ["Turning points", "How each goal changed the odds of winning"],
      zones: ["Activity zones", "Where each team played"],
      matchModels: [
        "Forecast vs result",
        "Our pre-match forecasts against what happened",
      ],
      bench: [
        "When to attack",
        "The better choice at every minute, depending on the score",
      ],
      network: ["Pass networks", "Who finds whom, and where"],
      threat: [
        "Threat",
        "Where danger comes from, who creates it, who receives it",
      ],
      pressing: ["Pressing", "Where and how fast the ball is won back"],
      sequences: [
        "Attacking sequences",
        "The actions before each shot, to replay",
      ],
      momentum: ["Momentum", "Threat and ground gained, minute by minute"],
      impact: ["Style and impact", "The value of every player’s actions"],
      filters: [
        "Filters and replay",
        "Analysis by period or by score, and the match to replay",
      ],
      ball: [
        "Follow the ball",
        "The match played again on the board, action by action, and each goal from the first touch.",
      ],
      preStyle: [
        "Team style",
        "Before the match: where each team attacks, and what the other concedes",
      ],
      gamePlan: [
        "Game plan",
        "Where to attack this opponent and what to defend",
      ],
      absence: [
        "What if a probable starter were missing?",
        "The odds of winning worked out without them",
      ],
      costs: [
        "The costliest absences",
        "The players a team can least do without",
      ],
      csv: [
        "Shots by zone as CSV",
        "The match table, to open in a spreadsheet",
      ],
      profile: [
        "Profile and statistics",
        "Their matches and the key figures of their season",
      ],
      percentiles: [
        "Percentiles",
        "Their key figures against players in the same position",
      ],
      compare: ["Comparison", "Several players or seasons, on the key figures"],
      career: ["Career and market", "Clubs, transfers and market value"],
      scope: [
        "Dates and club level",
        "The numbers between two dates, against players from clubs of the same level",
      ],
      advanced: [
        "Advanced stats",
        "Every number against players in the same position",
      ],
      scouting: [
        "Scouting",
        "Finishing, chance creation and off-ball play. Pass maps require Pro.",
      ],
      roles: [
        "Statistical profile",
        "The roles that suit them, their strengths and what a scout would note",
      ],
      level: ["Level by age", "Compared with the best at their position"],
      reliability: [
        "Reliability",
        "What their figures are worth once luck is set aside",
      ],
      contexts: ["Contexts", "Their numbers by period, competition and rest"],
      compareAll: [
        "Comparison on every stat",
        "Every family of numbers, one player against the other",
      ],
      actions: [
        "Action values",
        "What each action adds to the chance of scoring",
      ],
      partners: ["Passing partners", "Who they play with most"],
      halves: ["By half", "Their numbers in the first and second half"],
      faced: [
        "Shots on target faced",
        "For goalkeepers, the goals prevented from the shots they faced",
      ],
      physical: [
        "Physical tracking",
        "Distance, sprints, speed and match load, in the competitions tracked",
      ],
      models: [
        "Comparison by models",
        "What each player’s actions are worth, side by side",
      ],
      follow: [
        "Their matches, action by action",
        "The run of their actions and passes by zone",
      ],
      alike: ["Similar profiles", "Players who play like them"],
      finds: ["Hidden gems", "Who is really good, with few minutes?"],
      replacements: [
        "Find a replacement",
        "Similar profiles filtered by age and value",
      ],
      swap: [
        "What if they played instead?",
        "The club’s results without them, or with someone else in their place",
      ],
      transfer: [
        "If he signs there",
        "A player, a club, a fee: his chance of being a regular and what he would do there.",
      ],
      passMaps: [
        "Passes on the pitch",
        "Every pass of a player’s season: where they start, where they land, which ones move the play forward.",
      ],
      clubProfile: [
        "Profile, squad and statistics",
        "Matches, injuries, suspensions and key figures",
      ],
      clubCompare: ["Club comparison", "Two clubs side by side"],
      nations: ["National teams", "Matches, players and world ranking"],
      clubStats: ["Every stat", "Every number of the club, with its rank"],
      style: ["Playing style", "How the team attacks and defends"],
      trends: [
        "Evolution",
        "Its level match by match, and what really changed",
      ],
      deserved: [
        "Deserved points",
        "The points its chances were worth, against the points won",
      ],
      atlas: ["Style map", "Every club placed by the way it plays"],
      circuits: [
        "Passing circuits",
        "The trio and the pair who pass to each other most",
      ],
      changes: [
        "Score evolution after 1st substitution",
        "What its substitutions brought",
      ],
      ages: ["Squad age profile", "Minutes played by age group"],
      clubsAlike: ["Similar clubs", "Clubs that play the same way"],
      gains: [
        "Who would win it points",
        "For a starter you pick, who would do better in their place",
      ],
      signing: [
        "Recruit",
        "Which player from another club to buy, and at what price",
      ],
      tables: [
        "Tables and archives",
        "Every competition, season by season, and each club’s likeliest final place",
      ],
      power: ["Power Ranking", "Clubs, players and national teams"],
      ballon: ["Ballon d’Or", "The race, updated all season"],
      season: ["Final place", "Each club’s chances of finishing in each place"],
      sync: ["Favourites and settings", "Kept from one device to the next"],
      lists: [
        "Player lists",
        "3 lists of 10 players with Free, 100 lists of 30 with Plus and Pro",
      ],
      weekly: [
        "One match analysis a week",
        "Every analysis of a match you choose, with an account",
      ],
    },
  },
  es: {
    title: "Planes",
    metaDescription:
      "Los planes de Agonetic Sport: qué abren Gratis, Plus y Pro, y su precio al mes o al año.",
    period: "Facturación",
    month: "Al mes",
    year: "Al año",
    perMonth: "/ mes",
    perYear: "/ año",
    trial: "{days} días gratis para empezar",
    choose: "Pasar a {plan}",
    start: "Crear una cuenta",
    current: "Tu plan",
    included: "Ya incluido en tu plan",
    manage: "Gestionar mi suscripción",
    soon: "Los pagos abren pronto.",
    notYet: "Aún no está a la venta",
    unsold: "El pago todavía no está disponible en tu país.",
    failed: "No se pudo abrir la página de pago. Inténtalo de nuevo.",
    terms: "Impuestos incluidos. Cancela cuando quieras, pago con Stripe.",
    termsLink: "Condiciones de venta",
    groups: {
      matches: "Partidos",
      players: "Jugadores",
      clubs: "Clubes y selecciones",
      rankings: "Competiciones y clasificaciones",
      account: "Cuenta",
    },
    pitch: {
      free: "Resultados, resúmenes de partidos y cifras de la temporada, incluso sin cuenta",
      plus: "Todo lo de Gratis, con todos los análisis, todas las estadísticas y el scouting",
      pro: "Todo lo de Plus, con fichajes, simulaciones y exportaciones",
    },
    table: "Qué abre cada plan",
    note: "Según los datos disponibles para cada partido y cada competición.",
    back: "Volver a los planes",
    yes: "Incluido",
    no: "No incluido",
    rows: {
      scores: ["Resultados y calendario", "En directo, próximos y pasados"],
      lineups: [
        "Alineaciones y notas",
        "El once probable, luego el oficial y la nota Agonetic de cada jugador",
      ],
      stats: [
        "Resumen y estadísticas",
        "Los momentos del partido, el mapa de tiros y los datos de ambos equipos",
      ],
      odds: [
        "Pronósticos",
        "Las opciones de cada equipo según nuestros modelos y las cuotas",
      ],
      record: [
        "Precisión",
        "Nuestros pronósticos frente a los resultados reales",
      ],
      exact: [
        "Marcador exacto",
        "Los marcadores más probables y los goles esperados de cada equipo",
      ],
      chances: [
        "Ocasiones",
        "Los goles esperados (xG) por zona, el resultado merecido y cada tiro para repetir",
      ],
      turns: [
        "Momentos clave",
        "Lo que cada gol cambió en las opciones de victoria",
      ],
      zones: ["Zonas de actividad", "Dónde jugó cada equipo"],
      matchModels: [
        "Previsto y real",
        "Nuestros pronósticos previos frente a lo que pasó",
      ],
      bench: [
        "Cuándo atacar",
        "La mejor opción en cada minuto, según el marcador",
      ],
      network: ["Redes de pases", "Quién encuentra a quién, y dónde"],
      threat: [
        "Amenaza",
        "Por dónde llega el peligro, quién lo crea, quién lo recibe",
      ],
      pressing: ["Presión", "Dónde y en cuánto tiempo se recupera el balón"],
      sequences: [
        "Secuencias ofensivas",
        "Las acciones antes de cada tiro, para repetir",
      ],
      momentum: ["Dinámica", "Peligro y terreno ganado, minuto a minuto"],
      impact: ["Estilo e impacto", "El valor de las acciones de cada jugador"],
      filters: [
        "Filtros y repetición",
        "Los análisis por periodo o según el marcador, y el partido para repetir",
      ],
      ball: [
        "Seguir el balón",
        "El partido reproducido en el tablero, acción a acción, y cada gol desde el primer toque.",
      ],
      preStyle: [
        "Estilo colectivo",
        "Antes del partido: dónde ataca cada equipo, y qué concede el otro",
      ],
      gamePlan: ["Plan de juego", "Dónde atacar a este rival y qué defender"],
      absence: [
        "¿Y si faltara un titular probable?",
        "Las opciones de victoria recalculadas sin él",
      ],
      costs: [
        "Las ausencias más costosas",
        "Los jugadores de los que menos puede prescindir un equipo",
      ],
      csv: [
        "Tiros por zona en CSV",
        "La tabla del partido, para abrir en una hoja de cálculo",
      ],
      profile: [
        "Ficha y estadísticas",
        "Sus partidos y las cifras principales de su temporada",
      ],
      percentiles: [
        "Percentiles",
        "Sus cifras principales frente a los jugadores de su puesto",
      ],
      compare: [
        "Comparación",
        "Varios jugadores o temporadas, con las cifras principales",
      ],
      career: ["Carrera y mercado", "Clubes, traspasos y valor de mercado"],
      scope: [
        "Periodo y nivel de los clubes",
        "Los datos entre dos fechas, frente a jugadores de clubes del mismo nivel",
      ],
      advanced: [
        "Estadísticas avanzadas",
        "Todos sus datos frente a los jugadores de su puesto",
      ],
      scouting: [
        "Scouting",
        "Definición, creación y juego sin balón. Los mapas de pases requieren Pro.",
      ],
      roles: [
        "Perfil estadístico",
        "Los roles que le van, sus cualidades y lo que anotaría un ojeador",
      ],
      level: [
        "Su nivel según la edad",
        "Comparado con los mejores de su puesto",
      ],
      reliability: [
        "Fiabilidad",
        "Lo que valen sus datos una vez descartada la suerte",
      ],
      contexts: [
        "Contextos",
        "Sus datos según el periodo, la competición y el descanso",
      ],
      compareAll: [
        "Comparación con todas las estadísticas",
        "Cada familia de datos, un jugador frente al otro",
      ],
      actions: [
        "Valor de las acciones",
        "Lo que cada acción suma a las opciones de marcar",
      ],
      partners: ["Socios de pase", "Con quién juega más"],
      halves: ["Por mitad", "Sus datos en la primera y la segunda parte"],
      faced: [
        "Tiros a puerta recibidos",
        "Para los porteros, los goles evitados ante los tiros recibidos",
      ],
      physical: [
        "Seguimiento físico",
        "Distancia, sprints, velocidad y carga de partidos, en las competiciones medidas",
      ],
      models: [
        "Comparación por modelos",
        "Lo que aportan las acciones de cada jugador, lado a lado",
      ],
      follow: [
        "Sus partidos, acción por acción",
        "La sucesión de sus acciones y sus pases por zona",
      ],
      alike: ["Perfiles similares", "Los jugadores que juegan como él"],
      finds: ["Joyas ocultas", "¿Quién es realmente bueno pese a jugar poco?"],
      replacements: [
        "Encontrar un sustituto",
        "Los perfiles similares filtrados por edad y valor",
      ],
      swap: [
        "¿Y si jugara en su lugar?",
        "Los resultados del club sin él, o con otro en su lugar",
      ],
      transfer: [
        "Si ficha ahí",
        "Un jugador, un club, un precio: su probabilidad de ser titular y lo que haría allí.",
      ],
      passMaps: [
        "Pases sobre el campo",
        "Todos los pases de un jugador en la temporada: de dónde salen, adónde llegan y cuáles hacen avanzar el juego.",
      ],
      clubProfile: [
        "Ficha, plantilla y estadísticas",
        "Partidos, lesionados, sancionados y cifras principales",
      ],
      clubCompare: ["Comparación de clubes", "Dos clubes lado a lado"],
      nations: [
        "Selecciones nacionales",
        "Partidos, jugadores y clasificación mundial",
      ],
      clubStats: [
        "Todas las estadísticas",
        "Cada dato del club, con su puesto",
      ],
      style: ["Estilo de juego", "Cómo ataca y defiende el equipo"],
      trends: [
        "Evolución",
        "Su nivel partido a partido, y lo que cambió de verdad",
      ],
      deserved: [
        "Puntos merecidos",
        "Los puntos que valían sus ocasiones, frente a los ganados",
      ],
      atlas: [
        "Mapa de estilos",
        "Todos los clubes situados según su forma de jugar",
      ],
      circuits: [
        "Circuitos de pase",
        "El trío y la pareja que más se pasan el balón",
      ],
      changes: [
        "Evolución del marcador tras el 1er cambio",
        "Lo que aportaron sus cambios",
      ],
      ages: [
        "Perfil de edad de la plantilla",
        "Los minutos jugados por tramo de edad",
      ],
      clubsAlike: ["Clubes similares", "Los clubes que juegan como él"],
      gains: [
        "Quién le daría puntos",
        "Para un titular elegido, quién lo haría mejor en su lugar",
      ],
      signing: ["Fichar", "Qué jugador de otro club comprar, y a qué precio"],
      tables: [
        "Clasificaciones y archivos",
        "Todas las competiciones, temporada a temporada, y el puesto final más probable",
      ],
      power: ["Power Ranking", "Clubes, jugadores y selecciones"],
      ballon: ["Balón de Oro", "La carrera, actualizada toda la temporada"],
      season: [
        "Puesto final",
        "Las opciones de cada club de acabar en cada puesto",
      ],
      sync: ["Favoritos y ajustes", "Guardados de un dispositivo a otro"],
      lists: [
        "Listas de jugadores",
        "3 listas de 10 jugadores con Gratis, 100 listas de 30 con Plus y Pro",
      ],
      weekly: [
        "Un análisis de partido por semana",
        "Todos los análisis de un partido a tu elección, con una cuenta",
      ],
    },
  },
  de: {
    title: "Tarife",
    metaDescription:
      "Die Tarife von Agonetic Sport: was Kostenlos, Plus und Pro öffnen, mit Preisen pro Monat und Jahr.",
    period: "Abrechnung",
    month: "Monatlich",
    year: "Jährlich",
    perMonth: "/ Monat",
    perYear: "/ Jahr",
    trial: "{days} Tage kostenlos zum Start",
    choose: "Zu {plan} wechseln",
    start: "Konto erstellen",
    current: "Dein Tarif",
    included: "Schon in deinem Tarif",
    manage: "Abo verwalten",
    soon: "Zahlungen sind bald möglich.",
    notYet: "Noch nicht erhältlich",
    unsold: "Die Zahlung ist in deinem Land noch nicht möglich.",
    failed: "Die Zahlungsseite ließ sich nicht öffnen. Versuche es erneut.",
    terms: "Preise inkl. Steuern. Jederzeit kündbar, Zahlung über Stripe.",
    termsLink: "Verkaufsbedingungen",
    groups: {
      matches: "Spiele",
      players: "Spieler",
      clubs: "Clubs und Nationalteams",
      rankings: "Wettbewerbe und Ranglisten",
      account: "Konto",
    },
    pitch: {
      free: "Ergebnisse, Spielberichte und Saisonzahlen, auch ohne Konto",
      plus: "Alles aus Kostenlos, dazu alle Analysen, alle Statistiken und Scouting",
      pro: "Alles aus Plus, dazu Transfers, Simulationen und Exporte",
    },
    table: "Was jeder Tarif öffnet",
    note: "Je nach verfügbaren Daten für jedes Spiel und jeden Wettbewerb.",
    back: "Zurück zu den Tarifen",
    yes: "Enthalten",
    no: "Nicht enthalten",
    rows: {
      scores: ["Ergebnisse und Spielplan", "Live, kommend und vergangen"],
      lineups: [
        "Aufstellungen und Noten",
        "Die mögliche Elf, dann die offizielle mit der Agonetic-Note jedes Spielers",
      ],
      stats: [
        "Überblick und Statistiken",
        "Die Momente des Spiels, die Schusskarte und die Zahlen beider Teams",
      ],
      odds: [
        "Prognosen",
        "Die Chancen jedes Teams nach unseren Modellen und den Quoten",
      ],
      record: [
        "Treffsicherheit",
        "Unsere Prognosen im Vergleich zu den echten Ergebnissen",
      ],
      exact: [
        "Exaktes Ergebnis",
        "Die wahrscheinlichsten Ergebnisse und die erwarteten Tore jedes Teams",
      ],
      chances: [
        "Chancen",
        "Erwartete Tore (xG) nach Zone, das verdiente Ergebnis und jeder Schuss zum Nachspielen",
      ],
      turns: ["Wendepunkte", "Was jedes Tor an den Siegchancen geändert hat"],
      zones: ["Aktivitätszonen", "Wo jedes Team gespielt hat"],
      matchModels: [
        "Prognose und Ergebnis",
        "Unsere Prognosen vor dem Spiel im Vergleich zum Verlauf",
      ],
      bench: [
        "Wann angreifen?",
        "Die bessere Wahl in jeder Minute, je nach Spielstand",
      ],
      network: ["Passnetzwerke", "Wer wen findet, und wo"],
      threat: [
        "Gefahr",
        "Woher die Gefahr kommt, wer sie schafft, wer sie erhält",
      ],
      pressing: ["Pressing", "Wo und wie schnell der Ball zurückgewonnen wird"],
      sequences: [
        "Angriffssequenzen",
        "Die Aktionen vor jedem Schuss zum Nachspielen",
      ],
      momentum: ["Spielverlauf", "Gefahr und Raumgewinn, Minute für Minute"],
      impact: [
        "Spielstil und Einfluss",
        "Der Wert der Aktionen jedes Spielers",
      ],
      filters: [
        "Filter und Wiederholung",
        "Analysen nach Abschnitt oder Spielstand, und das Spiel zum Nachspielen",
      ],
      ball: [
        "Dem Ball folgen",
        "Das Spiel auf der Tafel, Aktion für Aktion, und jedes Tor vom ersten Ballkontakt an.",
      ],
      preStyle: [
        "Spielstil",
        "Vor dem Spiel: wo jedes Team angreift, und was das andere zulässt",
      ],
      gamePlan: [
        "Matchplan",
        "Wo man diesen Gegner angreift und was man verteidigt",
      ],
      absence: [
        "Was, wenn ein wahrscheinlicher Starter fehlt?",
        "Die Siegchancen, neu berechnet ohne ihn",
      ],
      costs: [
        "Die teuersten Ausfälle",
        "Die Spieler, die ein Team am wenigsten entbehren kann",
      ],
      csv: [
        "Schüsse nach Zone als CSV",
        "Die Tabelle des Spiels, für die Tabellenkalkulation",
      ],
      profile: [
        "Profil und Statistiken",
        "Die Spiele und die wichtigsten Zahlen der Saison",
      ],
      percentiles: [
        "Perzentile",
        "Die wichtigsten Zahlen im Vergleich zu Spielern derselben Position",
      ],
      compare: [
        "Vergleich",
        "Mehrere Spieler oder Saisons, anhand der wichtigsten Zahlen",
      ],
      career: ["Karriere und Markt", "Clubs, Transfers und Marktwert"],
      scope: [
        "Zeitraum und Niveau der Clubs",
        "Die Zahlen zwischen zwei Daten, im Vergleich zu Spielern gleich starker Clubs",
      ],
      advanced: [
        "Erweiterte Stats",
        "Alle Zahlen im Vergleich zu Spielern derselben Position",
      ],
      scouting: [
        "Scouting",
        "Abschluss, Chancen und Spiel ohne Ball. Passkarten gibt es mit Pro.",
      ],
      roles: [
        "Statistikprofil",
        "Passende Rollen, Stärken und was ein Scout notieren würde",
      ],
      level: [
        "Niveau nach Alter",
        "Im Vergleich mit den Besten auf seiner Position",
      ],
      reliability: [
        "Verlässlichkeit",
        "Was seine Zahlen ohne das Glück wert sind",
      ],
      contexts: ["Kontexte", "Die Zahlen nach Zeitraum, Wettbewerb und Pause"],
      compareAll: [
        "Vergleich über alle Statistiken",
        "Jede Gruppe von Zahlen, ein Spieler gegen den anderen",
      ],
      actions: ["Aktionswerte", "Was jede Aktion zur Torchance beiträgt"],
      partners: ["Passpartner", "Mit wem er am meisten spielt"],
      halves: [
        "Nach Halbzeit",
        "Seine Zahlen in der ersten und zweiten Halbzeit",
      ],
      faced: [
        "Schüsse aufs Tor erhalten",
        "Für Torhüter: verhinderte Tore bei den Schüssen auf ihr Tor",
      ],
      physical: [
        "Physis-Tracking",
        "Distanz, Sprints, Tempo und Spielbelastung, in den erfassten Wettbewerben",
      ],
      models: [
        "Vergleich nach Modellen",
        "Was die Aktionen jedes Spielers einbringen, nebeneinander",
      ],
      follow: [
        "Seine Spiele, Aktion für Aktion",
        "Die Folge seiner Aktionen und seine Pässe nach Zone",
      ],
      alike: ["Ähnliche Profile", "Spieler, die wie er spielen"],
      finds: ["Geheimtipps", "Wer ist trotz weniger Minuten wirklich gut?"],
      replacements: [
        "Ersatz finden",
        "Ähnliche Profile, gefiltert nach Alter und Wert",
      ],
      swap: [
        "Was wäre, wenn er stattdessen spielte?",
        "Die Ergebnisse des Clubs ohne ihn oder mit einem anderen an seiner Stelle",
      ],
      transfer: [
        "Wenn er dort unterschreibt",
        "Ein Spieler, ein Verein, eine Ablöse: seine Chance auf einen Stammplatz und was er dort zeigen würde.",
      ],
      passMaps: [
        "Pässe auf dem Platz",
        "Alle Pässe eines Spielers in der Saison: wo sie starten, wo sie ankommen und welche das Spiel nach vorn bringen.",
      ],
      clubProfile: [
        "Profil, Kader und Statistiken",
        "Spiele, Verletzte, Gesperrte und die wichtigsten Zahlen",
      ],
      clubCompare: ["Clubvergleich", "Zwei Clubs nebeneinander"],
      nations: ["Nationalteams", "Spiele, Spieler und Weltrangliste"],
      clubStats: ["Alle Statistiken", "Jede Zahl des Clubs, mit Rang"],
      style: ["Spielstil", "Wie das Team angreift und verteidigt"],
      trends: [
        "Entwicklung",
        "Das Niveau Spiel für Spiel, und was sich wirklich geändert hat",
      ],
      deserved: [
        "Verdiente Punkte",
        "Die Punkte, die seine Chancen wert waren, neben den geholten",
      ],
      atlas: ["Stilkarte", "Alle Clubs, geordnet nach ihrer Spielweise"],
      circuits: [
        "Passkombinationen",
        "Das Trio und das Duo, die sich am häufigsten anspielen",
      ],
      changes: [
        "Spielstandsentwicklung nach dem 1. Wechsel",
        "Was seine Wechsel gebracht haben",
      ],
      ages: ["Altersprofil des Kaders", "Gespielte Minuten nach Altersgruppe"],
      clubsAlike: ["Ähnliche Clubs", "Clubs, die genauso spielen"],
      gains: [
        "Wer ihm Punkte brächte",
        "Für einen gewählten Stammspieler: wer an seiner Stelle besser wäre",
      ],
      signing: [
        "Verstärkung",
        "Welchen Spieler eines anderen Clubs man kaufen sollte, und zu welchem Preis",
      ],
      tables: [
        "Tabellen und Archiv",
        "Alle Wettbewerbe, Saison für Saison, und der wahrscheinlichste Endplatz",
      ],
      power: ["Power Ranking", "Clubs, Spieler und Nationalteams"],
      ballon: ["Ballon d’Or", "Das Rennen, die ganze Saison aktualisiert"],
      season: ["Endplatz", "Die Chancen jedes Clubs auf jeden Tabellenplatz"],
      sync: ["Favoriten und Einstellungen", "Auf jedem Gerät gleich"],
      lists: [
        "Spielerlisten",
        "3 Listen mit 10 Spielern in Kostenlos, 100 Listen mit 30 in Plus und Pro",
      ],
      weekly: [
        "Eine Spielanalyse pro Woche",
        "Alle Analysen eines Spiels deiner Wahl, mit einem Konto",
      ],
    },
  },
  it: {
    title: "Piani",
    metaDescription:
      "I piani di Agonetic Sport: cosa aprono Gratuito, Plus e Pro, con prezzi al mese e all’anno.",
    period: "Fatturazione",
    month: "Al mese",
    year: "All’anno",
    perMonth: "/ mese",
    perYear: "/ anno",
    trial: "{days} giorni gratis per iniziare",
    choose: "Passa a {plan}",
    start: "Crea un account",
    current: "Il tuo piano",
    included: "Già nel tuo piano",
    manage: "Gestisci l’abbonamento",
    soon: "I pagamenti aprono presto.",
    notYet: "Non ancora in vendita",
    unsold: "Il pagamento non è ancora disponibile nel tuo Paese.",
    failed: "La pagina di pagamento non si è aperta. Riprova.",
    terms: "Tasse incluse. Disdici quando vuoi, pagamento con Stripe.",
    termsLink: "Condizioni di vendita",
    groups: {
      matches: "Partite",
      players: "Giocatori",
      clubs: "Club e nazionali",
      rankings: "Competizioni e classifiche",
      account: "Account",
    },
    pitch: {
      free: "Risultati, riepiloghi delle partite e numeri della stagione, anche senza account",
      plus: "Tutto Gratuito, con tutte le analisi, tutte le statistiche e lo scouting",
      pro: "Tutto Plus, con acquisti, simulazioni ed esportazioni",
    },
    table: "Cosa apre ogni piano",
    note: "In base ai dati disponibili per ogni partita e ogni competizione.",
    back: "Torna ai piani",
    yes: "Incluso",
    no: "Non incluso",
    rows: {
      scores: ["Risultati e calendario", "In diretta, in arrivo e passati"],
      lineups: [
        "Formazioni e voti",
        "L’undici probabile, poi quello ufficiale con il voto Agonetic di ogni giocatore",
      ],
      stats: [
        "Riepilogo e statistiche",
        "I momenti della partita, la mappa dei tiri e i numeri delle due squadre",
      ],
      odds: [
        "Pronostici",
        "Le possibilità di ogni squadra secondo i nostri modelli e le quote",
      ],
      record: [
        "Precisione",
        "I nostri pronostici a confronto con i risultati reali",
      ],
      exact: [
        "Risultato esatto",
        "I risultati più probabili e i gol attesi di ogni squadra",
      ],
      chances: [
        "Occasioni",
        "I gol attesi (xG) per zona, il risultato meritato e ogni tiro da rivedere",
      ],
      turns: [
        "Momenti chiave",
        "Quanto ogni gol ha cambiato le probabilità di vittoria",
      ],
      zones: ["Zone di attività", "Dove ha giocato ogni squadra"],
      matchModels: [
        "Previsto e reale",
        "I nostri pronostici prima della partita rispetto a ciò che è successo",
      ],
      bench: [
        "Quando attaccare",
        "La scelta migliore a ogni minuto, a seconda del punteggio",
      ],
      network: ["Reti di passaggi", "Chi trova chi, e dove"],
      threat: [
        "Pericolosità",
        "Da dove arriva il pericolo, chi lo crea, chi lo riceve",
      ],
      pressing: ["Pressing", "Dove e in quanto tempo si recupera il pallone"],
      sequences: [
        "Sequenze offensive",
        "Le azioni prima di ogni tiro, da rivedere",
      ],
      momentum: [
        "Andamento",
        "Pericolo e terreno guadagnato, minuto per minuto",
      ],
      impact: ["Stile e impatto", "Il valore delle azioni di ogni giocatore"],
      filters: [
        "Filtri e replay",
        "Le analisi per periodo o secondo il punteggio, e la partita da rigiocare",
      ],
      ball: [
        "Seguire la palla",
        "La partita rivista sulla lavagna, azione per azione, e ogni gol dal primo tocco.",
      ],
      preStyle: [
        "Stile di squadra",
        "Prima della partita: dove attacca ogni squadra, e cosa concede l’altra",
      ],
      gamePlan: [
        "Piano di gioco",
        "Dove attaccare questo avversario e cosa difendere",
      ],
      absence: [
        "E se mancasse un probabile titolare?",
        "Le probabilità di vittoria ricalcolate senza di lui",
      ],
      costs: [
        "Le assenze più pesanti",
        "I giocatori di cui la squadra può meno fare a meno",
      ],
      csv: [
        "Tiri per zona in CSV",
        "La tabella della partita, da aprire in un foglio di calcolo",
      ],
      profile: [
        "Scheda e statistiche",
        "Le sue partite e le cifre principali della stagione",
      ],
      percentiles: [
        "Percentili",
        "Le sue cifre principali rispetto ai giocatori dello stesso ruolo",
      ],
      compare: [
        "Confronto",
        "Più giocatori o stagioni, sulle cifre principali",
      ],
      career: ["Carriera e mercato", "Club, trasferimenti e valore di mercato"],
      scope: [
        "Periodo e livello dei club",
        "I numeri tra due date, rispetto a giocatori di club dello stesso livello",
      ],
      advanced: [
        "Statistiche avanzate",
        "Tutti i suoi numeri rispetto ai giocatori dello stesso ruolo",
      ],
      scouting: [
        "Scouting",
        "Finalizzazione, creazione e gioco senza palla. Le mappe dei passaggi richiedono Pro.",
      ],
      roles: [
        "Profilo statistico",
        "I ruoli adatti a lui, le sue qualità e cosa annoterebbe un osservatore",
      ],
      level: [
        "Il suo livello per età",
        "A confronto con i migliori nel suo ruolo",
      ],
      reliability: [
        "Affidabilità",
        "Quanto valgono i suoi numeri tolta la fortuna",
      ],
      contexts: [
        "Contesti",
        "I suoi numeri per periodo, competizione e riposo",
      ],
      compareAll: [
        "Confronto su tutte le statistiche",
        "Ogni famiglia di numeri, un giocatore contro l’altro",
      ],
      actions: [
        "Valore delle azioni",
        "Quanto ogni azione aggiunge alle probabilità di segnare",
      ],
      partners: ["Partner di passaggio", "Con chi gioca di più"],
      halves: ["Per tempo", "I suoi numeri nel primo e nel secondo tempo"],
      faced: [
        "Tiri in porta subiti",
        "Per i portieri, i gol evitati sui tiri ricevuti",
      ],
      physical: [
        "Monitoraggio fisico",
        "Distanza, sprint, velocità e carico di partite, nelle competizioni monitorate",
      ],
      models: [
        "Confronto con i modelli",
        "Quanto rendono le azioni di ogni giocatore, fianco a fianco",
      ],
      follow: [
        "Le sue partite, azione per azione",
        "La sequenza delle sue azioni e i passaggi per zona",
      ],
      alike: ["Profili simili", "I giocatori che giocano come lui"],
      finds: ["Talenti nascosti", "Chi è davvero bravo, con pochi minuti?"],
      replacements: [
        "Trovare un sostituto",
        "I profili simili filtrati per età e valore",
      ],
      swap: [
        "E se giocasse al suo posto?",
        "I risultati del club senza di lui, o con un altro al suo posto",
      ],
      transfer: [
        "Se firma lì",
        "Un giocatore, un club, un prezzo: la sua probabilità di essere titolare e che cosa farebbe lì.",
      ],
      passMaps: [
        "Passaggi sul campo",
        "Tutti i passaggi di un giocatore nella stagione: da dove partono, dove arrivano e quali fanno avanzare il gioco.",
      ],
      clubProfile: [
        "Scheda, rosa e statistiche",
        "Partite, infortunati, squalificati e cifre principali",
      ],
      clubCompare: ["Confronto tra club", "Due club fianco a fianco"],
      nations: ["Nazionali", "Partite, giocatori e classifica mondiale"],
      clubStats: [
        "Tutte le statistiche",
        "Ogni numero del club, con la sua posizione",
      ],
      style: ["Stile di gioco", "Come la squadra attacca e difende"],
      trends: [
        "Evoluzione",
        "Il suo livello partita per partita, e cosa è cambiato davvero",
      ],
      deserved: [
        "Punti meritati",
        "I punti che valevano le sue occasioni, rispetto a quelli ottenuti",
      ],
      atlas: [
        "Mappa degli stili",
        "Tutti i club disposti secondo il loro modo di giocare",
      ],
      circuits: [
        "Circuiti di passaggio",
        "Il trio e la coppia che si passano di più il pallone",
      ],
      changes: [
        "Andamento del risultato dopo il 1° cambio",
        "Che cosa hanno portato i suoi cambi",
      ],
      ages: ["Profilo d’età della rosa", "I minuti giocati per fascia d’età"],
      clubsAlike: ["Club simili", "I club che giocano allo stesso modo"],
      gains: [
        "Chi gli farebbe guadagnare punti",
        "Per un titolare scelto, chi farebbe meglio al suo posto",
      ],
      signing: [
        "Acquisti",
        "Quale giocatore di un altro club comprare, e a che prezzo",
      ],
      tables: [
        "Classifiche e archivi",
        "Tutte le competizioni, stagione per stagione, e la posizione finale più probabile",
      ],
      power: ["Power Ranking", "Club, giocatori e nazionali"],
      ballon: ["Pallone d’Oro", "La corsa, aggiornata tutta la stagione"],
      season: [
        "Posizione finale",
        "Le possibilità di ogni club di finire in ogni posizione",
      ],
      sync: [
        "Preferiti e impostazioni",
        "Conservati da un dispositivo all’altro",
      ],
      lists: [
        "Liste di giocatori",
        "3 liste da 10 giocatori con Gratuito, 100 liste da 30 con Plus e Pro",
      ],
      weekly: [
        "Un’analisi di partita a settimana",
        "Tutte le analisi di una partita a scelta, con un account",
      ],
    },
  },
  nl: {
    title: "Abonnementen",
    metaDescription:
      "De abonnementen van Agonetic Sport: wat Gratis, Plus en Pro openen, met prijzen per maand en per jaar.",
    period: "Facturering",
    month: "Per maand",
    year: "Per jaar",
    perMonth: "/ maand",
    perYear: "/ jaar",
    trial: "{days} dagen gratis om te beginnen",
    choose: "Naar {plan}",
    start: "Account aanmaken",
    current: "Jouw abonnement",
    included: "Zit al in je abonnement",
    manage: "Mijn abonnement beheren",
    soon: "Betalen kan binnenkort.",
    notYet: "Nog niet te koop",
    unsold: "Betalen kan nog niet in jouw land.",
    failed: "De betaalpagina kon niet openen. Probeer het opnieuw.",
    terms: "Prijzen incl. btw. Altijd opzegbaar, betaling via Stripe.",
    termsLink: "Verkoopvoorwaarden",
    groups: {
      matches: "Wedstrijden",
      players: "Spelers",
      clubs: "Clubs en landenteams",
      rankings: "Competities en ranglijsten",
      account: "Account",
    },
    pitch: {
      free: "Uitslagen, samenvattingen en seizoenscijfers, ook zonder account",
      plus: "Alles van Gratis, met alle analyses, alle statistieken en scouting",
      pro: "Alles van Plus, met transfers, simulaties en exports",
    },
    table: "Wat elk abonnement opent",
    note: "Afhankelijk van de beschikbare gegevens per wedstrijd en competitie.",
    back: "Terug naar de abonnementen",
    yes: "Inbegrepen",
    no: "Niet inbegrepen",
    rows: {
      scores: ["Uitslagen en programma", "Live, komend en gespeeld"],
      lineups: [
        "Opstellingen en cijfers",
        "De vermoedelijke elf, daarna de officiële met het Agonetic-cijfer van elke speler",
      ],
      stats: [
        "Samenvatting en statistieken",
        "De momenten van de wedstrijd, de schotenkaart en de cijfers van beide teams",
      ],
      odds: [
        "Voorspellingen",
        "De kansen van elk team volgens onze modellen en de quoteringen",
      ],
      record: [
        "Nauwkeurigheid",
        "Onze voorspellingen naast de echte uitslagen",
      ],
      exact: [
        "Exacte uitslag",
        "De waarschijnlijkste uitslagen en de verwachte goals van elk team",
      ],
      chances: [
        "Kansen",
        "Verwachte goals (xG) per zone, de verdiende uitslag en elk schot om na te spelen",
      ],
      turns: ["Keerpunten", "Wat elk doelpunt aan de winstkansen veranderde"],
      zones: ["Activiteitszones", "Waar elk team speelde"],
      matchModels: [
        "Voorspeld en echt",
        "Onze voorspellingen vooraf naast wat er gebeurde",
      ],
      bench: [
        "Wanneer aanvallen?",
        "De beste keuze op elke minuut, afhankelijk van de stand",
      ],
      network: ["Passnetwerken", "Wie wie vindt, en waar"],
      threat: [
        "Dreiging",
        "Waar het gevaar vandaan komt, wie het creëert, wie het ontvangt",
      ],
      pressing: ["Druk zetten", "Waar en hoe snel de bal wordt heroverd"],
      sequences: [
        "Aanvalsreeksen",
        "De acties vóór elk schot, om terug te kijken",
      ],
      momentum: ["Spelverloop", "Dreiging en terreinwinst, minuut na minuut"],
      impact: [
        "Speelstijl en impact",
        "De waarde van de acties van elke speler",
      ],
      filters: [
        "Filters en herhaling",
        "Analyses per periode of per stand, en de wedstrijd om na te spelen",
      ],
      ball: [
        "De bal volgen",
        "De wedstrijd opnieuw op het bord, actie voor actie, en elk doelpunt vanaf het eerste balcontact.",
      ],
      preStyle: [
        "Speelstijl",
        "Voor de wedstrijd: waar elk team aanvalt, en wat het andere weggeeft",
      ],
      gamePlan: [
        "Wedstrijdplan",
        "Waar je deze tegenstander aanvalt en wat je verdedigt",
      ],
      absence: [
        "Wat als een vermoedelijke basisspeler ontbreekt?",
        "De winstkansen opnieuw berekend zonder hem",
      ],
      costs: [
        "De duurste afwezigen",
        "De spelers die een team het minst kan missen",
      ],
      csv: [
        "Schoten per zone als CSV",
        "De tabel van de wedstrijd, voor een spreadsheet",
      ],
      profile: [
        "Profiel en statistieken",
        "De wedstrijden en de belangrijkste cijfers van het seizoen",
      ],
      percentiles: [
        "Percentielen",
        "De belangrijkste cijfers naast spelers op dezelfde positie",
      ],
      compare: [
        "Vergelijking",
        "Meerdere spelers of seizoenen, op de belangrijkste cijfers",
      ],
      career: ["Carrière en markt", "Clubs, transfers en marktwaarde"],
      scope: [
        "Periode en niveau van de clubs",
        "De cijfers tussen twee datums, naast spelers van clubs van hetzelfde niveau",
      ],
      advanced: [
        "Geavanceerde stats",
        "Elk cijfer naast spelers op dezelfde positie",
      ],
      scouting: [
        "Scouting",
        "Afwerking, kansen creëren en spel zonder bal. Passkaarten vereisen Pro.",
      ],
      roles: [
        "Statistisch profiel",
        "Passende rollen, sterke punten en wat een scout zou noteren",
      ],
      level: [
        "Niveau naar leeftijd",
        "Vergeleken met de besten op zijn positie",
      ],
      reliability: [
        "Betrouwbaarheid",
        "Wat zijn cijfers waard zijn zonder het geluk",
      ],
      contexts: ["Contexten", "De cijfers per periode, competitie en rust"],
      compareAll: [
        "Vergelijking op alle statistieken",
        "Elke groep cijfers, de ene speler tegen de andere",
      ],
      actions: [
        "Actiewaarden",
        "Wat elke actie toevoegt aan de kans op een doelpunt",
      ],
      partners: ["Passpartners", "Met wie hij het meest samenspeelt"],
      halves: ["Per helft", "Zijn cijfers in de eerste en tweede helft"],
      faced: [
        "Schoten op doel tegen",
        "Voor keepers: de voorkomen doelpunten bij de schoten die ze kregen",
      ],
      physical: [
        "Fysieke tracking",
        "Afstand, sprints, snelheid en wedstrijdbelasting, in de gemeten competities",
      ],
      models: [
        "Vergelijking volgens de modellen",
        "Wat de acties van elke speler opleveren, naast elkaar",
      ],
      follow: [
        "Zijn wedstrijden, actie voor actie",
        "De reeks van zijn acties en zijn passes per zone",
      ],
      alike: ["Vergelijkbare profielen", "Spelers die spelen zoals hij"],
      finds: ["Verborgen talenten", "Wie is echt goed, met weinig minuten?"],
      replacements: [
        "Een vervanger vinden",
        "Vergelijkbare profielen gefilterd op leeftijd en waarde",
      ],
      swap: [
        "Wat als hij in zijn plaats speelde?",
        "De resultaten van de club zonder hem, of met een ander in zijn plaats",
      ],
      transfer: [
        "Als hij daar tekent",
        "Een speler, een club, een bedrag: zijn kans op een basisplaats en wat hij daar zou doen.",
      ],
      passMaps: [
        "Passes op het veld",
        "Alle passes van een speler in het seizoen: waar ze beginnen, waar ze aankomen en welke het spel vooruitbrengen.",
      ],
      clubProfile: [
        "Profiel, selectie en statistieken",
        "Wedstrijden, blessures, schorsingen en de belangrijkste cijfers",
      ],
      clubCompare: ["Clubvergelijking", "Twee clubs naast elkaar"],
      nations: ["Landenteams", "Wedstrijden, spelers en wereldranglijst"],
      clubStats: [
        "Alle statistieken",
        "Elk cijfer van de club, met zijn plaats",
      ],
      style: ["Speelstijl", "Hoe het team aanvalt en verdedigt"],
      trends: [
        "Ontwikkeling",
        "Het niveau per wedstrijd, en wat er echt is veranderd",
      ],
      deserved: [
        "Verdiende punten",
        "De punten die zijn kansen waard waren, naast de behaalde",
      ],
      atlas: ["Stijlkaart", "Alle clubs geplaatst volgens hun speelwijze"],
      circuits: [
        "Passpatronen",
        "Het trio en het duo die elkaar het vaakst aanspelen",
      ],
      changes: ["Scoreverloop na de 1e wissel", "Wat zijn wissels opleverden"],
      ages: [
        "Leeftijdsprofiel selectie",
        "Gespeelde minuten per leeftijdsgroep",
      ],
      clubsAlike: [
        "Vergelijkbare clubs",
        "Clubs die op dezelfde manier spelen",
      ],
      gains: [
        "Wie hem punten zou opleveren",
        "Voor een gekozen basisspeler: wie het beter zou doen",
      ],
      signing: [
        "Versterking",
        "Welke speler van een andere club je koopt, en voor welke prijs",
      ],
      tables: [
        "Ranglijsten en archief",
        "Alle competities, seizoen na seizoen, en de waarschijnlijkste eindpositie",
      ],
      power: ["Power Ranking", "Clubs, spelers en landenteams"],
      ballon: ["Ballon d’Or", "De race, het hele seizoen bijgewerkt"],
      season: ["Eindpositie", "De kansen van elke club op elke eindplaats"],
      sync: ["Favorieten en instellingen", "Bewaard op al je apparaten"],
      lists: [
        "Spelerslijsten",
        "3 lijsten van 10 spelers met Gratis, 100 lijsten van 30 met Plus en Pro",
      ],
      weekly: [
        "Eén wedstrijdanalyse per week",
        "Alle analyses van een wedstrijd naar keuze, met een account",
      ],
    },
  },
  pt: {
    title: "Planos",
    metaDescription:
      "Os planos do Agonetic Sport: o que Gratuito, Plus e Pro abrem, com preços por mês e por ano.",
    period: "Cobrança",
    month: "Por mês",
    year: "Por ano",
    perMonth: "/ mês",
    perYear: "/ ano",
    trial: "{days} dias grátis para começar",
    choose: "Passar para {plan}",
    start: "Criar uma conta",
    current: "Seu plano",
    included: "Já no seu plano",
    manage: "Gerenciar minha assinatura",
    soon: "Os pagamentos abrem em breve.",
    notYet: "Ainda não está à venda",
    unsold: "O pagamento ainda não está disponível no seu país.",
    failed: "A página de pagamento não abriu. Tente novamente.",
    terms: "Impostos incluídos. Cancele quando quiser, pagamento por Stripe.",
    termsLink: "Condições de venda",
    groups: {
      matches: "Partidas",
      players: "Jogadores",
      clubs: "Clubes e seleções",
      rankings: "Competições e classificações",
      account: "Conta",
    },
    pitch: {
      free: "Placares, resumos das partidas e números da temporada, mesmo sem conta",
      plus: "Tudo do Gratuito, com todas as análises, todas as estatísticas e o scouting",
      pro: "Tudo do Plus, com recrutamento, simulações e exportações",
    },
    table: "O que cada plano abre",
    note: "Conforme os dados disponíveis para cada partida e cada competição.",
    back: "Voltar aos planos",
    yes: "Incluído",
    no: "Não incluído",
    rows: {
      scores: ["Placares e calendário", "Ao vivo, próximos e passados"],
      lineups: [
        "Escalações e notas",
        "Os onze prováveis, depois os oficiais com a nota Agonetic de cada jogador",
      ],
      stats: [
        "Resumo e estatísticas",
        "Os momentos da partida, o mapa de chutes e os números das duas equipes",
      ],
      odds: [
        "Prognósticos",
        "As chances de cada equipe segundo nossos modelos e as odds",
      ],
      record: ["Precisão", "Nossos prognósticos diante dos resultados reais"],
      exact: [
        "Placar exato",
        "Os placares mais prováveis e os gols esperados de cada equipe",
      ],
      chances: [
        "Chances",
        "Os gols esperados (xG) por zona, o placar merecido e cada chute para rever",
      ],
      turns: ["Viradas", "O que cada gol mudou nas chances de vitória"],
      zones: ["Zonas de atividade", "Onde cada equipe jogou"],
      matchModels: [
        "Previsto e real",
        "Nossos prognósticos antes do jogo diante do que aconteceu",
      ],
      bench: [
        "Quando atacar",
        "A melhor escolha a cada minuto, conforme o placar",
      ],
      network: ["Redes de passes", "Quem encontra quem, e onde"],
      threat: ["Ameaça", "Por onde vem o perigo, quem o cria, quem o recebe"],
      pressing: ["Pressão", "Onde e em quanto tempo a bola é recuperada"],
      sequences: [
        "Sequências ofensivas",
        "As ações antes de cada chute, para rever",
      ],
      momentum: ["Dinâmica", "Perigo e terreno ganho, minuto a minuto"],
      impact: ["Estilo e impacto", "O valor das ações de cada jogador"],
      filters: [
        "Filtros e repetição",
        "As análises por período ou conforme o placar, e a partida para repetir",
      ],
      ball: [
        "Seguir a bola",
        "A partida reproduzida no painel, ação a ação, e cada gol desde o primeiro toque.",
      ],
      preStyle: [
        "Estilo coletivo",
        "Antes da partida: onde cada equipe ataca, e o que a outra concede",
      ],
      gamePlan: [
        "Plano de jogo",
        "Onde atacar este adversário e o que defender",
      ],
      absence: [
        "E se faltasse um titular provável?",
        "As chances de vitória recalculadas sem ele",
      ],
      costs: [
        "As ausências mais caras",
        "Os jogadores que mais fazem falta a uma equipe",
      ],
      csv: [
        "Chutes por zona em CSV",
        "A tabela da partida, para abrir numa planilha",
      ],
      profile: [
        "Ficha e estatísticas",
        "Suas partidas e os números principais da temporada",
      ],
      percentiles: [
        "Percentis",
        "Seus números principais diante dos jogadores da mesma posição",
      ],
      compare: [
        "Comparação",
        "Vários jogadores ou temporadas, nos números principais",
      ],
      career: [
        "Carreira e mercado",
        "Clubes, transferências e valor de mercado",
      ],
      scope: [
        "Período e nível dos clubes",
        "Os números entre duas datas, diante de jogadores de clubes do mesmo nível",
      ],
      advanced: [
        "Stats avançadas",
        "Todos os seus números diante dos jogadores da mesma posição",
      ],
      scouting: [
        "Scouting",
        "Finalização, criação e jogo sem bola. Os mapas de passes exigem Pro.",
      ],
      roles: [
        "Perfil estatístico",
        "As funções que combinam com ele, suas qualidades e o que um olheiro anotaria",
      ],
      level: ["Seu nível por idade", "Comparado com os melhores da posição"],
      reliability: ["Confiabilidade", "O que valem seus números sem a sorte"],
      contexts: [
        "Contextos",
        "Seus números por período, competição e descanso",
      ],
      compareAll: [
        "Comparação com todas as estatísticas",
        "Cada família de números, um jogador diante do outro",
      ],
      actions: ["Valor das ações", "O que cada ação soma às chances de marcar"],
      partners: ["Parceiros de passe", "Com quem ele mais joga"],
      halves: ["Por tempo", "Seus números no primeiro e no segundo tempo"],
      faced: [
        "Chutes no alvo sofridos",
        "Para os goleiros, os gols evitados diante dos chutes recebidos",
      ],
      physical: [
        "Monitoramento físico",
        "Distância, sprints, velocidade e carga de partidas, nas competições medidas",
      ],
      models: [
        "Comparação pelos modelos",
        "O que rendem as ações de cada jogador, lado a lado",
      ],
      follow: [
        "Suas partidas, ação por ação",
        "A sequência das suas ações e seus passes por zona",
      ],
      alike: ["Perfis semelhantes", "Os jogadores que jogam como ele"],
      finds: ["Joias escondidas", "Quem é mesmo bom, com poucos minutos?"],
      replacements: [
        "Encontrar um substituto",
        "Os perfis semelhantes filtrados por idade e valor",
      ],
      swap: [
        "E se jogasse no lugar dele?",
        "Os resultados do clube sem ele, ou com outro no lugar",
      ],
      transfer: [
        "Se assinar lá",
        "Um jogador, um clube, um preço: sua chance de ser titular e o que ele faria lá.",
      ],
      passMaps: [
        "Passes no campo",
        "Todos os passes de um jogador na temporada: de onde partem, onde chegam e quais fazem o jogo avançar.",
      ],
      clubProfile: [
        "Ficha, elenco e estatísticas",
        "Partidas, lesionados, suspensos e números principais",
      ],
      clubCompare: ["Comparação de clubes", "Dois clubes lado a lado"],
      nations: ["Seleções nacionais", "Partidas, jogadores e ranking mundial"],
      clubStats: [
        "Todas as estatísticas",
        "Cada número do clube, com sua posição",
      ],
      style: ["Estilo de jogo", "Como a equipe ataca e defende"],
      trends: ["Evolução", "Seu nível jogo a jogo, e o que realmente mudou"],
      deserved: [
        "Pontos merecidos",
        "Os pontos que suas chances valiam, diante dos conquistados",
      ],
      atlas: [
        "Mapa de estilos",
        "Todos os clubes situados conforme sua forma de jogar",
      ],
      circuits: [
        "Circuitos de passe",
        "O trio e a dupla que mais trocam passes",
      ],
      changes: [
        "Evolução do placar após a 1ª substituição",
        "O que suas substituições trouxeram",
      ],
      ages: ["Perfil etário do elenco", "Os minutos jogados por faixa etária"],
      clubsAlike: ["Clubes semelhantes", "Os clubes que jogam como ele"],
      gains: [
        "Quem lhe daria pontos",
        "Para um titular escolhido, quem faria melhor no lugar dele",
      ],
      signing: [
        "Reforçar",
        "Que jogador de outro clube comprar, e a que preço",
      ],
      tables: [
        "Classificações e arquivos",
        "Todas as competições, temporada a temporada, e a posição final mais provável",
      ],
      power: ["Power Ranking", "Clubes, jogadores e seleções"],
      ballon: [
        "Bola de Ouro",
        "A corrida, atualizada durante toda a temporada",
      ],
      season: [
        "Posição final",
        "As chances de cada clube de terminar em cada posição",
      ],
      sync: [
        "Favoritos e configurações",
        "Guardados de um aparelho para outro",
      ],
      lists: [
        "Listas de jogadores",
        "3 listas de 10 jogadores no Gratuito, 100 listas de 30 no Plus e no Pro",
      ],
      weekly: [
        "Uma análise de partida por semana",
        "Todas as análises de uma partida à sua escolha, com uma conta",
      ],
    },
  },
  ru: {
    title: "Тарифы",
    metaDescription:
      "Тарифы Agonetic Sport: что открывают «Бесплатный», Plus и Pro, цены за месяц и за год.",
    period: "Оплата",
    month: "За месяц",
    year: "За год",
    perMonth: "/ мес.",
    perYear: "/ год",
    trial: "{days} дней бесплатно",
    choose: "Перейти на {plan}",
    start: "Создать аккаунт",
    current: "Ваш тариф",
    included: "Уже в вашем тарифе",
    manage: "Управлять подпиской",
    soon: "Оплата скоро откроется.",
    notYet: "Пока не продаётся",
    unsold: "Оплата в вашей стране пока недоступна.",
    failed: "Страница оплаты не открылась. Попробуйте ещё раз.",
    terms: "Цены с налогами. Отмена в любой момент, оплата через Stripe.",
    termsLink: "Условия продажи",
    groups: {
      matches: "Матчи",
      players: "Игроки",
      clubs: "Клубы и сборные",
      rankings: "Турниры и рейтинги",
      account: "Аккаунт",
    },
    pitch: {
      free: "Счёт, обзоры матчей и цифры сезона, даже без аккаунта",
      plus: "Всё из бесплатного тарифа, а также все анализы, вся статистика и скаутинг",
      pro: "Всё из Plus, а также усиление состава, симуляции и экспорт",
    },
    table: "Что открывает каждый тариф",
    note: "В зависимости от данных, доступных для каждого матча и турнира.",
    back: "Вернуться к тарифам",
    yes: "Входит",
    no: "Не входит",
    rows: {
      scores: ["Счёт и календарь", "Текущие, будущие и прошедшие матчи"],
      lineups: [
        "Составы и оценки",
        "Вероятный состав, затем официальный и оценка Agonetic каждого игрока",
      ],
      stats: [
        "Обзор и статистика",
        "Ключевые эпизоды матча, карта ударов и цифры обеих команд",
      ],
      odds: [
        "Прогнозы",
        "Шансы каждой команды по нашим моделям и коэффициентам",
      ],
      record: [
        "Точность",
        "Наши прогнозы в сравнении с реальными результатами",
      ],
      exact: [
        "Точный счёт",
        "Самые вероятные счета и ожидаемые голы каждой команды",
      ],
      chances: [
        "Моменты",
        "Ожидаемые голы (xG) по зонам, заслуженный счёт и повтор каждого удара",
      ],
      turns: ["Переломные моменты", "Как каждый гол изменил шансы на победу"],
      zones: ["Зоны активности", "Где играла каждая команда"],
      matchModels: [
        "Прогноз и итог",
        "Наши прогнозы до матча и то, что произошло",
      ],
      bench: [
        "Когда атаковать",
        "Лучший выбор на каждой минуте при любом счёте",
      ],
      network: ["Карты передач", "Кто кого находит и где"],
      threat: ["Угроза", "Откуда идёт угроза, кто её создаёт и кто получает"],
      pressing: ["Прессинг", "Где и как быстро отбирают мяч"],
      sequences: ["Атакующие серии", "Действия перед каждым ударом с повтором"],
      momentum: ["Динамика", "Угроза и продвижение, минута за минутой"],
      impact: ["Стиль и вклад", "Ценность действий каждого игрока"],
      filters: [
        "Фильтры и повтор",
        "Анализ по отрезкам или по счёту и повтор матча",
      ],
      ball: [
        "Следить за мячом",
        "Матч на доске, действие за действием, и каждый гол с первого касания.",
      ],
      preStyle: [
        "Стиль команды",
        "До матча: где атакует каждая команда и что допускает другая",
      ],
      gamePlan: [
        "План на матч",
        "Где атаковать этого соперника и что защищать",
      ],
      absence: [
        "А если не сыграет вероятный игрок основы?",
        "Шансы на победу, пересчитанные без него",
      ],
      costs: [
        "Самые дорогие потери",
        "Игроки, без которых команде труднее всего",
      ],
      csv: ["Удары по зонам в CSV", "Таблица матча для электронных таблиц"],
      profile: [
        "Профиль и статистика",
        "Матчи игрока и основные показатели его сезона",
      ],
      percentiles: [
        "Перцентили",
        "Основные показатели на фоне игроков той же позиции",
      ],
      compare: [
        "Сравнение",
        "Несколько игроков или сезонов по основным показателям",
      ],
      career: ["Карьера и рынок", "Клубы, переходы и рыночная стоимость"],
      scope: [
        "Период и уровень клубов",
        "Показатели между двумя датами на фоне игроков из клубов того же уровня",
      ],
      advanced: [
        "Продвинутая статистика",
        "Все показатели на фоне игроков той же позиции",
      ],
      scouting: [
        "Скаутинг",
        "Завершение, создание моментов и игра без мяча. Карты передач доступны с Pro.",
      ],
      roles: [
        "Статистический профиль",
        "Подходящие роли, сильные стороны и выводы скаута",
      ],
      level: ["Уровень по возрасту", "В сравнении с лучшими на его позиции"],
      reliability: [
        "Надёжность",
        "Чего стоят его показатели без учёта везения",
      ],
      contexts: ["Контексты", "Показатели по периоду, турниру и отдыху"],
      compareAll: [
        "Сравнение по всем показателям",
        "Каждая группа показателей, один игрок против другого",
      ],
      actions: [
        "Ценность действий",
        "Что каждое действие добавляет к шансам забить",
      ],
      partners: ["Партнёры по передачам", "С кем он играет чаще всего"],
      halves: ["По таймам", "Его показатели в первом и втором тайме"],
      faced: [
        "Удары в створ по воротам",
        "Для вратарей: сколько голов они предотвратили",
      ],
      physical: [
        "Физические данные",
        "Дистанция, спринты, скорость и нагрузка в турнирах, где они измеряются",
      ],
      models: [
        "Сравнение по моделям",
        "Что приносят действия каждого игрока, рядом",
      ],
      follow: [
        "Его матчи, действие за действием",
        "Цепочка его действий и передачи по зонам",
      ],
      alike: ["Похожие профили", "Игроки с похожим стилем"],
      finds: ["Скрытые таланты", "Кто действительно хорош, хотя играл мало?"],
      replacements: [
        "Найти замену",
        "Похожие профили с отбором по возрасту и стоимости",
      ],
      swap: [
        "А если бы он играл вместо него?",
        "Результаты клуба без него или с другим игроком на его месте",
      ],
      transfer: [
        "Если он перейдёт",
        "Игрок, клуб, цена: его шанс стать игроком основы и что он там показал бы.",
      ],
      passMaps: [
        "Передачи на поле",
        "Все передачи игрока за сезон: откуда они идут, куда приходят и какие продвигают игру вперёд.",
      ],
      clubProfile: [
        "Профиль, состав и статистика",
        "Матчи, травмированные, дисквалифицированные и основные показатели",
      ],
      clubCompare: ["Сравнение клубов", "Два клуба рядом"],
      nations: ["Сборные", "Матчи, игроки и мировой рейтинг"],
      clubStats: ["Все показатели", "Каждый показатель клуба с его местом"],
      style: ["Стиль игры", "Как команда атакует и защищается"],
      trends: [
        "Динамика",
        "Уровень матч за матчем и то, что действительно изменилось",
      ],
      deserved: [
        "Заслуженные очки",
        "Очки, которых стоили его моменты, рядом с набранными",
      ],
      atlas: ["Карта стилей", "Все клубы на карте по манере игры"],
      circuits: [
        "Связки передач",
        "Трио и пара, которые чаще всего пасуют друг другу",
      ],
      changes: ["Изменение счёта после 1-й замены", "Что дали её замены"],
      ages: [
        "Возрастной профиль состава",
        "Сыгранные минуты по возрастным группам",
      ],
      clubsAlike: ["Похожие клубы", "Клубы с похожим стилем"],
      gains: [
        "Кто принёс бы клубу очки",
        "Для выбранного игрока основы: кто сыграл бы лучше",
      ],
      signing: ["Усиление", "Кого купить в другом клубе и за какую цену"],
      tables: [
        "Таблицы и архив",
        "Все турниры, сезон за сезоном, и самое вероятное итоговое место",
      ],
      power: ["Рейтинг силы", "Клубы, игроки и сборные"],
      ballon: ["Золотой мяч", "Гонка, которая обновляется весь сезон"],
      season: ["Итоговое место", "Шансы каждого клуба занять каждое место"],
      sync: ["Избранное и настройки", "Сохраняются на всех устройствах"],
      lists: [
        "Списки игроков",
        "3 списка по 10 игроков в бесплатном тарифе, 100 списков по 30 в Plus и Pro",
      ],
      weekly: [
        "Один анализ матча в неделю",
        "Все анализы одного матча на выбор, с аккаунтом",
      ],
    },
  },
};

export function plansCopy(lang) {
  return COPY[normalizeLanguage(lang) || DEFAULT_LANGUAGE];
}
