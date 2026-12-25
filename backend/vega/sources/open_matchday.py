"""Complementary competitions of open-matchday (github.com/oladeeayo/open-matchday), the
European part main reads (the previous pipeline's collect_open_matchday.py): leagues and cups
PitchAPI does not cover, for the season the source publishes.

The source also publishes copies of leagues PitchAPI holds (Premier League, Ligue 1, the UEFA
cups…), under its own club names: read, they doubled PitchAPI's matches with clubs no rule
links (« Man City », « Paris »). Such a folder (COVERED, with the PitchAPI league it copies) is
not read in a season PitchAPI holds that league; in a season it does not, the folder is read.

Each competition is a cup-source edition (cup_key `open-matchday:<folder>:<season>`):
results and fixtures become matches (source open_matchday), with the half-time score, and
the team statistics the source gives (shots, shots on target, fouls, corners, per half
too, cards) become core.team_match_stats rows. The source's goal minutes name no side and
are not kept. Read every six hours; an unreadable competition is skipped, the others are
written. When three in a row have no answer the reading stops, and goes on from there an hour later.

A competition's files replace its edition only as the complete snapshot the summary describes
(read_files: its declared rows, no reported error) and only when they keep every result the
base holds (snapshot.py); otherwise the edition stays as it was, the competition counts as
unmatched and ops.parse_failures says why (FAILURE_MODES.md §19). A match whose values and
statistics are unchanged is not written again.

The results file is a sliding window: a result it drops by its left edge stays as stored, and the
results it published then dropped, attested in open_matchday_history (Git history of the source,
organizer proofs), are created once when the base does not hold them; an organizer's final
prevails over a contradicting line (FAILURE_MODES.md §41).

In a folder that copies a league of Opta's (COPIES_OPTA), a match Opta holds is Opta's: the files do not write it, drop it or
give it a second time (docs/audits/2026-12-25/FAILURE_MODES_COPIED_LEAGUES_REFUSED.md). A refused folder has its line in the log.
"""

from collections import defaultdict
import csv
from datetime import timedelta
import io
import re

from . import MAX_SILENT, SILENT, SourceError, failure, failure_once, fixture_identity, open_matchday_history, opta_leagues, same_match, snapshot
from .cups import _round, _team
from ..scope import REMOVED_FOLDERS
from ..seasons import sporting_season
from ..store import Store

SOURCE = "https://github.com/oladeeayo/open-matchday"
RAW = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/"
# collect_open_matchday.py (main): the European country codes kept; a drift test compares them.
EUROPE = set("ALB AND ARM AUT AZE BEL BIH BLR BUL CRO CYP CZE DEN ENG ESP EST FIN FRA FRO GEO GER GIB GRE HUN IRE IRL ISL ISR ITA KAZ KOS LIE "
             "LTU LUX LVA MDA MKD MLT MNE NED NIR NOR POL POR ROU RUS SCO SMR SRB SUI SVK SVN SWE TUR UEFA UKR WAL".split())
FOLDER = re.compile(r"^[A-Z0-9_]+_[a-z0-9-]+$")
# The folders that copy a league PitchAPI holds, with that league's PitchAPI key (reviewed
# 17 Nov 2026 against core: same country, same division; Belgium's and Turkey's second, Iceland's, Ireland's and
# Israel's first, forgotten then, 25 Dec by their results). Cups and the leagues PitchAPI does not
# hold (English fifth division and below, Wales, Ireland's second and third, Scotland's lower
# divisions, Poland's second and third, Cyprus, Kazakhstan, Ukraine, Slovenia…) are not here.
COVERED = {
    "AUT_1_bundesliga": "l_3zsMpo", "BEL_1_pro-league": "l_2L6d1F", "BEL_2_challenger-pro-league": "l_1pQOHK", "CRO_1_hnl": "l_2tFk9k", "CZE_1_chance-liga": "l_0F4I4F",
    "DEN_1_superliga": "l_49Zmno", "ENG_1_premier-league": "l_4WFCIZ", "ENG_2_championship": "l_4DWyTT", "ENG_3_league-one": "l_0ahLw8",
    "ENG_4_league-two": "l_1W6idJ", "ESP_1_la-liga": "l_0ErfuF", "ESP_2_segunda-division": "l_3kyHLd", "FIN_1_veikkausliiga": "l_3Ci5Cg",
    "FRA_1_ligue-1": "l_3FJFUl", "FRA_2_ligue-2": "l_0275VP", "GER_1_bundesliga": "l_1Isor4", "GER_2_2-bundesliga": "l_3hvsne",
    "GER_3_3-liga": "l_47077Y", "GRE_1_super-league": "l_3xwVF2", "IRE_1_premier-division": "l_1eJSA7",
    "ISL_1_besta-deild-karla": "l_1TTHxD", "ISR_1_premier-league": "l_16Sq13", "ITA_1_serie-a": "l_0ALvwF", "ITA_2_serie-b": "l_0jy5yE",
    "NED_1_eredivisie": "l_4H43wr", "NED_2_eerste-divisie": "l_49KZaB", "NOR_1_eliteserien": "l_0uqFK8", "POL_1_ekstraklasa": "l_214sqK",
    "POR_1_primeira-liga": "l_4QexZg", "ROU_1_liga-1": "l_0kSJLz", "RUS_1_premier-liga": "l_2Mh0jT", "SCO_1_premiership": "l_1LMdEO",
    "SUI_1_super-league": "l_4d6Bwl", "SVK_1_nike-liga": "l_4MU9Yh", "SWE_1_allsvenskan": "l_1XsMdH", "TUR_1_super-lig": "l_0S1uaf",
    "TUR_2_1-lig": "l_1BFfna",
    "UEFA_1_champions-league": "l_0bfbkO", "UEFA_1_europa-league": "l_38d9HA", "UEFA_1_conference-league": "l_2WZ2tt",
}
# The folders that copy a league Opta's files bring (vega/panna), with Opta's key of it. Both are read: the league's matches are in
# Opta's edition, and the copy gives those it lacks (opta_leagues.settle).
COPIES_OPTA = {
    "BIH_1_wwin-liga": "Bosnian_Premier", "BUL_1_efbet-liga": "Bulgarian_First_League", "HUN_1_nb-i": "NB_I",
    "MKD_1_1-mfl": "Macedonian_First", "UKR_1_premier-league": "Ukrainian_Premier_League",
}
# The results of a copied league a whole file can lack inside its window, which Opta has (one of 87 on 25 December 2026): this
# number, or this share. More is a truncated file.
LACKING = (2, 0.1)
# Clubs the source writes two ways (its results one way, its fixtures and cups another; reviewed 17 Nov 2026 over
# every Scottish folder): one club, under the full name its league tables use. Read otherwise, each spelling was a club
# of its own: phantom rows in a table, a fixture without a forecast, a cup the projection could not rate.
SPELLINGS = {
    "Airdrie Utd": "Airdrieonians", "Queen of Sth": "Queen of the South", "Queen of South": "Queen of the South",
    "Annan": "Annan Athletic", "Elgin": "Elgin City", "Forfar": "Forfar Athletic", "Ayr": "Ayr United",
    "Dunfermline": "Dunfermline Athletic", "Inverness": "Inverness Caledonian Thistle", "Morton": "Greenock Morton",
    "Raith": "Raith Rovers",
}
# CSV columns -> team_match_stats columns, per side and period.
STATS = {"shots": "total_shots", "target": "shots_on_target", "fouls": "fouls", "corners": "corners", "yellow": "yellow_cards", "red": "red_cards"}
PERIODS = (("all", ""), ("first_half", "_1h"), ("second_half", "_2h"))
# The code of a pass the host stopped answering: what was read is written, and ops.source_runs.detail keeps the folder where the
# reading stopped. The scope is due again after the delay of a failure.
PARTLY_READ = "PARTLY_READ"
# The columns each file must have for its rows to name a match (and a result its score).
HEADERS = {"results": {"date", "home", "away", "ft_home", "ft_away"}, "fixtures": {"date", "home", "away"}}
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


