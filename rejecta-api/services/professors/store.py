"""Saved professor profiles in Postgres. Every read and write is scoped to the owning account."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import asyncpg


class AlreadyFollowing(Exception):
    """The account already has a profile for this ORCID, Scholar id or OpenAlex author."""


class TooManyProfiles(Exception):
    """The account reached PROFESSOR_MAX_PER_ACCOUNT."""


@dataclass
class StoredProfile:
    id: uuid.UUID
    user_id: uuid.UUID
    typed_name: str
    university: str
    orcid: str | None
    scholar_id: str | None
    openalex_id: str | None
    identified_by: str
    name_check: str
    openalex_data: dict[str, Any] | None
    scholar_data: dict[str, Any] | None
    refreshed_at: datetime
    manual_refresh_at: datetime | None
    created_at: datetime
    research_data: dict[str, Any] | None = None
    research_refreshed_at: datetime | None = None


@dataclass
class Snapshot:
    taken_at: datetime | None = None  # set by the database when stored
    works_count: int | None = None
    cited_by_count: int | None = None
    h_index: int | None = None
    i10_index: int | None = None
    scholar_citations: int | None = None
    scholar_h_index: int | None = None
    scholar_i10_index: int | None = None
    work_ids: list[str] = field(default_factory=list)


_COLUMNS = """id, user_id, typed_name, university, orcid, scholar_id, openalex_id, identified_by, name_check,
              openalex_data, scholar_data, refreshed_at, manual_refresh_at, created_at,
              research_data, research_refreshed_at"""


def _json(value: Any) -> dict[str, Any] | None:
    if value is None:
        return None
    return json.loads(value) if isinstance(value, str) else dict(value)


def _dump(value: dict[str, Any] | None) -> str | None:
    return json.dumps(value) if value is not None else None


def _row(row: asyncpg.Record) -> StoredProfile:
    return StoredProfile(
        id=row["id"],
        user_id=row["user_id"],
        typed_name=row["typed_name"],
        university=row["university"],
        orcid=row["orcid"],
        scholar_id=row["scholar_id"],
        openalex_id=row["openalex_id"],
        identified_by=row["identified_by"],
        name_check=row["name_check"],
        openalex_data=_json(row["openalex_data"]),
        scholar_data=_json(row["scholar_data"]),
        refreshed_at=row["refreshed_at"],
        manual_refresh_at=row["manual_refresh_at"],
        created_at=row["created_at"],
        research_data=_json(row["research_data"]),
        research_refreshed_at=row["research_refreshed_at"],
    )


async def insert(
    conn: asyncpg.Connection,
    *,
    user_id: uuid.UUID,
    max_per_account: int,
    typed_name: str,
    university: str,
    orcid: str | None,
    scholar_id: str | None,
    openalex_id: str | None,
    identified_by: str,
    name_check: str,
    openalex_data: dict[str, Any] | None,
    scholar_data: dict[str, Any] | None,
) -> StoredProfile:
    """Insert within the account's limit. Raises AlreadyFollowing or TooManyProfiles."""
    async with conn.transaction():
        # Serialises concurrent creates by one account, so the limit cannot be overrun.
        await conn.execute("SELECT pg_advisory_xact_lock(hashtext('professor_profiles:' || $1::uuid::text))", user_id)
        count = await conn.fetchval("SELECT count(*) FROM professor_profiles WHERE user_id = $1", user_id)
        if count >= max_per_account:
            raise TooManyProfiles
        try:
            row = await conn.fetchrow(
                f"""
                INSERT INTO professor_profiles (user_id, typed_name, university, orcid, scholar_id, openalex_id,
                                                identified_by, name_check, openalex_data, scholar_data)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb)
                RETURNING {_COLUMNS}
                """,
                user_id, typed_name, university, orcid, scholar_id, openalex_id,
                identified_by, name_check, _dump(openalex_data), _dump(scholar_data),
            )
        except asyncpg.UniqueViolationError as exc:
            raise AlreadyFollowing from exc
    return _row(row)


