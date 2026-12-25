"""Line-ups, from ninety minutes before kick-off until the match starts."""
from datetime import timedelta

EVERY = timedelta(minutes=15)
OPENS = timedelta(minutes=90)


def rows(lines, now):
    return [line for line in lines if line["kickoff"] - OPENS <= now < line["kickoff"]]