# The source's country codes the base writes otherwise (core.countries, PitchAPI's teams).
COUNTRY_CODES = {"IRE": "IRL"}


def country_of(folder):
    """The base's country of a folder ("IRE_2_first-division" -> "IRL"); None for a UEFA one."""
    code = folder.split("_", 1)[0]
    return COUNTRY_CODES.get(code, code) if len(code) == 3 else None


def scopes(now):
    return {"europe": timedelta(hours=6)}


def _int(value):
    return int(value) if isinstance(value, str) and re.fullmatch(r"[0-9]+", value.strip()) else None


def _count(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def season_label(code):
    """'2627' -> '2026/2027'."""
    if not re.fullmatch(r"\d{4}", str(code or "")):
        raise SourceError("INVALID_SEASON")
    return f"20{code[:2]}/20{code[2:]}"


def rows(text):
    return list(csv.DictReader(io.StringIO(text.lstrip("﻿"), newline="")))


def read_files(get, league, code, folder):
    """A competition's (results, fixtures) rows, as the summary describes them: integer counts and
    no reported error, each declared file read with its columns and exactly its declared rows.
    SourceError with a detail when they are not that complete snapshot; an unreadable file raises
    the reader's own SourceError (no detail)."""
    declared = {part: _count(league.get(part)) for part in HEADERS}
    errors = league.get("errors", [])
    if None in declared.values() or not isinstance(errors, list):
        raise SourceError("MANIFEST_INVALID", f"results={league.get('results')!r} fixtures={league.get('fixtures')!r} errors={errors!r}")
    if errors:
        raise SourceError("SOURCE_REPORTED_ERRORS", "; ".join(map(str, errors)))
    out = {}
    for part, count in declared.items():
        if not count:
            out[part] = []
            continue
        text = get(f"{RAW}data/{folder}/{part}_{code}.csv", as_text=True)
        reader = csv.DictReader(io.StringIO(text.lstrip("﻿"), newline=""))
        if not HEADERS[part] <= set(reader.fieldnames or ()):
            raise SourceError("INVALID_HEADER", f"{part}: {reader.fieldnames}")
        out[part] = list(reader)
        if len(out[part]) != count:
            raise SourceError("ROW_COUNT_MISMATCH", f"{part}: {len(out[part])} rows, {count} declared")
    return out["results"], out["fixtures"]


def candidate(folder, season, results, fixtures, label, report=None):
    """{provider key: row} of the snapshot, results first then fixtures, in source order.

    A result row names both sides, its day and its two goals (INVALID_RESULT_ROW otherwise); a
    fixture row without them names no match and is skipped. A fixture with the key of a result is
    that result. Rows of one key otherwise make one match, from the last of them (as before). A result
    contradicting an organizer's attested final takes that final, the contradiction added to `report`
    (open_matchday_history.final_score, FAILURE_MODES.md §41)."""
    out = {}
    attestations = open_matchday_history.for_edition(folder, season)
    for status, items in (("finished", results), ("not_started", fixtures)):
        for item in items:
            home, away, day = (item.get("home") or "").strip(), (item.get("away") or "").strip(), (item.get("date") or "").strip()
            home, away = SPELLINGS.get(home, home), SPELLINGS.get(away, away)
            goals = (_int(item.get("ft_home")), _int(item.get("ft_away"))) if status == "finished" else (None, None)
            if not home or not away or not DAY.fullmatch(day):
                if status == "finished":
                    raise SourceError("INVALID_RESULT_ROW", f"{label}: a result without its sides or day: {dict(item)}")
                continue
            if status == "finished" and None in goals:
                raise SourceError("INVALID_RESULT_ROW", f"{label}: {day} {home}–{away} without its goals: {item.get('ft_home')!r}–{item.get('ft_away')!r}")
            key = f"{folder}:{season}:{day}|{home}|{away}"
            if status == "finished" and key in attestations:
                goals = open_matchday_history.final_score(key, goals, attestations[key], report)
            half = (_int(item.get("ht_home")), _int(item.get("ht_away")))
            row = {
                "status": status, "home": home, "away": away, "date": day, "round": (item.get("gw") or "").strip() or None,
                "home_score": goals[0], "away_score": goals[1],
                "home_score_ht": half[0] if None not in half else None, "away_score_ht": half[1] if None not in half else None,
                "stats": _row_stats(item),
            }
            if key in out and out[key]["status"] == "finished" and status != "finished":
                continue  # a fixture still listed after its result: the result is the match
            out.pop(key, None)
            out[key] = row
    return out


def _row_stats(item):
    """{(side, period): {column: value}} of the statistics a CSV row gives (corners alone per half)."""
    out = {}
    for side in ("home", "away"):
        for period, suffix in PERIODS:
            stats = {}
            for name, column in STATS.items():
                value = _int(item.get(f"{side}_{name}{suffix}")) if suffix == "" or name == "corners" else None
                if value is not None:
                    stats[column] = value
            out[(side, period)] = stats
    return out


def _write_stats(conn, season, match, row, home, away):
    """Merge the cells present in this source, including zero, at the team and period key."""
    teams = {"home": home, "away": away}
    reported = {}
    for (side, period), columns in row["stats"].items():
        if columns:
            reported.setdefault((teams[side], period), {}).update(columns)
    changed = 0
    for (team, period), columns in sorted(reported.items()):
        keys = ("season_id", "match_id", "team_id", "period")
        names = (*keys, *columns)
        values = ", ".join(["%s"] * len(names))
        assignments = ", ".join(f"{name}=EXCLUDED.{name}" for name in columns)
        differs = " OR ".join(f"stored.{name} IS DISTINCT FROM EXCLUDED.{name}" for name in columns)
        changed += conn.execute(
            f"""INSERT INTO core.team_match_stats AS stored ({', '.join(names)}) VALUES ({values})
                ON CONFLICT ({', '.join(keys)}) DO UPDATE
                SET {assignments}, updated_at=now() WHERE {differs}""",
            [season, match, team, period, *columns.values()],
        ).rowcount
    return bool(changed)


def reschedules(conn, before, snap, preserved):
    """({stored key: new key} of the fixtures the files moved to another day, [(teams, stored keys, new keys)] of the
    pairs that cannot be told apart), FAILURE_MODES.md §35. A stored fixture whose key leaves the files is the same
    match moved when exactly one new fixture of the edition has its home and away teams, no other leaving fixture has
    them, and no match holds or held the new key. A pair with several fixtures leaving or arriving is ambiguous."""
    leaving, arriving = defaultdict(list), defaultdict(list)
    for key, m in before.items():
        if key not in snap and key not in preserved and m["status"] == "not_started":
            leaving[(m["home_team_name"], m["away_team_name"])].append(key)
    for key, row in snap.items():
        if key not in before and row["status"] == "not_started":
            arriving[(row["home"], row["away"])].append(key)
    moved, ambiguous = {}, []
    for teams in sorted(set(leaving) & set(arriving)):
        olds, news = sorted(leaving[teams]), sorted(arriving[teams])
        if len(olds) != 1 or len(news) != 1:
            ambiguous.append((teams, olds, news))
        elif not conn.execute(
                "SELECT 1 FROM core.provider_ids WHERE entity_type = 'match' AND provider = 'open_matchday' AND provider_key = %s",
                (news[0],)).fetchone():
            moved[olds[0]] = news[0]
        # else: the new key is, or was, another match's (another edition's, or retired): snapshot.elsewhere decides.
    return moved, ambiguous


def _of_opta(conn, folder, edition, league, before, snap, cup_key):
    """What Opta holds in a folder that copies a league of its own: ({key: stored match} left to the files, {key in the files:
    key stored} of the rows that are Opta's matches, {key stored} of the results the files dropped and the league has from Opta).
    Refused when the files name none of the results stored, or lack more of them inside their window than a source withdraws
    (LACKING): Opta's no longer reach the guard."""
    key = COPIES_OPTA[folder]
    before, held = opta_leagues.split(before)
    theirs = opta_leagues.told(key, held, before, snap)
    before = fixture_identity.by_observed_date(conn, before, {k: row for k, row in snap.items() if k not in theirs})
    kept = {k: m for k, m in before.items() if m["status"] == "finished" and k not in snap}
    if kept and league is not None:
        known = opta_leagues.in_league(conn, key, edition, league)
        kept = {k: m for k, m in kept.items() if m["id"] in known}
        theirs.update(opta_leagues.told(key, kept, before, {k: row for k, row in snap.items() if k not in theirs}))
    else:
        kept = {}
    _refuse_truncated(cup_key, held | before, snap, theirs.keys() | snap.keys() | set(theirs.values()))
    return before, theirs, set(kept)


def _window_start(snap):
    return min((row["date"] for row in snap.values() if row["status"] == "finished"), default="")


def _refuse_truncated(cup_key, stored, snap, named):
    """Refuse the files that name none of the results of `stored`, or lack more than LACKING of them inside their window."""
    results = {k: m for k, m in stored.items() if m["status"] == "finished"}
    start = _window_start(snap)
    window = [k for k, m in results.items() if (m["match_date"] or "") >= start]
    gone = sorted(k for k in window if k not in named)
    if results and (named.isdisjoint(results) or len(gone) > max(LACKING[0], LACKING[1] * len(window))):
        raise SourceError("SNAPSHOT_DROPS_RESULT", f"{cup_key}: {len(gone)} of the {len(window)} results kept in its window are not in the "
                                                   f"snapshot: {', '.join(gone[:5])}")


def _respelt(folder, season, snap, before, clubs):
    """The rows of the files under the names the base has, and how many of their results were a match already given. The
    source renames its clubs: a row that is a stored match takes its names, and so do the other rows of these clubs."""
    keys = {name: stored for stored, m in before.items() for provider, name, _ in m["keys"] if provider == "open_matchday"}
    strangers = {row[side] for row in snap.values() for side in ("home", "away")} - {m[f"{side}_team_name"] for m in before.values() for side in ("home", "away")}
    loose = {k: clubs.of_file(row) for k, row in snap.items() if k not in keys}
    found = same_match.find(loose, {k: clubs.of_base(m) for k, m in before.items()}, {keys[k] for k in snap if k in keys}, strangers)
    heard = defaultdict(set)
    for k, stored in found.items():
        for side in ("home", "away"):
            heard[snap[k][side]].add(before[stored][f"{side}_team_name"] or snap[k][side])
    names = {new: next(iter(old)) for new, old in heard.items() if len(old) == 1 and new in strangers}
    out, twice = {}, 0
    for k, row in snap.items():
        if k in loose:
            home, away = (((k in found and before[found[k]][f"{side}_team_name"]) or names.get(row[side], row[side])) for side in ("home", "away"))
            row, was = dict(row, home=home, away=away), k
            k = f"{folder}:{season}:{row['date']}|{home}|{away}"
            given = out.get(k) or (snap.get(k) if k != was else None)
            if given is not None and (given["status"] == "finished" or row["status"] != "finished"):
                twice += row["status"] == "finished"
                continue
        if k not in out:
            out[k] = row
    # Two rows of the files under two names, neither stored.
    new = {k: clubs.of_file(row) for k, row in out.items() if k not in keys}
    for k, other in same_match.find(new, {k: clubs.of_file(row) for k, row in out.items()}, set(out), strangers).items():
        if k in out and other in out and (other in keys or list(out).index(other) < list(out).index(k)):
            twice += out.pop(k)["status"] == "finished"
    return out, twice


def _apart(conn, folder, season, edition, before, snap, attested, cup_key):
    """Tell each row of the files apart (docs/audits/2026-12-25/FAILURE_MODES_FROZEN_CUPS.md): a dict of
    `rows`: the rows under the names the base has; `twice`: the results of the files that were a match already given;
    `before`: the stored matches left to the files; `theirs`: {key in the files: key stored} of the rows not to write;
    `opta`: {key: match} Opta holds in the edition; `beside`: {key of a match of the source: (it, the key of the same one that stays)};
    `finals`: {key of a match of Opta's: its reviewed score}; `differ`: what to trace of the ties whose two scores differ."""
    opta, mine = snapshot.stored(conn, "opta", edition), {m["id"] for m in before.values()}
    lone = {k: m for k, m in opta.items() if m["id"] not in mine}
    teams = {m[f"{side}_team_id"] for m in (*before.values(), *lone.values()) for side in ("home", "away")} - {None}
    clubs = same_match.Clubs(conn, {row[side] for row in snap.values() for side in ("home", "away")}, teams)
    rows, twice = _respelt(folder, season, snap, before, clubs)
    before, held = opta_leagues.split(before)
    theirs = opta_leagues.told(None, held, before, rows)
    keys = {name: stored for stored, m in before.items() for provider, name, _ in m["keys"] if provider == "open_matchday"}
    others, beside = held | lone, {}
    # One match the source gave under two names: the one that says more stays, then the one the files still have, then the first.
    of_file = {k: clubs.of_file(row) for k, row in rows.items()}
    views = {k: clubs.of_base(m) for k, m in before.items()}
    for k, view in of_file.items():
        if keys.get(k) in views:
            views[keys[k]]["score"] = view["score"]  # what the files say of it now
    listed = {keys[k] for k in rows if k in keys}
    first = lambda k: (views[k]["score"] is None, k not in listed, before[k]["id"])  # noqa: E731
    for k, other in same_match.find(views, views, set(views), set()).items():
        if k in before and other in before and (views[k]["score"] is None or views[k]["score"] == views[other]["score"]) and first(other) < first(k):
            beside[k] = (before.pop(k), other)
    of_opta = {k: clubs.of_base(m) for k, m in others.items()}
    alone = {k: of_opta[k] for k in lone}
    theirs.update(same_match.find({k: view for k, view in of_file.items() if k not in theirs and k not in keys}, alone, set(theirs.values())))
    # The source's own match beside Opta's goes when it says nothing more.
    done, mine = set(theirs.values()) | {other for _, other in beside.values()}, {k: views[k] for k in before}
    finals, differ = {}, []
    for k, other in (same_match.find(mine, {k: of_opta[k] for k in held}, done, set()) | same_match.find(mine, alone, done)).items():
        final = open_matchday_history.reviewed_final(k, others[other])
        if final:
            finals[other] = final
        if final or views[k]["score"] is None or views[k]["score"] == of_opta[other]["score"]:
            beside[k] = (before.pop(k), other)
        elif of_opta[other]["score"]:
            ours, theirs_ = ("-".join(map(str, view["score"])) for view in (views[k], of_opta[other]))
            differ.append(("SCORES_DIFFER", f"{k}: {ours} in the source, {theirs_} at Opta; both stay until the final score is reviewed"))
    # A row that is Opta's match alone, whichever day the files have it on.
    for k, other in theirs.items():
        ours, at_opta, m = of_file[k]["score"], of_opta[other]["score"], others[other]
        final = open_matchday_history.reviewed_final(k, m)
        if final:
            finals[other] = final
        elif ours and at_opta and ours != at_opta and all(a >= b for a, b in zip(ours, at_opta)):
            kicks = m["home_penalty_score"], m["away_penalty_score"]
            if None in kicks or ours != (at_opta[0] + (kicks[0] > kicks[1]), at_opta[1] + (kicks[1] > kicks[0])):  # the shoot-out counted as a goal
                differ.append(("SCORES_DIFFER", f"{k}: {ours[0]}-{ours[1]} in the source, {at_opta[0]}-{at_opta[1]} at Opta, which stays until the final score is reviewed"))
    # A reviewed score stays when the source's match is gone: Opta's match shows its names.
    for other, m in others.items():
        final = open_matchday_history.reviewed_final(f"{folder}:{season}:{m['match_date']}|{m['home_team_name']}|{m['away_team_name']}", m)
        if final:
            finals[other] = final
    for k, (m, other) in beside.items():
        while other in beside:  # itself beside Opta's
            other = beside[other][1]
        beside[k] = (m, other)
    theirs.update((k, beside[keys[k]][1]) for k in rows if keys.get(k) in beside)
    given = {keys[k] for k in rows if k in keys and k not in theirs}
    # The row under the key of the match first.
    for k in sorted((k for k in rows if k in theirs), key=lambda k: k != theirs[k]):
        if theirs[k] in given:  # the files give one match under two names
            del theirs[k]
            twice += rows.pop(k)["status"] == "finished"
        else:
            given.add(theirs[k])
    before = fixture_identity.by_observed_date(conn, before, {k: row for k, row in rows.items() if k not in theirs})
    # An attested result stays wherever its day, and one whose withdrawal is reviewed goes.
    results = {k: m for k, m in (held | before).items() if k not in attested and ("open_matchday", k) not in snapshot.RETRACTIONS}
    _refuse_truncated(cup_key, results, rows, theirs.keys() | rows.keys() | set(theirs.values()))
    return {"rows": rows, "twice": twice, "before": before, "theirs": theirs, "opta": others, "beside": beside, "finals": finals, "differ": differ}


def _show(conn, m, home, away, round_id, place, final=None):
    """Give a match of Opta's what the page shows of the source's: its names when it has none, its round and its place. Its
    facts stay Opta's, but for a reviewed score after extra time (`final`)."""
    facts = {"home_team_name": m["home_team_name"] or home, "away_team_name": m["away_team_name"] or away, "round_id": round_id or m["round_id"],
             **(final or {})}
    changed = any(m[column] != value for column, value in facts.items())
    if not changed and place == m["archive_position"]:
        return False
    if conn.execute(
        f"""UPDATE core.matches SET {', '.join(f'{column}=%s' for column in facts)}, archive_position=%s,
             revision = revision + %s, updated_at = CASE WHEN %s THEN now() ELSE updated_at END WHERE id=%s AND xmin::text=%s""",
            (*facts.values(), place, int(changed), changed, m["id"], m["row_version"])).rowcount != 1:
        raise SourceError("SNAPSHOT_CHANGED", "a match of Opta's changed after the snapshot read")
    return changed


def _drop_beside(conn, beside, stored, report):
    """Take out the matches of the source that are another stored one, their address leading to it. Returns how many went."""
    left = {}
    for m, other in beside.values():
        conn.execute("UPDATE core.match_redirects SET match_id=%s WHERE match_id=%s", (stored[other]["id"], m["id"]))
    snapshot.remove(conn, "open_matchday", {k: m for k, (m, _) in beside.items()}, (), list(STATS.values()), left)
    report.extend(left[k] for k in sorted(left))
    for k, (m, other) in beside.items():
        if k not in left:
            conn.execute("""INSERT INTO core.match_redirects(old_match_id, match_id) VALUES (%s, %s)
                            ON CONFLICT (old_match_id) DO UPDATE SET match_id=EXCLUDED.match_id""", (m["id"], stored[other]["id"]))
    return len(beside) - len(left)


def save(conn, folder, name, season, results, fixtures, now, *, declared_results=None, report=None):
    """Write one competition's complete reported window; return the matches the edition holds.

    Refused (SourceError with a detail, nothing written): a result row without its sides, day or
    goals, and a snapshot that drops or unplays a result the base holds (snapshot.guard). Matches
    and statistics are written only where they changed. A fixture moved to another day keeps its
    match (reschedules, snapshot.rekey); a withdrawn fixture something else holds stays as stored.
    `report` (a list) gains (code, detail) of each pair or fixture left so (FAILURE_MODES.md §35)."""
    label = sporting_season(season)
    if label is None:
        raise SourceError("INVALID_SEASON")
    cup_key = f"open-matchday:{folder}:{season}"
    report = [] if report is None else report
    snap = candidate(folder, season, results, fixtures, cup_key, report)
    # One writer of the edition at a time, from its first read (FAILURE_MODES.md §35).
    conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (cup_key,))
    stored = conn.execute("SELECT id FROM core.competition_seasons WHERE cup_key = %s", (cup_key,)).fetchone()
    before = snapshot.stored(conn, "open_matchday", stored and stored[0])
    # The matches that went to the league this folder copies are still the folder's to follow.
    league = opta_leagues.edition(conn, COPIES_OPTA.get(folder), label)
    if league is not None:
        before.update(snapshot.stored(conn, "open_matchday", league))
    attested = open_matchday_history.for_edition(folder, season)
    whole, kept, opta, beside, every, finals = snap, set(), {}, {}, {}, {}
    if folder in COPIES_OPTA:
        before, theirs, kept = _of_opta(conn, folder, stored and stored[0], league, before, snap, cup_key)
    else:
        every = dict(before)
        told = _apart(conn, folder, season, stored and stored[0], before, snap, attested, cup_key)
        whole, before, theirs, opta, beside, finals = (told[part] for part in ("rows", "before", "theirs", "opta", "beside", "finals"))
        report.extend(told["differ"])
        every.update(opta)
        if declared_results is not None:
            declared_results -= told["twice"]
    snap = {key: row for key, row in whole.items() if key not in theirs}
    # The results left by the window's left edge and the attested results the base holds stay as stored (§41). One whose
    # withdrawal is reviewed says nothing of the window.
    window = {key: m for key, m in before.items() if key not in kept and ("open_matchday", key) not in snapshot.RETRACTIONS}
    preserved = kept | open_matchday_history.retained(
        conn, stored and stored[0], window, whole, attested, declared_results,
        any(whole[key]["status"] == "finished" for key in theirs))
    status = {key: row["status"] for key, row in snap.items()}
    status.update(dict.fromkeys(preserved, "finished"))
    snapshot.guard("open_matchday", before, status, cup_key)
    moved, ambiguous = reschedules(conn, before, snap, preserved)
    for old, new in moved.items():
        before[new] = snapshot.rekey(conn, "open_matchday", before.pop(old), old, new)
    for (home, away), olds, news in ambiguous:
        report.append(("AMBIGUOUS_RESCHEDULE", f"{home}–{away}: {len(olds)} fixture(s) leave ({', '.join(olds)}), "
                                               f"{len(news)} arrive ({', '.join(news)}); no match moved"))
    season_id = Store(conn).season(label)
    country = country_of(folder)
    family = f"cup:open-matchday:{folder}"
    found = conn.execute("SELECT entity_id FROM core.provider_ids WHERE entity_type='competition' AND provider='vega' AND provider_key=%s", (family,)).fetchone()
    if country:
        conn.execute("INSERT INTO core.countries(code) VALUES (%s) ON CONFLICT DO NOTHING", (country,))
    if found:
        comp = found[0]
        # The name, and the country of an edition written before its code was the base's (IRE).
        conn.execute(
            """UPDATE core.competitions SET name=%s, country_code=%s, updated_at=now()
               WHERE id=%s AND (name IS DISTINCT FROM %s OR country_code IS DISTINCT FROM %s)""",
            (name, country, comp, name, country),
        )
    else:
        comp = conn.execute("INSERT INTO core.competitions(name, country_code) VALUES (%s, %s) RETURNING id", (name, country)).fetchone()[0]
        conn.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id) VALUES ('competition','vega',%s,%s)", (family, comp))
    edition = conn.execute(
        """INSERT INTO core.competition_seasons(competition_id, season_id, native_label, cup_key, cup_name, cup_source_url, cup_checked_at, cup_updated_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
           ON CONFLICT (cup_key) DO UPDATE SET cup_name=EXCLUDED.cup_name, cup_checked_at=EXCLUDED.cup_checked_at, updated_at=now()
           RETURNING id""",
        (comp, season_id, season, cup_key, name, SOURCE, now, now),
    ).fetchone()[0]
    elsewhere = snapshot.elsewhere(conn, "open_matchday", edition, [key for key in snap if key not in before])
    snapshot.guard("open_matchday", elsewhere, status, cup_key)
    before.update(elsewhere)
    changes = 0
    # Of a copied league, the results that left the window go to the league: the place they had is free.
    reserved = {before[key]["archive_position"] for key in (preserved if league is None else kept)}
    position = 0
    for key, row in whole.items():
        if key in theirs:
            if theirs[key] in opta:
                changes += _show(conn, opta.pop(theirs[key]), row["home"], row["away"], row["round"] and _round(conn, edition, row["round"]), position,
                                 finals.get(theirs[key]))
            position += 1  # the others keep their place in the copy
            continue
        found = before.get(key)
        in_league = league is not None and found is not None and found["competition_season_id"] == league
        if key in preserved:
            home, away = found["home_team_id"], found["away_team_id"]
            # A previously attested result can gain optional data without moving
            # its row or replacing the facts that established its identity.
            values = {"archive_position": found["archive_position"]}
            if (row["home_score"], row["away_score"]) != (found["home_score"], found["away_score"]):
                # The organizer's final where the base holds the source's contradicting line (§41, 8625).
                values.update(home_score=row["home_score"], away_score=row["away_score"])
        else:
            while position in reserved:
                position += 1
            home = _team(conn, "open_matchday", f"name:{row['home']}", row["home"])
            away = _team(conn, "open_matchday", f"name:{row['away']}", row["away"])
            values = {
                "competition_season_id": edition, "season_id": season_id, "source": "open_matchday", "status": row["status"],
                "match_date": row["date"], "home_team_id": home, "away_team_id": away, "home_team_name": row["home"], "away_team_name": row["away"],
                "home_score": row["home_score"], "away_score": row["away_score"],
                "archive_position": position,
            }
            position += 1
        if in_league:
            values.pop("archive_position", None)  # the place in a copy, not in the league
            home, away = found["home_team_id"], found["away_team_id"]  # the league's identity of each club
            values.update(competition_season_id=league, home_team_id=home, away_team_id=away)
        elif row["round"]:
            values["round_id"] = _round(conn, edition, row["round"])
        elif found is not None and found["competition_season_id"] != edition:
            values["round_id"] = None  # a round belongs to its former edition
        if row["home_score_ht"] is not None and row["away_score_ht"] is not None:
            values.update(home_score_ht=row["home_score_ht"], away_score_ht=row["away_score_ht"])
        mid, outcome = snapshot.write(conn, "open_matchday", key, values, found)
        match_changed = outcome in ("inserted", "updated")
        stats_changed = _write_stats(conn, season_id, mid, row, home, away)
        if stats_changed and outcome is None:
            snapshot.write(conn, "open_matchday", key, values, found, changed=True)
        elif stats_changed and outcome == "moved":
            # snapshot.write already checked and updated the same match in this transaction.
            conn.execute("""UPDATE core.matches SET revision=revision+1, updated_at=now()
                            WHERE id=%s AND season_id=%s""", (mid, season_id))
        changes += match_changed or stats_changed
    # The attested results the source published, then dropped, that the base does not hold: created once (§41).
    created, skipped = open_matchday_history.missing(conn, before, snap, attested)
    report.extend(skipped)
    for key in created:
        proof = attested[key]
        day, home_name, away_name = key.split(":", 2)[2].split("|")
        while position in reserved:
            position += 1
        home = _team(conn, "open_matchday", f"name:{home_name}", home_name)
        away = _team(conn, "open_matchday", f"name:{away_name}", away_name)
        values = {
            "competition_season_id": edition, "season_id": season_id, "source": "open_matchday", "status": "finished",
            "match_date": day, "home_team_id": home, "away_team_id": away, "home_team_name": home_name, "away_team_name": away_name,
            "home_score": proof["score"][0], "away_score": proof["score"][1], "archive_position": position,
        }
        position += 1
        if proof.get("round"):
            values["round_id"] = _round(conn, edition, proof["round"])
        snapshot.write(conn, "open_matchday", key, values, None)
        changes += 1
    held = {}
    changes += snapshot.remove(conn, "open_matchday", before, status, list(STATS.values()), held)
    report.extend(held[key] for key in sorted(held))
    for m, other in beside.values():
        if other in opta:  # the files no longer have the row: what the source's match showed
            changes += _show(conn, opta.pop(other), m["home_team_name"], m["away_team_name"], every[other]["round_id"] or m["round_id"], m["archive_position"],
                             finals.get(other))
    for other in finals.keys() & opta.keys():
        m = opta.pop(other)
        changes += _show(conn, m, None, None, None, m["archive_position"], finals[other])
    if beside:
        changes += _drop_beside(conn, beside, every, report)
    if league is not None:
        changes += opta_leagues.settle(conn, COPIES_OPTA[folder], edition, league, now.date(), report)
    if changes:
        conn.execute("UPDATE core.competition_seasons SET cup_updated_at=%s WHERE id=%s", (now, edition))
    return len(status) + len(theirs) + len(created)


