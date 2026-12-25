-- 24 Dec 2026: what « My account » and a late renewal need to know of a subscription.
-- Failure modes: backend/account/FAILURE_MODES.md, S21 (section 3), K14 and K15 (section 14).
--
-- Additive and nullable: the code deployed before this file goes on writing its rows, and a row it wrote reads as
-- before (no margin, no amount, no change to come).
SET LOCAL lock_timeout = '3s';

ALTER TABLE account.subscriptions
  -- Access lasts until here when it is later than the period's end: a renewal Stripe has not told us yet does not
  -- close a plan that is being paid.
  ADD COLUMN access_until timestamptz,
  -- What is charged, in cents, and how often.
  ADD COLUMN billed_amount integer CHECK (billed_amount >= 0),
  ADD COLUMN billed_interval text CHECK (billed_interval IN ('month', 'year')),
  -- The plan it changes to at the end of the period, when the person asked for one.
  ADD COLUMN next_level smallint CHECK (next_level IN (2, 3)),
  ADD COLUMN next_amount integer CHECK (next_amount >= 0),
  ADD COLUMN next_interval text CHECK (next_interval IN ('month', 'year'));

-- 003's level, with that margin. `greatest` leaves nulls out.
CREATE OR REPLACE FUNCTION account.level_of(account text, at timestamptz DEFAULT now())
RETURNS smallint LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM account.accounts a WHERE a.account_id = account) THEN 0
    ELSE greatest(1, coalesce((
      SELECT max(s.level) FROM account.subscriptions s
      WHERE s.account_id = account AND s.status IN ('trialing', 'active', 'past_due') AND greatest(s.current_period_end, s.access_until) > at), 1),
      coalesce((SELECT g.level FROM account.grants g WHERE g.account_id = account), 1))
  END::smallint
$$;
