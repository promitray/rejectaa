"""Professor profiles can belong to a ChemLabFlow account.

A ChemLabFlow owner id is namespaced and is not a row in ``users``. Documents and
analysis history already store an owner id with no foreign key. ``professor_profiles.user_id``
still required one, so saving a profile for a ChemLabFlow session failed. The per-account
unique indexes stay. Deleting a profile still deletes its snapshots.

revision: 0013
"""

from collections.abc import Sequence

from db.migration_helpers import APP_SCHEMA as S, run_sql

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    run_sql(
        [
            f"ALTER TABLE {S}.professor_profiles DROP CONSTRAINT IF EXISTS professor_profiles_user_id_fkey",
        ]
    )


def downgrade() -> None:
    run_sql(
        [
            f"""
            ALTER TABLE {S}.professor_profiles
                ADD CONSTRAINT professor_profiles_user_id_fkey
                FOREIGN KEY (user_id) REFERENCES {S}.users (id) ON DELETE CASCADE
            """,
        ]
    )
