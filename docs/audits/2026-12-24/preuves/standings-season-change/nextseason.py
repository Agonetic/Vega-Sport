"""Every SportScore league carried into its next season with its real clubs and calendar (one year later)."""
from seedlib import *
def attempt(db, key, body, at):
    try:
        with db.transaction(): w, _ = ss.run(db, lambda _u: body, "standings:" + key, at)
        return "ok"
    except ss.SourceError as e: return e.code + (" " + (e.detail or "")[:110] if "-v" in sys.argv else "")
def table(rows, group=None): return {"group": group, "rows": [dict(r, pos=i, gd=r["gf"] - r["ga"], promo_name="") for i, r in enumerate(rows, 1)]}
only = [a for a in sys.argv[1:] if a.startswith("l_")]
bad = 0
for key in only or ss.LEAGUES:
    r = LIVE[key]; native = r["current"]["body"]["season"]; y = int(native[:4]); split = "/" in native
    if key == "l_1XLtP0": print(key, "World Cup: finished, next one in 2030"); continue
    nxt = f"{y+1}/{y+2}" if split else str(y + 1)
    db = base(f"{y}/{y+1}", f"{y+1}/{y+2}"); ids = seed(db, key, native, 77, year=y); learn(db, key, ids); w = widget(key)
    if key in ss.CONFERENCE_LEAGUES:  # the conferences production already holds
        for t in r["current"]["body"]["tables"]:
            for x in t["rows"]: db.execute("INSERT INTO core.standings_official(competition_season_id,group_name,team_id,position,played,won,drawn,lost,goals_for,goals_against,points,source,as_of) VALUES (77,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'sportscore','2026-12-06Z')", (t["name"], ids[x["id"]], x["position"], x["played"], x["wins"], x["draws"], x["losses"], x["goalsFor"], x["goalsAgainst"], x["points"]))
    at = datetime(2026, 12, 24, 3, 11, tzinfo=timezone.utc); today = attempt(db, key, w, at)
    aggregate(db, 77, at)
    # the next edition opens: the clubs of the league phase, the calendar one year later, nothing played
    ranked = [ids[x["id"]] for x in max(r["current"]["body"]["tables"], key=lambda t: len(t["rows"]))["rows"]] if len(r["current"]["body"]["tables"]) != 2 else [ids[x["id"]] for t in r["current"]["body"]["tables"] for x in t["rows"]]
    if key in ("l_1TTHxD", "l_3Ci5Cg", "l_45VZuL", "l_1xXulJ"): ranked = list({ids[x["id"]] for t in r["current"]["body"]["tables"] for x in t["rows"]})
    db.execute("UPDATE core.competition_seasons SET is_current=false WHERE id=77")
    db.execute("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) VALUES (78,900,%s,%s,true)", (y + 1, nxt))
    db.execute("INSERT INTO core.team_seasons(competition_season_id,team_id) SELECT 78,unnest(%s::int[])", (ranked,))
    big = max(w["tables"], key=lambda t: len(t["rows"])); names = {}
    link = ss.link(db, 77, [(None, [{"name": x["team"].strip()} for t in w["tables"] for x in t["rows"]])]) if False else None
    old = attempt(db, key, w, at.replace(month=12, day=26))
    db.execute("""INSERT INTO core.rounds(competition_season_id,name,stage) SELECT 78,name,stage FROM core.rounds WHERE competition_season_id=77""")
    db.execute("""INSERT INTO core.matches(season_id,competition_season_id,round_id,home_team_id,away_team_id,status,kickoff_at,match_date,source)
      SELECT %s,78,(SELECT n.id FROM core.rounds n JOIN core.rounds o ON o.id=m.round_id AND n.name=o.name WHERE n.competition_season_id=78),home_team_id,away_team_id,'not_started',kickoff_at+interval '364 days',match_date+364,'pitchapi'
      FROM core.matches m LEFT JOIN core.rounds q ON q.id=m.round_id WHERE m.competition_season_id=77 AND home_team_id=ANY(%s) AND away_team_id=ANY(%s) AND coalesce(q.stage,'regular') IN ('regular','group')""", (y + 1, ranked, ranked))
    rows = [dict(team=x["team"], p=0, w=0, d=0, l=0, gf=0, ga=0, pts=0) for x in (big["rows"] if len(w["tables"]) != 2 or key == "l_3v84VE" else [x for t in w["tables"] for x in t["rows"]])]
    start = db.execute("SELECT min(kickoff_at) FROM core.matches WHERE competition_season_id=78").fetchone()[0]
    zero = attempt(db, key, dict(w, tables=[table(rows)]), start - __import__("datetime").timedelta(days=3))
    shape0 = [x[0] or "·" for x in db.execute("SELECT DISTINCT group_name FROM core.standings_official WHERE competition_season_id=78").fetchall()]
    ok = today == "ok" and zero == "ok" and old != "ok"; bad += not ok
    print(key, r["name"], "| today:", today, "| last season's table on the new edition:", old, "| zero table:", zero, shape0, "" if ok else "<<<", flush=True); db.close()
print("to look at:", bad)