def held(conn, folder, season):
    """Whether PitchAPI holds, in `season` ("YYYY/YYYY+1"), the league `folder` copies."""
    key = COVERED.get(folder)
    return key is not None and conn.execute(
        """SELECT 1 FROM core.provider_ids p
           JOIN core.competition_seasons cs ON cs.competition_id = p.entity_id AND cs.cup_key IS NULL AND cs.archive_key IS NULL
           JOIN core.seasons s ON s.id = cs.season_id
           WHERE p.entity_type = 'competition' AND p.provider = 'pitchapi' AND p.provider_key = %s AND s.label = %s""",
        (key, sporting_season(season)),
    ).fetchone() is not None


def uncovered(conn, folder, season, edition):
    """[(day, home name, away name)] of the copy's matches (edition `edition`) that no match of PitchAPI's edition of the
    league in `season` covers: the same two clubs, either side at home, each resolved through merged_into, a day apart
    at most (FAILURE_MODES.md §45)."""
    return conn.execute(
        """SELECT c.match_date::text, c.home_team_name, c.away_team_name FROM core.matches c
           JOIN core.teams ch ON ch.id = c.home_team_id JOIN core.teams ca ON ca.id = c.away_team_id
           WHERE c.competition_season_id = %s AND NOT EXISTS (
             SELECT 1 FROM core.provider_ids p
             JOIN core.competition_seasons cs ON cs.competition_id = p.entity_id AND cs.cup_key IS NULL AND cs.archive_key IS NULL
             JOIN core.seasons s ON s.id = cs.season_id AND s.label = %s
             JOIN core.matches n ON n.competition_season_id = cs.id AND n.season_id = cs.season_id
             JOIN core.teams nh ON nh.id = n.home_team_id JOIN core.teams na ON na.id = n.away_team_id
             WHERE p.entity_type = 'competition' AND p.provider = 'pitchapi' AND p.provider_key = %s
               AND n.match_date BETWEEN c.match_date - 1 AND c.match_date + 1
               AND ((coalesce(nh.merged_into, nh.id), coalesce(na.merged_into, na.id))
                      = (coalesce(ch.merged_into, ch.id), coalesce(ca.merged_into, ca.id))
                 OR (coalesce(nh.merged_into, nh.id), coalesce(na.merged_into, na.id))
                      = (coalesce(ca.merged_into, ca.id), coalesce(ch.merged_into, ch.id))))
           ORDER BY c.match_date, c.id""",
        (edition, sporting_season(season), COVERED.get(folder)),
    ).fetchall()


