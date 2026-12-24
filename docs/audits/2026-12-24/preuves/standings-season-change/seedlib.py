"""Seeds a disposable local base with one league's real clubs, fixtures and served table (live.json, 24 December 2026)."""
import json, os, sys
from datetime import datetime, timezone
REPO = os.environ["REPO"]; S = os.environ["S"]
sys.path[:0] = [REPO + "/backend", REPO + "/backend/tests"]
import psycopg
from template_base import fresh
from vega.store import Store
from vega.sources import sportscore as ss
DSN = os.environ["VEGA_V2_SOURCES_TEST_DSN"]
LIVE = json.load(open(S + "/live.json"))
def base(*labels):
    db = fresh(DSN)
    with db.transaction():
        for l in labels: Store(db).season(l)
    return db
def seed(db, key, native, cs, comp=900, year=2026, current=True, fixtures=True):
    r = LIVE[key]; ids = {}
    db.execute("INSERT INTO core.countries(code) VALUES (%s) ON CONFLICT DO NOTHING", (r["country"],))
    db.execute("INSERT INTO core.competitions(id,name,country_code,kind) VALUES (%s,%s,%s,'league') ON CONFLICT DO NOTHING", (comp, r["name"], r["country"]))
    db.execute("INSERT INTO core.provider_ids(entity_type,entity_id,provider,provider_key,is_current) VALUES ('competition',%s,'pitchapi',%s,true) ON CONFLICT DO NOTHING", (comp, key))
    db.execute("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) VALUES (%s,%s,%s,%s,%s)", (cs, comp, year, native, current))
    ms = r["fixtures"][native]["body"]["data"]["matches"] if native in r["fixtures"] else []
    clubs = {}
    for t in (r["current"]["body"]["tables"]):
        for x in t["rows"]: clubs[x["id"]] = x["name"]
    for m in ms:
        for t in (m["home_team"], m["away_team"]): clubs.setdefault(t["id"], t["name"])
    for n, (k, name) in enumerate(sorted(clubs.items()), 1):
        ids[k] = 10000 + n
        db.execute("INSERT INTO core.teams(id,name) VALUES (%s,%s) ON CONFLICT DO NOTHING", (ids[k], name))
        db.execute("INSERT INTO core.provider_ids(entity_type,entity_id,provider,provider_key,is_current) VALUES ('team',%s,'pitchapi',%s,true) ON CONFLICT DO NOTHING", (ids[k], k))
        db.execute("INSERT INTO core.team_seasons(competition_season_id,team_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", (cs, ids[k]))
    if fixtures:
        for m in ms:
            rid = Store(db).round(cs, m["round_name"]) if m["round_name"] else None
            done = m["status"] == "finished" and m["score_home"] is not None
            at = m["time_utc"] or m["date"] + "T12:00:00Z"
            db.execute("""INSERT INTO core.matches(season_id,competition_season_id,round_id,home_team_id,away_team_id,status,home_score,away_score,kickoff_at,match_date,source,first_finished_at)
                          VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'pitchapi',%s)""",
                       (year, cs, rid, ids[m["home_team"]["id"]], ids[m["away_team"]["id"]], "finished" if done else "not_started",
                        m["score_home"] if done else None, m["score_away"] if done else None, at, m["date"], at if done else None))
    return ids
def aggregate(db, cs, at):
    db.execute("DELETE FROM agg.standings WHERE competition_season_id=%s", (cs,))
    db.execute("""INSERT INTO agg.standings(competition_season_id,stage,group_name,team_id,position,played,won,drawn,lost,goals_for,goals_against,points,updated_at)
      SELECT %s,NULL,NULL,team_id,row_number() OVER (ORDER BY results[2]*3+results[3] DESC, results[5]-results[6] DESC, results[5] DESC, team_id),
        results[1],results[2],results[3],results[4],results[5],results[6],results[2]*3+results[3],%s FROM core.table_results(%s)""", (cs, at, cs))
def served(db, cs):
    return db.execute("SELECT source,stage,group_name,position,team_name,played,points FROM api.standings WHERE competition_season_id=%s ORDER BY stage NULLS FIRST,group_name NULLS FIRST,position", (cs,)).fetchall()
def widget(key): return json.load(open(f"{S}/ss/{key}.json"))
def utc(*a): return datetime(*a, tzinfo=timezone.utc)
def learn(db, key, ids):
    """The spellings production has already learned: a widget row and a served row with the same six totals and points."""
    from vega.sources import normalize
    rows = {}
    for t in LIVE[key]["current"]["body"]["tables"]:
        for x in t["rows"]: rows.setdefault((x["played"], x["wins"], x["draws"], x["losses"], x["goalsFor"], x["goalsAgainst"], x["points"]), set()).add(x["id"])
    done = 0
    for t in widget(key)["tables"]:
        for r in t["rows"]:
            hit = rows.get((r["p"], r["w"], r["d"], r["l"], r["gf"], r["ga"], r["pts"]), set())
            if len(hit) == 1:
                done += db.execute("""INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source) VALUES ('team',%s,%s,%s,'source_spelling','sportscore')
                              ON CONFLICT DO NOTHING""", (ids[next(iter(hit))], r["team"].strip(), normalize(r["team"]))).rowcount
    return done