async def get(conn: asyncpg.Connection, user_id: uuid.UUID, profile_id: uuid.UUID) -> StoredProfile | None:
    row = await conn.fetchrow(
        f"SELECT {_COLUMNS} FROM professor_profiles WHERE id = $1 AND user_id = $2", profile_id, user_id
    )
    return _row(row) if row else None


async def list_for_user(conn: asyncpg.Connection, user_id: uuid.UUID) -> list[StoredProfile]:
    rows = await conn.fetch(
        f"SELECT {_COLUMNS} FROM professor_profiles WHERE user_id = $1 ORDER BY created_at", user_id
    )
    return [_row(row) for row in rows]


async def delete(conn: asyncpg.Connection, user_id: uuid.UUID, profile_id: uuid.UUID) -> bool:
    result = await conn.execute("DELETE FROM professor_profiles WHERE id = $1 AND user_id = $2", profile_id, user_id)
    return result.endswith(" 1")


async def claim_manual_refresh(
    conn: asyncpg.Connection, user_id: uuid.UUID, profile_id: uuid.UUID, min_interval_seconds: float
) -> tuple[bool, datetime | None]:
    """Take today's "Refresh now" slot. Returns (claimed, the previous manual refresh time).

    Atomic, so two clicks at once cannot both refresh.
    """
    row = await conn.fetchrow(
        """
        WITH old AS (
            SELECT manual_refresh_at FROM professor_profiles WHERE id = $1 AND user_id = $2 FOR UPDATE
        )
        UPDATE professor_profiles p
           SET manual_refresh_at = now()
          FROM old
         WHERE p.id = $1 AND p.user_id = $2
           AND (old.manual_refresh_at IS NULL
                OR old.manual_refresh_at <= now() - make_interval(secs => $3::double precision))
        RETURNING old.manual_refresh_at AS previous
        """,
        profile_id, user_id, min_interval_seconds,
    )
    if row is None:
        return False, None
    return True, row["previous"]


async def release_manual_refresh(
    conn: asyncpg.Connection, profile_id: uuid.UUID, previous: datetime | None
) -> None:
    """Give the slot back when the refresh failed upstream."""
    await conn.execute("UPDATE professor_profiles SET manual_refresh_at = $2 WHERE id = $1", profile_id, previous)


async def save_refresh(
    conn: asyncpg.Connection,
    profile_id: uuid.UUID,
    *,
    openalex_id: str | None,
    openalex_data: dict[str, Any] | None,
    scholar_data: dict[str, Any] | None,
    snapshot: Snapshot,
) -> StoredProfile | None:
    """Store the new records and a snapshot of their figures, in one transaction."""
    async with conn.transaction():
        try:
            row = await _update_records(conn, profile_id, openalex_id, openalex_data, scholar_data)
        except asyncpg.UniqueViolationError as exc:
            raise AlreadyFollowing from exc
        if row is None:
            return None
        await add_snapshot(conn, profile_id, snapshot)
    return _row(row)


async def _update_records(
    conn: asyncpg.Connection,
    profile_id: uuid.UUID,
    openalex_id: str | None,
    openalex_data: dict[str, Any] | None,
    scholar_data: dict[str, Any] | None,
) -> asyncpg.Record | None:
    return await conn.fetchrow(
        f"""
        UPDATE professor_profiles
           SET openalex_id   = COALESCE($2, openalex_id),
               openalex_data = COALESCE($3::jsonb, openalex_data),
               scholar_data  = COALESCE($4::jsonb, scholar_data),
               refreshed_at  = now()
         WHERE id = $1
        RETURNING {_COLUMNS}
        """,
        profile_id, openalex_id, _dump(openalex_data), _dump(scholar_data),
    )


async def link_scholar(
    conn: asyncpg.Connection,
    profile_id: uuid.UUID,
    *,
    scholar_id: str,
    scholar_data: dict[str, Any] | None,
    snapshot: Snapshot,
) -> StoredProfile | None:
    """Add a Google Scholar id (and its record) to a profile that has none. ORCID profiles become "both"."""
    async with conn.transaction():
        try:
            row = await conn.fetchrow(
                f"""
                UPDATE professor_profiles
                   SET scholar_id    = $2,
                       scholar_data  = $3::jsonb,
                       identified_by = CASE WHEN identified_by = 'orcid' THEN 'both' ELSE identified_by END
                 WHERE id = $1 AND scholar_id IS NULL
                RETURNING {_COLUMNS}
                """,
                profile_id, scholar_id, _dump(scholar_data),
            )
        except asyncpg.UniqueViolationError as exc:
            raise AlreadyFollowing from exc
        if row is None:
            return None
        await add_snapshot(conn, profile_id, snapshot)
    return _row(row)