def drop_copy(conn, folder, season):
    """Remove the edition of `folder` written for `season` before PitchAPI held its league (VI-21):
    its matches (their statistics go with them), rounds, the edition, and the competition with its
    id when it holds no other edition. Returns the matches removed.

    Only once PitchAPI's edition covers every match of the copy (uncovered): until then nothing goes, the
    reason is traced once while it stays the same and the next pass tries again (FAILURE_MODES.md §45)."""
    cup_key = f"open-matchday:{folder}:{season}"
    edition = conn.execute("SELECT id, competition_id FROM core.competition_seasons WHERE cup_key = %s", (cup_key,)).fetchone()
    if edition is None:
        return 0
    missing = uncovered(conn, folder, season, edition[0])
    if missing:
        total = conn.execute("SELECT count(*) FROM core.matches WHERE competition_season_id = %s", (edition[0],)).fetchone()[0]
        shown = ", ".join(f"{day} {home}–{away}" for day, home, away in missing[:5])
        failure_once(conn, "COPY_NOT_COVERED", f"{cup_key}: {len(missing)} of {total} match(es) without a native match: {shown}", edition[0])
        return 0
    if conn.execute("SELECT 1 FROM ops.identity_baseline").fetchone():
        failure_once(conn, "COPY_REVIEW_REQUIRED", "registered edition retained pending identity review", edition[0])
        return 0
    removed = [r[0] for r in conn.execute(
        "DELETE FROM core.matches WHERE competition_season_id = %s RETURNING id", (edition[0],))]
    conn.execute("DELETE FROM core.rounds WHERE competition_season_id = %s", (edition[0],))
    conn.execute("DELETE FROM core.competition_seasons WHERE id = %s", (edition[0],))
    if not conn.execute("SELECT 1 FROM core.competition_seasons WHERE competition_id = %s", (edition[1],)).fetchone():
        conn.execute("DELETE FROM core.provider_ids WHERE entity_type = 'competition' AND entity_id = %s", (edition[1],))
        conn.execute("DELETE FROM core.competitions WHERE id = %s", (edition[1],))
    conn.execute(
        "DELETE FROM core.provider_ids WHERE entity_type='match' AND provider='open_matchday' AND entity_id=ANY(%s)",
        (removed,),
    )
    return len(removed)


