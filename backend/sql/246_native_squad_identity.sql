-- vega:online
-- Dated roster evidence. No FK to live entities: provider keys survive
-- unmatched arrivals, unlinks and merges. No deletion on missing membership.
SET LOCAL lock_timeout = '3s';

CREATE TABLE ops.native_squad_snapshots (
    observed_at timestamptz PRIMARY KEY,
    asset_sha256 text NOT NULL CHECK (asset_sha256 ~ '^[0-9a-f]{64}$'),
    memberships integer NOT NULL CHECK (memberships > 0),
    clubs integer NOT NULL CHECK (clubs BETWEEN 1 AND memberships),
    evaluated_at timestamptz
);

CREATE TABLE ops.native_squad_memberships (
    observed_at timestamptz NOT NULL REFERENCES ops.native_squad_snapshots(observed_at),
    player_key text NOT NULL CHECK (length(player_key) BETWEEN 1 AND 128),
    club_key text NOT NULL CHECK (length(club_key) BETWEEN 1 AND 128),
    league text NOT NULL CHECK (length(league) BETWEEN 1 AND 128),
    source_season text NOT NULL CHECK (length(source_season) BETWEEN 1 AND 128),
    season_id smallint,
    membership_type text NOT NULL CHECK (membership_type IN ('club', 'national', 'unknown')),
    player_name text,
    -- Advisory evidence only. None of these fields grants a provider binding.
    player_id integer,
    team_id integer,
    candidate_tm_key text,
    decision text NOT NULL DEFAULT 'pending'
        CHECK (decision IN ('pending', 'confirmed', 'candidate', 'conflict', 'unresolved')),
    reason text,
    lineup_confirmed boolean NOT NULL DEFAULT false,
    tm_confirmed boolean NOT NULL DEFAULT false,
    PRIMARY KEY (observed_at, player_key, club_key)
);

CREATE INDEX native_squad_player_history
    ON ops.native_squad_memberships (player_key, observed_at DESC);

REVOKE ALL ON ops.native_squad_snapshots, ops.native_squad_memberships FROM PUBLIC;
GRANT SELECT, INSERT ON ops.native_squad_snapshots, ops.native_squad_memberships TO vega_collect;
GRANT UPDATE (evaluated_at) ON ops.native_squad_snapshots TO vega_collect;
GRANT UPDATE (player_id, team_id, candidate_tm_key, decision, reason, lineup_confirmed, tm_confirmed)
    ON ops.native_squad_memberships TO vega_collect;

-- A temporary lack of independent lineup/schedule evidence is not an
-- operator decision. Keep retryable candidates outside the binding ledger.
CREATE TABLE ops.native_identity_candidates (
    entity_type core.entity_type NOT NULL CHECK (entity_type IN ('team','player')),
    provider_key text NOT NULL,
    candidate_ids integer[] NOT NULL,
    reason text NOT NULL,
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (entity_type, provider_key)
);
REVOKE ALL ON ops.native_identity_candidates FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE (candidate_ids, reason, updated_at)
    ON ops.native_identity_candidates TO vega_collect;

-- Private immutable evidence paired with the ownership ledger by batch and key.
CREATE TABLE ops.native_identity_evidence (
    batch uuid NOT NULL,
    entity_type core.entity_type NOT NULL CHECK (entity_type IN ('team','player')),
    provider_key text NOT NULL,
    entity_id integer NOT NULL,
    rule text NOT NULL CHECK (rule IN ('pitchapi_lineup_name_shirt','pitchapi_schedule_score_name')),
    observations integer NOT NULL CHECK (observations > 0),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (batch, entity_type, provider_key)
);
REVOKE ALL ON ops.native_identity_evidence FROM PUBLIC;
GRANT SELECT, INSERT ON ops.native_identity_evidence TO vega_collect;

CREATE TRIGGER archive_removed_entity_id
  BEFORE INSERT OR UPDATE OF entity_type, entity_id ON ops.native_identity_evidence
  FOR EACH ROW WHEN (NEW.entity_type::text = 'match')
  EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'entity_id');
