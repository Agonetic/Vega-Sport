# Line-ups read until the match starts (23 December 2026, `claude/late-lineups`)

- Goal: a change made in the last hour before kick-off reaches the site.
- Decision: the last read is the one before kick-off, not an hour earlier.
- Checks: backend suite.
- Visible on the site: at the first read after the Deploy, within 15 minutes.

# Odds older than a day are left out (22 December 2026, `claude/old-odds`)

- Goal: no odds from last week next to a match of tonight.
- Decision: 24 hours after they were captured, odds are no longer returned.
- Checks: backend suite.
- Visible on the site: at the first read after the Deploy, within an hour.

# Search by full name (22 December 2026, `claude/full-name-search`)

- Goal: « Kylian Mbappé Lottin » finds the player.
- Decision: names are compared without accents (`services/fold.js`).
- Visible on the site: at once.