def prepare(conn, get, scope, now):
    """(the summary, [(league, folder, its files)], where the reading stopped), read with no transaction open and before any
    competition is written: some fifty competitions of two files. The files are (results, fixtures), the SourceError of a
    competition that cannot be read, or None for one not asked: the base does not need it, or the host had stopped answering
    (MAX_SILENT competitions in a row), and the next pass starts after the folder where this one stopped."""
    if scope != "europe":
        raise ValueError(scope)
    summary = get(RAW + "build_summary.json")
    if not isinstance(summary, dict) or not isinstance(summary.get("leagues"), list):
        raise SourceError("INVALID_RESPONSE")
    season, code = season_label(summary.get("season")), summary["season"]
    wanted = []
    for league in summary["leagues"]:
        folder = str(league.get("folder") or "").split("/")[-1]
        if not FOLDER.fullmatch(folder) or folder.split("_", 1)[0] not in EUROPE:
            continue
        if folder in REMOVED_FOLDERS:
            continue  # removed by the user (18 Nov 2026); what was written before goes with scope.purge
        wanted.append((league, folder))
    folders = [folder for _, folder in wanted]
    last = conn.execute("SELECT detail FROM ops.source_runs WHERE source='open_matchday' AND scope=%s AND error_code=%s",
                        (scope, PARTLY_READ)).fetchone()
    start = folders.index(last[0]) + 1 if last and last[0] in folders else 0
    files, silent, stopped = [None] * len(wanted), 0, None
    for i in (*range(start, len(wanted)), *range(start)):
        league, folder = wanted[i]
        if held(conn, folder, season):
            continue
        try:
            files[i], silent = read_files(get, league, code, folder), 0
        except SourceError as error:
            files[i], silent = error, silent + 1 if error.code in SILENT else 0
        if silent == MAX_SILENT:
            stopped = folder
            break
    return summary, [(*known, read) for known, read in zip(wanted, files)], stopped


