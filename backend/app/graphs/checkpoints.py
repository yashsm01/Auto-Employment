"""The LangGraph Postgres saver, with an allowlist of the state types it may rebuild."""

from collections.abc import Iterator
from contextlib import contextmanager

import psycopg
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from psycopg.rows import dict_row

# (module, class) of every Pydantic type that ResumeState holds. The saver only
# rebuilds these from a checkpoint; anything else comes back as a plain dict.
STATE_TYPES: list[tuple[str, str]] = [
    ("app.schemas.job", "JobDraft"),
    ("app.schemas.tailoring", "ContactDetails"),
    ("app.schemas.tailoring", "BaseSections"),
    ("app.schemas.tailoring", "TailoredResume"),
]


@contextmanager
def open_saver(database_url: str) -> Iterator[PostgresSaver]:
    # Autocommit with prepared statements off, for Supabase's pooler (see app.db.client).
    conn = psycopg.connect(
        database_url, autocommit=True, prepare_threshold=None, row_factory=dict_row
    )
    try:
        yield PostgresSaver(conn, serde=JsonPlusSerializer(allowed_msgpack_modules=STATE_TYPES))
    finally:
        conn.close()
