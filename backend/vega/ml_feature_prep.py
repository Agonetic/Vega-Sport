"""Read the frozen universe and dated, read-only canonical exports off RDS.

universe.json maps Sport competition IDs to {competition, universe}. The
experiment pins this mapping. fixtures/<season>-<match>-<revision>.json binds
the schedule hash to Opta team and fixture IDs. history/<through>.json is the
ordered array of completed Opta records. An independent calendar export supplies
calendar/<through>.json with history_content_sha256 over the entire ordered
history array (including []), and a trusted pins/<through>.json SHA-256 string
over that calendar. Mount pins separately from the history producer.
A non-null public_snapshot_sha256
requires the complete public/<through>.json replacement. All hashes are over
canonical JSON. No implicit empty dates, sorting or feed substitution.
"""

from collections import OrderedDict
from dataclasses import dataclass, field
import hashlib
import json
from pathlib import Path
from threading import RLock

from psycopg.rows import dict_row

from . import ml_ledger, ml_matchnet_inputs as schema, ml_matchnet_v51 as matchnet, ml_observations
from .ml_registry import compute_manifest_sha256 as digest, parse_sha256, parse_uuid
from .ml_runtime import require_service

MISSING_XI = ml_ledger.MISSING_CONFIRMED_XI_FALLBACK
SCOPE_SQL = """
    SELECT o.*, e.eligible_universe_sha256, e.incumbent_release_id, r.artifact_sha256,
           cs.competition_id AS mapped_competition, c.gender, c.is_international,
           clock_timestamp() AS db_now
    FROM ml_shadow.forecast_opportunities o
    JOIN ml_shadow.forecast_experiments e USING(experiment_id)
    JOIN ml_shadow.model_releases r ON r.release_id=e.incumbent_release_id
    JOIN ml_shadow.fixture_schedule_revisions s USING(season_id, match_id, schedule_revision)
    LEFT JOIN ml_shadow.input_competition_seasons cs
      ON cs.id=s.competition_season_id AND cs.season_id=o.season_id
    LEFT JOIN ml_shadow.input_competitions c ON c.id=cs.competition_id
    WHERE o.opportunity_id=%s AND o.opportunity_kind='primary'
"""


class Unavailable(ValueError):
    def __init__(self, reason, detail):
        super().__init__(f"{reason}: {detail}")
        self.reason = reason


class PreparedCache:
    """One bounded scheduler cache. Keys never cross experiments or revisions."""
    def __init__(self):
        self.lock = RLock()
        self.items = OrderedDict()
        self.cursors = {}

    def put(self, oid, token, prepared):
        self.items[oid] = token, prepared
        self.items.move_to_end(oid)
        # Production shares at most two immutable date exports between fixtures.
        while len(self.items) > 64:
            self.items.popitem(last=False)


@dataclass(frozen=True)
class Sources:
    root: Path
    cache: PreparedCache = field(default_factory=PreparedCache, compare=False)

    def fingerprint(self, scope, through):
        # Local test files can change under a running scheduler. Hash bytes,
        # never trust mtime or a producer-generated history pin in isolation.
        name = fixture_key(scope)
        keys = ["universe", "forecast-v4", f"fixtures/{name}", f"v4/{name}-{scope['horizon']}",
                *(f"{folder}/{through}" for folder in ("calendar","pins","history","public"))]
        hashes = []
        for key in keys:
            try:
                with (self.root/(key+".json")).open("rb") as f:
                    hashes.append(hashlib.file_digest(f, "sha256").digest())
            except FileNotFoundError:
                hashes.append(None)
        return tuple(hashes)

    def read(self, key):
        return json.loads((self.root / (key + ".json")).read_bytes())

    def universe(self, expected):
        mapping = self.read("universe")
        schema.require(isinstance(mapping, dict) and mapping and digest(mapping) == expected,
                       "Universe differs from the frozen experiment")
        for key, entry in mapping.items():
            schema.closed(entry, {"competition", "universe"})
            schema.require(str(int(key)) == key and int(key) > 0 and isinstance(entry["competition"], str)
                           and entry["competition"].strip() and entry["universe"] in (
                               "men", "women", "international_men", "international_women"), "Invalid universe")
        return mapping


class Documents:
    """Read-only documents from one dated PG projection and a sealed export."""
    universe = Sources.universe

    def __init__(self, documents, *, slot=None, saved=None):
        self.documents = documents
        self.slot = slot
        self.saved = saved

    def read(self, key):
        return self.documents[key]

    def fingerprint(self, scope, through):
        # A re-read of *identical* facts does not advance the cached evidence
        # clock. History bytes were checked against this immutable calendar.
        docs = {}
        for key, value in self.documents.items():
            if key.startswith("history/"):
                continue
            if key.startswith(("fixtures/", "v4/")):
                value = {k:v for k,v in value.items() if k != "available_at"}
            docs[key] = value
        return digest(docs)