def run(conn, get, scope, now, prepared=None):
    summary, leagues, stopped = prepared if prepared is not None else prepare(conn, get, scope, now)
    season = season_label(summary["season"])
    written = unmatched = 0
    for league, folder, files in leagues:
        if held(conn, folder, season):
            # PitchAPI holds this league this season: its copy would double its matches. One read
            # before (until 17 Nov 2026) is removed (the user's yes, VI-21).
            with conn.transaction():
                drop_copy(conn, folder, season)
            continue
        if files is None:
            continue  # not asked, or held when the files were read and no longer: the next pass reads it
        try:
            if isinstance(files, SourceError):
                raise files
            results, fixtures = files
            with conn.transaction():
                left = []
                written += save(conn, folder, league.get("league") or folder, season, results, fixtures, now,
                                declared_results=len(results), report=left)
                if left:
                    # Written, but for the pairs and fixtures it left as stored: the scope says which (§35).
                    cup_key = f"open-matchday:{folder}:{season}"
                    edition = conn.execute("SELECT id FROM core.competition_seasons WHERE cup_key = %s", (cup_key,)).fetchone()
                    for error_code, detail in left:
                        # Once while the state stays the same (§37, §36 m3): the hold is not traced at each read.
                        failure_once(conn, error_code, f"{cup_key}: {detail}", edition and edition[0])
                    unmatched += 1
        except SourceError as error:
            # This competition is not written now (its files unreadable, or not the complete snapshot that
            # keeps its results): its edition stays as it was; the others go on. The scope is ok all the same, so the
            # log says which folder is not.
            unmatched += 1
            print(f"source=open_matchday scope={scope} folder={folder} outcome=refused error={error.code}", flush=True)
            if error.detail is not None:
                cup_key = f"open-matchday:{folder}:{season}"
                edition = conn.execute("SELECT id FROM core.competition_seasons WHERE cup_key = %s", (cup_key,)).fetchone()
                failure(conn, error.code, f"{cup_key}: {error.detail}", edition and edition[0])
    conn.execute(
        """INSERT INTO core.source_revisions(source, name, url, license, revision, retrieved_at) VALUES ('open-matchday', 'open-matchday', %s, %s, %s, %s)
           ON CONFLICT (source) DO UPDATE SET revision=EXCLUDED.revision, retrieved_at=EXCLUDED.retrieved_at""",
        (SOURCE, "informational, non-commercial use with attribution", summary.get("generated_utc"), now),
    )
    return (written, unmatched) if stopped is None else (written, unmatched, SourceError(PARTLY_READ, stopped))
