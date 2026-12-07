"""The weekly update of professor profiles, run in the background by the API.

Every RUN_INTERVAL_SECONDS the API looks for profiles last updated PROFESSOR_REFRESH_DAYS ago or more and
updates up to BATCH_SIZE of them, one after another (gently: OpenAlex and SerpApi limit request rates). With
several API instances (Railway replicas) only one runs a batch at a time: it holds a Postgres advisory lock,
and the others skip that run. A profile that fails is tried again RETRY_AFTER_SECONDS later, not every run.

Each Google Scholar profile costs one SerpApi search per update; see PROFESSOR_REFRESH_DAYS.
"""

from __future__ import annotations

import asyncio
import logging

import asyncpg

from config import settings
from db.pool import get_pool
from services.professors import service, store

logger = logging.getLogger("rejecta.professors.weekly")

RUN_INTERVAL_SECONDS = 3600.0
FIRST_RUN_DELAY_SECONDS = 120.0  # let the API finish starting
BATCH_SIZE = 25
PAUSE_BETWEEN_PROFILES_SECONDS = 2.0
RETRY_AFTER_SECONDS = 86_400.0


def refresh_every_seconds() -> float:
    return max(1, settings.PROFESSOR_REFRESH_DAYS) * 86_400.0


async def run_once(pause: float = PAUSE_BETWEEN_PROFILES_SECONDS) -> int | None:
    """Update the profiles that are due. Returns how many were updated, or None if another instance is running."""
    pool = get_pool()
    async with pool.acquire() as lock_conn:
        if not await store.try_refresh_lock(lock_conn):
            logger.info("professor refresh skipped: another instance holds the lock")
            return None
        try:
            due = await store.due_for_refresh(lock_conn, refresh_every_seconds(), BATCH_SIZE)
            updated = 0
            for index, row in enumerate(due):
                if index and pause:
                    await asyncio.sleep(pause)
                try:
                    result, _warnings = await service.refresh_row(row)
                except service.ProfessorError as exc:
                    logger.warning("professor refresh id=%s failed: %s", row.id, exc.code)
                    async with pool.acquire() as conn:
                        await store.postpone(conn, row.id, refresh_every_seconds(), RETRY_AFTER_SECONDS)
                    continue
                if result is not None:
                    updated += 1
            if due:
                logger.info("professor refresh: %s of %s profiles updated", updated, len(due))
            return updated
        finally:
            await store.refresh_unlock(lock_conn)


async def loop_forever() -> None:
    await asyncio.sleep(FIRST_RUN_DELAY_SECONDS)
    while True:
        try:
            if settings.PROFESSOR_REFRESH_ENABLED:
                await run_once()
        except asyncio.CancelledError:
            raise
        except asyncpg.UndefinedTableError:
            logger.warning("professor refresh skipped: tables are missing, run 'alembic upgrade head' on this database")
        except Exception:  # noqa: BLE001 - the next run tries again
            logger.warning("professor refresh run failed", exc_info=True)
        await asyncio.sleep(RUN_INTERVAL_SECONDS)
