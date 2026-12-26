"""Messages sent when a match changes: goal, red card, end."""
import hashlib
import hmac
import json


def signed(event: dict, key: bytes) -> dict:
    body = json.dumps(event, sort_keys=True, separators=(",", ":")).encode()
    return {"body": body.decode(), "signature": hmac.new(key, body, hashlib.sha256).hexdigest()}