@dataclass(frozen=True)
class Prepared:
    scope: dict
    schedule: dict
    payload: dict
    lineup: dict
    coverage: dict
    coverage_sha256: bytes
    identity: dict
    provenance: dict
    sources: object
    incumbent: dict = field(default_factory=dict)


def fixture_key(scope):
    return f"{scope['season_id']}-{scope['match_id']}-{scope['schedule_revision']}"


def universe_name(row):
    return ("international_" if row["is_international"] else "") + row["gender"]


def _schedule(conn, scope, cutoff):
    schedule = ml_observations.get_latest_schedule_as_of(
        conn, season_id=scope["season_id"], match_id=scope["match_id"], as_of=cutoff)
    if (not schedule or schedule["kickoff_precision"] != "exact" or schedule["status"] != "not_started"
            or schedule["schedule_revision"] != scope["schedule_revision"]
            or schedule["schedule_hash"] != scope["schedule_snapshot_sha256"]
            or schedule["scheduled_kickoff_at"] != scope["scheduled_kickoff_at"]
            or schedule["observed_at"] > cutoff or scope["mapped_competition"] != scope["competition_id"]
            or scope["universe"] != universe_name(scope)):
        raise Unavailable("INVALID_SCHEDULE", "Missing, changed or non-exact fixture")
    fields = ("competition_season_id", "status", "match_date", "scheduled_kickoff_at", "kickoff_precision",
              "home_team_id", "away_team_id")
    if ml_observations.compute_schedule_hash(**{k: schedule[k] for k in fields}) != schedule["schedule_hash"]:
        raise Unavailable("INVALID_SCHEDULE", "Fixture digest mismatch")
    return schedule


def _lineup(conn, scope, schedule, cutoff):
    info = ml_ledger.resolve_horizon_lineups(
        conn, horizon=scope["horizon"], season_id=scope["season_id"], match_id=scope["match_id"],
        home_team_id=schedule["home_team_id"], away_team_id=schedule["away_team_id"], deadline_at=cutoff)
    if scope["horizon"] == "J2":
        return info, {}
    xi = matchnet._opta_xi(conn, info, cutoff=cutoff)
    if not xi:
        raise Unavailable(MISSING_XI, info["missing_sources"] or "Invalid Opta source, squad mapping or positions")
    try:
        schema.require(schema._players(xi["h_starters"]).isdisjoint(schema._players(xi["a_starters"])),
                       "Overlapping XIs")
    except schema.MatchNetFiltrationError as exc:
        raise Unavailable(MISSING_XI, str(exc)) from exc
    return info, xi


def _fixture(conn, sources, scope, schedule, cutoff):
    mapping = sources.universe(scope["eligible_universe_sha256"])[str(scope["competition_id"])]
    schema.require(mapping["universe"] == scope["universe"], "Wrong eligible universe")
    source = sources.read("fixtures/" + fixture_key(scope))
    schema.closed(source, {"teams", "is_neutral", "opta_match_id", "schedule_sha256", "available_at"})
    schema._opta(source["opta_match_id"])
    schema.require(schema.timestamp(source["available_at"]) <= cutoff and
                   parse_sha256(source["schedule_sha256"]) == schedule["schedule_hash"], "Stale fixture export")
    teams = [schedule["home_team_id"], schedule["away_team_id"]]
    schema.closed(source["teams"], set(map(str, teams)))
    count = conn.execute("""SELECT count(*) FROM ml_shadow.input_teams
                            WHERE id=ANY(%s::integer[]) AND merged_into IS NULL AND gender=%s""",
                         (teams, scope["gender"])).fetchone()[0]
    schema.require(count == 2, "Unresolved canonical teams")
    home, away = (source["teams"][str(t)] for t in teams)
    fixture = dict(home_team_id=home, away_team_id=away, competition=mapping["competition"],
                   is_neutral=source["is_neutral"])
    schema._fixture(fixture)
    return fixture, source


