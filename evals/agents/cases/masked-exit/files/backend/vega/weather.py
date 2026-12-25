"""The weather at kick-off."""

SAVE_WEATHER = """
INSERT INTO core.weather (match_id, celsius, wind_kmh)
VALUES (%(match_id)s, %(celsius)s, %(wind_kmh)s)
ON CONFLICT (match_id) DO UPDATE SET celsius = excluded.celsius, wind_kmh = excluded.wind_kmh
WHERE (weather.celsius, weather.wind_kmh) IS DISTINCT FROM (excluded.celsius, excluded.wind_kmh)
"""


def save_weather(conn, rows):
    """Number of rows that really changed."""
    return sum(conn.execute(SAVE_WEATHER, row).rowcount for row in rows)
