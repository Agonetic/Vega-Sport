"""Shared service boundaries for the shadow CLI processes."""

import os

import psycopg

from . import ml_archive


def require_service(conn, service):
    """Refuse owner sessions, SET ROLE and accidental cross-service wiring."""
    if not conn.autocommit or conn.info.transaction_status:
        raise PermissionError("An idle, autocommit service connection is required")
    login = "vega_v2_ml_" + service
    group = "vega_ml_" + service
    row = conn.execute("""
        SELECT session_user, current_user, pg_has_role(current_user, %s, 'USAGE'),
               NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
               AND NOT EXISTS (SELECT FROM pg_auth_members m
                               WHERE m.member=r.oid AND m.roleid<>%s::regrole)
        FROM pg_roles r WHERE rolname=current_user
    """, (group, group)).fetchone()
    if row != (login, login, True, True):
        raise PermissionError(f"Expected isolated {login} session")


def connect(service):
    return psycopg.connect(os.environ[f"V2_ML_{service.upper()}_DATABASE_URL"], autocommit=True,
                           connect_timeout=5, options="-c timezone=UTC")


def archive(directory, *, evaluator=False):
    # The evaluator attestation key is independent of the SQL receipt key.
    prefix = "V2_ML_EVALUATOR" if evaluator else "V2_ML_RECEIPT"
    auth = dict(key_id=os.environ[prefix + "_KEY_ID"], secret=bytes.fromhex(os.environ[prefix + "_KEY_HEX"]))
    if directory:
        return ml_archive.LocalReceiptArchive(directory, **auth)
    return ml_archive.S3ReceiptArchive(os.environ["V2_ML_ARCHIVE_BUCKET"], **auth)