async def add_snapshot(conn: asyncpg.Connection, profile_id: uuid.UUID, snapshot: Snapshot) -> None:
    await conn.execute(
        """
        INSERT INTO professor_snapshots (profile_id, taken_at, works_count, cited_by_count, h_index, i10_index,
                                         scholar_citations, scholar_h_index, scholar_i10_index, work_ids)
        VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (profile_id, taken_at) DO NOTHING
        """,
        profile_id, snapshot.works_count, snapshot.cited_by_count, snapshot.h_index, snapshot.i10_index,
        snapshot.scholar_citations, snapshot.scholar_h_index, snapshot.scholar_i10_index, snapshot.work_ids[:2000],
    )


async def snapshots(conn: asyncpg.Connection, profile_id: uuid.UUID, limit: int = 60) -> list[Snapshot]:
    rows = await conn.fetch(
        """
        SELECT taken_at, works_count, cited_by_count, h_index, i10_index,
               scholar_citations, scholar_h_index, scholar_i10_index, work_ids
          FROM professor_snapshots WHERE profile_id = $1 ORDER BY taken_at DESC LIMIT $2
        """,
        profile_id, limit,
    )
    return [
        Snapshot(
            taken_at=r["taken_at"], works_count=r["works_count"], cited_by_count=r["cited_by_count"],
            h_index=r["h_index"], i10_index=r["i10_index"], scholar_citations=r["scholar_citations"],
            scholar_h_index=r["scholar_h_index"], scholar_i10_index=r["scholar_i10_index"],
            work_ids=list(r["work_ids"] or []),
        )
        for r in rows
    ]


# --- weekly refresh ---------------------------------------------------------------------------

REFRESH_LOCK_KEY = 727_011  # one refresher at a time across all API instances


async def try_refresh_lock(conn: asyncpg.Connection) -> bool:
    """A session lock: held while this connection does the batch, released by unlock or when it closes."""
    return bool(await conn.fetchval("SELECT pg_try_advisory_lock($1)", REFRESH_LOCK_KEY))


async def refresh_unlock(conn: asyncpg.Connection) -> None:
    await conn.execute("SELECT pg_advisory_unlock($1)", REFRESH_LOCK_KEY)


async def due_for_refresh(conn: asyncpg.Connection, older_than_seconds: float, limit: int) -> list[StoredProfile]:
    rows = await conn.fetch(
        f"""
        SELECT {_COLUMNS} FROM professor_profiles
         WHERE refreshed_at <= now() - make_interval(secs => $1::double precision)
         ORDER BY refreshed_at
         LIMIT $2
        """,
        older_than_seconds, limit,
    )
    return [_row(row) for row in rows]


async def postpone(conn: asyncpg.Connection, profile_id: uuid.UUID, refresh_every_seconds: float, retry_in_seconds: float) -> None:
    """After a failed update: try again in ``retry_in_seconds`` instead of at every run."""
    await conn.execute(
        """
        UPDATE professor_profiles
           SET refreshed_at = now() - make_interval(secs => ($2::double precision - $3::double precision))
         WHERE id = $1
        """,
        profile_id, refresh_every_seconds, retry_in_seconds,
    )


async def save_research(conn: asyncpg.Connection, profile_id: uuid.UUID, research: dict[str, Any]) -> StoredProfile | None:
    """Store the research sections (services.professors.research) built for a profile."""
    row = await conn.fetchrow(
        f"""
        UPDATE professor_profiles
           SET research_data = $2::jsonb, research_refreshed_at = now()
         WHERE id = $1
        RETURNING {_COLUMNS}
        """,
        profile_id, _dump(research),
    )
    return _row(row) if row else None
