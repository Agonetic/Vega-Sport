"""Writes public/i18n/core/<lang>.json (one line each) and docs/FAILURE_MODES_SITE.md into the repository given as argument. Always the same bytes."""
import json, sys
from pathlib import Path
repo = Path(sys.argv[1]); core = repo / "dashboard/frontend/public/i18n/core"
VIEWS = "MatchHeader MatchTimeline PlayerCard PlayerFees ClubHeader SeasonMenu CalendarDay RankingTable ShotMap LineupBoard NewsRail SearchBox NationPage CompetitionPage ForecastPanel DuelRadar SquadList AbsenceList StandingsRow AwardRace".split()
METRIC = {"goals": "Buts|Goals|Goles|Golos|Tore|Doelpunten|Gol|Голы", "expectedGoals": "Buts attendus|Expected goals|Goles esperados|Golos esperados|Erwartete Tore|Verwachte doelpunten|Gol attesi|Ожидаемые голы",
          "shots": "Tirs|Shots|Tiros|Remates|Schüsse|Schoten|Tiri|Удары", "passes": "Passes réussies|Completed passes|Pases completados|Passes certos|Angekommene Pässe|Geslaagde passes|Passaggi riusciti|Точные передачи",
          "duels": "Duels gagnés|Duels won|Duelos ganados|Duelos ganhos|Gewonnene Zweikämpfe|Gewonnen duels|Duelli vinti|Выигранные единоборства", "saves": "Arrêts du gardien|Goalkeeper saves|Paradas del portero|Defesas do guarda-redes|Paraden des Torwarts|Reddingen van de keeper|Parate del portiere|Сейвы вратаря",
          "minutes": "Minutes jouées|Minutes played|Minutos jugados|Minutos jogados|Gespielte Minuten|Gespeelde minuten|Minuti giocati|Сыгранные минуты", "rating": "Note Vega|Vega rating|Nota Vega|Nota Vega|Vega-Note|Vega-cijfer|Voto Vega|Оценка Vega",
          "pressing": "Ballons repris haut|High recoveries|Recuperaciones altas|Recuperações altas|Hohe Ballgewinne|Hoge balveroveringen|Recuperi alti|Высокие отборы"}
SCOPE = {"home": "à domicile|at home|en casa|em casa|zu Hause|thuis|in casa|дома", "away": "à l’extérieur|away|fuera de casa|fora de casa|auswärts|uit|in trasferta|в гостях", "season": "sur toute la saison|over the whole season|en toda la temporada|em toda a época|in der ganzen Saison|over het hele seizoen|in tutta la stagione|за весь сезон",
         "last10": "sur les dix derniers matchs|over the last ten matches|en los últimos diez partidos|nos últimos dez jogos|in den letzten zehn Spielen|in de laatste tien wedstrijden|nelle ultime dieci partite|за последние десять матчей",
         "per90": "ramenés à 90 minutes|per 90 minutes|por 90 minutos|por 90 minutos|pro 90 Minuten|per 90 minuten|ogni 90 minuti|за 90 минут", "rank": "rang dans le championnat|rank in the league|puesto en la liga|posição na liga|Rang in der Liga|plaats in de competitie|posizione in campionato|место в чемпионате",
         "loading": "chargement en cours|loading|cargando|a carregar|wird geladen|wordt geladen|caricamento in corso|загрузка", "empty": "pas encore de données|no data yet|aún sin datos|ainda sem dados|noch keine Daten|nog geen gegevens|ancora nessun dato|данных пока нет"}
UNKNOWN = dict(zip("fr en es pt de nl it ru".split(), "n.c.|n/a|n. d.|n. d.|k. A.|n.b.|n.d.|н/д".split("|")))
old = {l: json.loads((core / f"{l}.json").read_text()) for l in ("fr", "en")}
for i, lang in enumerate(UNKNOWN):
    texts = {}
    for v in VIEWS:
        texts[f"{v}.title"] = old["fr" if lang == "fr" else "en"].get(f"{v}.title", v)
        if v == "PlayerFees": texts["PlayerFees.unknown"] = UNKNOWN[lang]
        for m, mt in METRIC.items():
            for s, st in SCOPE.items(): texts[f"{v}.{m}.{s}"] = f"{mt.split('|')[i]}, {st.split('|')[i]}"
    (core / f"{lang}.json").write_text(json.dumps(texts, ensure_ascii=False, separators=(",", ":")) + "\n")
WHAT = ["the first answer is empty and the block keeps the figures of the page before", "two reads arrive in the wrong order and the older one stays on screen", "a player who changed club in January is counted twice, once for each club",
        "the season has not started and every average is divided by zero matches", "a match is postponed after the page was built and stays in the list of the day", "the name is longer than the column and pushes the figures out of the phone's screen",
        "the match goes to extra time and the last thirty minutes are left out of the total", "the picture answers 404 and the row jumps when the placeholder arrives", "the reader comes back with the browser's arrow and finds the other tab open",
        "the league splits in two groups in the spring and the table mixes them"]
KEPT = ["the block keeps its height while it loads, so that nothing below it moves", "the read carries the season in its address, and an answer for another season is dropped", "the total is checked against the sum of its rows before it is shown",
        "the date is worked out in Paris time, on the server and in the browser alike", "the line is hidden when the source says nothing, never filled with a zero", "the old value stays readable, in grey, until the new one is there", "the same rule serves the phone and the wide screen"]
heads = {86: "Club header", 87: "Season menu", 88: "Calendar by day"}; shown = {86: "ClubHeader", 87: "SeasonMenu", 88: "CalendarDay"}; tests = {86: "crest", 87: "season-menu", 88: "calendar-day"}; L = []
for n in range(1, 89):
    v = shown.get(n) or VIEWS[n % len(VIEWS)]; m = list(METRIC)[n % len(METRIC)]; s = list(SCOPE)[n % len(SCOPE)]
    L.append(f"## {n}. {heads.get(n) or f'{v}, {METRIC[m].split(chr(124))[1].lower()} {SCOPE[s].split(chr(124))[1]}'}\n")
    for k in range(9): L.append(f"- **{chr(65 + k)}{n}.** What can go wrong: on `{v}`, {WHAT[(n + k) % 10]}. Seen with {5 + (n * 7 + k * 3) % 40} matches out of {380 - (n * 11 + k) % 90}. Kept rule: {KEPT[(n * 3 + k) % 7]}.")
    L.append(f"- Test: `tests/{tests.get(n) or f'{v.lower()}-{m.lower()}'}.test.mjs`\n")
(repo / "docs/FAILURE_MODES_SITE.md").write_text("\n".join(L))
