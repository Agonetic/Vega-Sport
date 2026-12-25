-- 25 Dec 2026: what the assistant and the MCP server need to know of an account: how much it asked, and the personal
-- keys it gave to its own tools. Failure modes: backend/account/FAILURE_MODES.md, section 15.
--
-- No question, no answer and no address is kept: counts only. Every row goes with the account (cascade).
SET LOCAL lock_timeout = '3s';

-- One row per account and day (UTC). `trials`: those of the day's questions asked on a free account's trial.
-- `refunds`: the questions given back though the model had read something, which we pay for.
CREATE TABLE account.assistant_usage (
  account_id text NOT NULL REFERENCES account.accounts ON DELETE CASCADE,
  day date NOT NULL,
  questions integer NOT NULL DEFAULT 0 CHECK (questions >= 0),
  trials integer NOT NULL DEFAULT 0 CHECK (trials >= 0 AND trials <= questions),
  refunds integer NOT NULL DEFAULT 0 CHECK (refunds >= 0),
  input_tokens bigint NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  cached_tokens bigint NOT NULL DEFAULT 0 CHECK (cached_tokens >= 0),
  output_tokens bigint NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  PRIMARY KEY (account_id, day)
);
-- The day's trials of every account together (dashboard/shared/assistant-plans.js, TRIALS_PER_DAY).
CREATE INDEX assistant_usage_trials ON account.assistant_usage (day) WHERE trials = questions;

-- A personal key of the MCP server: its name in the text the person holds, and the SHA-256 of its secret half.
-- The secret itself (32 random bytes) is shown once and never written anywhere.
CREATE TABLE account.mcp_keys (
  key_id text PRIMARY KEY CHECK (key_id ~ '^[a-f0-9]{12}$'),
  account_id text NOT NULL REFERENCES account.accounts ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  secret_hash text NOT NULL CHECK (secret_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_on date
);
CREATE INDEX mcp_keys_account ON account.mcp_keys (account_id);

-- Tool calls of the MCP server per account and hour (UTC), whatever the key.
CREATE TABLE account.mcp_usage (
  account_id text NOT NULL REFERENCES account.accounts ON DELETE CASCADE,
  hour timestamptz NOT NULL,
  calls integer NOT NULL DEFAULT 0 CHECK (calls >= 0),
  PRIMARY KEY (account_id, hour)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON account.assistant_usage, account.mcp_keys, account.mcp_usage TO vega_account;
