"""Which commit a Deploy put online, read from its record."""


def live_commit(record):
    return record["commit"] if record.get("status") == "succeeded" else None
