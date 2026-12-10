"""Professor profiles: research intelligence (about, interests, collaborations, impact, achievements, coverage).

``research_data`` holds the sections built by services.professors.research from ORCID and OpenAlex, each with its
sources. ``research_refreshed_at`` is when they were last built. Both are refreshed with the profile.

revision: 0012
"""

from collections.abc import Sequence

from db.migration_helpers import APP_SCHEMA as S, run_sql

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    run_sql(
        [
            f"""
            ALTER TABLE {S}.professor_profiles
                ADD COLUMN research_data jsonb
                    CHECK (research_data IS NULL OR octet_length(research_data::text) <= 1000000),
                ADD COLUMN research_refreshed_at timestamptz
            """,
        ]
    )


def downgrade() -> None:
    run_sql(
        [
            f"ALTER TABLE {S}.professor_profiles DROP COLUMN IF EXISTS research_refreshed_at, DROP COLUMN IF EXISTS research_data",
        ]
    )
