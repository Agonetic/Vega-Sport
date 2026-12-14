-- vega:online
-- Publication and delivery are different clocks. The scheduler needs only
-- the delivery time of a known issue. No access to key IDs, MACs or secrets.
SET LOCAL lock_timeout = '3s';
GRANT SELECT (issue_id, mirrored_at) ON ml_shadow.forecast_receipt_mirrors TO vega_ml_writer;