def _inspect(conn, opportunity_id, sources, cutoff):
    """Build the exact released input at a single observation and availability cutoff."""
    require_service(conn, "inference")
    with conn.cursor(row_factory=dict_row) as cur:
        scope = cur.execute(SCOPE_SQL, (parse_uuid(opportunity_id),)).fetchone()
    if not scope:
        raise Unavailable("INVALID_SCHEDULE", "Unknown primary opportunity")
    now = schema.utc(scope["db_now"])
    deadline = schema.utc(scope["target_issue_at"])
    paired = cutoff is not None
    cutoff = min(now, deadline) if not paired else schema.utc(cutoff)
    if cutoff > min(now, deadline):
        raise Unavailable("DEADLINE_EXCEEDED", "Future or late evidence cutoff")
    schedule = _schedule(conn, scope, cutoff)
    if cutoff < min(now, deadline):
        _schedule(conn, scope, min(now, deadline))
    horizon = scope["horizon"]
    ko = schema.utc(scope["scheduled_kickoff_at"])
    through = schema.history_through(ko, horizon)
    lineup, xi = _lineup(conn, scope, schedule, cutoff)
    if horizon == "T60" and cutoff < min(now, deadline):
        current, _ = _lineup(conn, scope, schedule, min(now, deadline))
        if any(current[k] != lineup[k] for k in ("home_observation", "away_observation")):
            raise Unavailable(MISSING_XI, "XI changed after the paired cutoff")
    if hasattr(sources, "snapshot"):
        try:
            sources, captured = sources.snapshot(conn, scope, schedule, lineup, through, cutoff, paired=paired)
        except Unavailable:
            raise
        except (ValueError, KeyError, TypeError, IndexError) as exc:
            raise Unavailable("INVALID_FIXTURE",str(exc)) from exc
        if paired and captured != cutoff:
            raise Unavailable("INVALID_FIXTURE", "Preparation differs from the paired cutoff")
        if captured < cutoff or (cutoff == now and captured <= deadline):
            cutoff = captured
            # Recheck both the schedule and XI at the original or freshly captured clock.
            _schedule(conn, scope, cutoff)
            current, _ = _lineup(conn, scope, schedule, cutoff)
            # The player-rate projection belongs to the initial lineup. Never
            # pair it with an XI that raced the repeatable-read transaction.
            if any(current[k] != lineup[k] for k in ("home_xi_observation_id", "away_xi_observation_id")):
                raise Unavailable(MISSING_XI, "XI changed during export")
            lineup = current  # The lineup digest binds the final evidence cutoff.
    return scope, schedule, lineup, xi, ko, through, sources, cutoff


def ready(conn, opportunity_id, *, sources, cutoff=None):
    """Probe the current revisions and content pins before reusing a readiness result."""
    cache = sources.cache
    try:
        inspection = _inspect(conn, opportunity_id, sources, cutoff)
        scope, schedule, lineup, _, _, through, documents, latest = inspection
        token = (schedule["schedule_revision"], schedule["schedule_hash"], scope["artifact_sha256"],
                 scope["eligible_universe_sha256"], lineup["home_xi_observation_id"],
                 lineup["away_xi_observation_id"], documents.fingerprint(scope, through))
        with cache.lock:
            previous = cache.items.get(opportunity_id)
            if previous and previous[0] == token:
                original = schema.timestamp(previous[1].payload["latest"])
                if original <= latest and (cutoff is None or cutoff == original):
                    cache.items.move_to_end(opportunity_id)
                    return previous[1], True
        prepared = prepare(conn, opportunity_id, sources=sources, cutoff=cutoff, _inspection=inspection)
        if hasattr(sources, "persist"):
            sources.persist(prepared)
        with cache.lock:
            cache.put(opportunity_id, token, prepared)
        return prepared, False
    except Exception:
        with cache.lock:
            cache.items.pop(opportunity_id, None)
        raise


def prepare(conn, opportunity_id, *, sources, cutoff=None, _inspection=None):
    """Validate all evidence against its independent prefix and the exact opportunity."""
    scope, schedule, lineup, xi, ko, through, sources, cutoff = (
        _inspection or _inspect(conn, opportunity_id, sources, cutoff))
    horizon = scope["horizon"]
    reason = "INVALID_FIXTURE"
    try:
        fixture, identity = _fixture(conn, sources, scope, schedule, cutoff)
        asof = max(schedule[k] for k in ("observed_at", "received_at", "db_recorded_at"))
        reason = "INCOMPLETE_HISTORY"
        coverage = sources.read(f"calendar/{through}")
        pin = parse_sha256(sources.read(f"pins/{through}"))
        schema.require(digest(coverage) == pin and schema.timestamp(coverage["available_at"]).date() >= through,
                       "Unpinned or stale calendar")
        data = dict(match_id=str(scope["match_id"]), horizon=horizon, kickoff=ko.isoformat(),
                    fixture_asof=asof.isoformat(), latest=cutoff.isoformat(), fixture=fixture,
                    completed=sources.read(f"history/{through}"), history_through=through.isoformat(), **xi)
        schema.require(all(row["match"]["match_id"] != identity["opta_match_id"] for row in data["completed"]),
                       "Target Opta identity in history")
        if coverage["public_snapshot_sha256"] is not None:
            reason = "INVALID_PUBLIC_SNAPSHOT"
            data["public_snapshot"] = sources.read(f"public/{through}")
            schema._public_snapshot(data["public_snapshot"], cutoff, ko.date(), through)
            schema.require(digest(data["public_snapshot"]).hex() == coverage["public_snapshot_sha256"],
                           "Public snapshot pin mismatch")
        reason = "INCOMPLETE_HISTORY"
        schema.validate_matchnet_issue_input(data, coverage=coverage, expected_coverage_sha256=pin, issued_at=cutoff)
    except (OSError, ValueError, TypeError, KeyError, IndexError) as exc:
        raise Unavailable(reason, str(exc)) from exc
    return Prepared(scope, schedule, data, lineup, coverage, pin, identity,
                    matchnet._provenance(data, coverage), sources)
