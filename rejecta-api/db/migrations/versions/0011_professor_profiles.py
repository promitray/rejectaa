"""Professor profiles: a saved, regularly refreshed publication record per researcher, owned by one account.

``professor_profiles`` is one researcher that an account follows (the professor themself, or a lab manager
following several). The researcher is identified by ORCID and/or Google Scholar id, or, when neither is
known, by an OpenAlex author the user picked from a list (``identified_by``). ``openalex_data`` and
``scholar_data`` hold the last fetched records (public scholarly data). ``refreshed_at`` is the last
successful update; ``manual_refresh_at`` the last "Refresh now", which is limited per day.

``professor_snapshots`` keeps a few figures from each update, so the dashboard can say what changed since
last week. Deleting a profile, or the account, deletes its snapshots.

revision: 0011
"""

from collections.abc import Sequence

from db.migration_helpers import APP_SCHEMA as S, run_sql, secure_table

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    run_sql(
        [
            f"""
            CREATE TABLE {S}.professor_profiles (
                id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                user_id           uuid NOT NULL REFERENCES {S}.users (id) ON DELETE CASCADE,
                typed_name        text NOT NULL CHECK (length(typed_name) BETWEEN 1 AND 200),
                university        text NOT NULL DEFAULT '' CHECK (length(university) <= 300),
                orcid             text CHECK (orcid IS NULL OR orcid ~ '^[0-9]{{4}}-[0-9]{{4}}-[0-9]{{4}}-[0-9]{{3}}[0-9X]$'),
                scholar_id        text CHECK (scholar_id IS NULL OR scholar_id ~ '^[A-Za-z0-9_-]{{12}}$'),
                openalex_id       text CHECK (openalex_id IS NULL OR openalex_id ~ '^A[0-9]{{1,20}}$'),
                identified_by     text NOT NULL CHECK (identified_by IN ('orcid', 'scholar', 'both', 'chosen')),
                name_check        text NOT NULL DEFAULT 'unknown' CHECK (name_check IN ('match', 'mismatch', 'unknown')),
                openalex_data     jsonb CHECK (openalex_data IS NULL OR octet_length(openalex_data::text) <= 2000000),
                scholar_data      jsonb CHECK (scholar_data IS NULL OR octet_length(scholar_data::text) <= 500000),
                refreshed_at      timestamptz NOT NULL DEFAULT now(),
                manual_refresh_at timestamptz,
                created_at        timestamptz NOT NULL DEFAULT now(),
                CHECK (orcid IS NOT NULL OR scholar_id IS NOT NULL OR openalex_id IS NOT NULL)
            )
            """,
            f"CREATE INDEX professor_profiles_user_idx ON {S}.professor_profiles (user_id, created_at)",
            f"CREATE INDEX professor_profiles_refreshed_idx ON {S}.professor_profiles (refreshed_at)",
            # One account follows a researcher once.
            f"CREATE UNIQUE INDEX professor_profiles_user_orcid_key ON {S}.professor_profiles (user_id, orcid) WHERE orcid IS NOT NULL",
            f"CREATE UNIQUE INDEX professor_profiles_user_scholar_key ON {S}.professor_profiles (user_id, scholar_id) WHERE scholar_id IS NOT NULL",
            f"CREATE UNIQUE INDEX professor_profiles_user_openalex_key ON {S}.professor_profiles (user_id, openalex_id) WHERE openalex_id IS NOT NULL",
            *secure_table("professor_profiles"),
            f"""
            CREATE TABLE {S}.professor_snapshots (
                profile_id        uuid NOT NULL REFERENCES {S}.professor_profiles (id) ON DELETE CASCADE,
                taken_at          timestamptz NOT NULL DEFAULT now(),
                works_count       integer CHECK (works_count >= 0),
                cited_by_count    integer CHECK (cited_by_count >= 0),
                h_index           integer CHECK (h_index >= 0),
                i10_index         integer CHECK (i10_index >= 0),
                scholar_citations integer CHECK (scholar_citations >= 0),
                scholar_h_index   integer CHECK (scholar_h_index >= 0),
                scholar_i10_index integer CHECK (scholar_i10_index >= 0),
                work_ids          text[] NOT NULL DEFAULT '{{}}' CHECK (cardinality(work_ids) <= 2000),
                PRIMARY KEY (profile_id, taken_at)
            )
            """,
            *secure_table("professor_snapshots"),
        ]
    )


def downgrade() -> None:
    run_sql(
        [
            f"DROP TABLE IF EXISTS {S}.professor_snapshots",
            f"DROP TABLE IF EXISTS {S}.professor_profiles",
        ]
    )
