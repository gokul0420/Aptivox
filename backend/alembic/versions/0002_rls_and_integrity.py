"""Row Level Security, auth.users link and the append-only integrity log trigger.

Revision ID: 0002_rls_and_integrity
Revises: 0001_schema
Create Date: 2026-11-27
"""
from alembic import op

revision = "0002_rls_and_integrity"
down_revision = "0001_schema"
branch_labels = None
depends_on = None

TABLES = [
    "profiles",
    "challenges",
    "test_cases",
    "bug_mutations",
    "assignments",
    "test_sessions",
    "prompts",
    "code_revisions",
    "test_runs",
    "proctor_events",
    "recordings",
    "integrity_log",
    "scorecards",
    "score_overrides",
    "idempotency_keys",
]

OWN_SESSION = "exists (select 1 from public.test_sessions s where s.id = session_id and (s.candidate_id = auth.uid() or public.is_staff()))"

POLICIES = {
    "profiles": "id = auth.uid() or public.is_staff()",
    "challenges": "public.is_staff() or exists (select 1 from public.assignments a where a.challenge_id = challenges.id and a.candidate_id = auth.uid())",
    "test_cases": "public.is_staff() or (visibility = 'public' and exists (select 1 from public.assignments a where a.challenge_id = test_cases.challenge_id and a.candidate_id = auth.uid()))",
    "bug_mutations": "public.is_staff()",
    "assignments": "candidate_id = auth.uid() or public.is_staff()",
    "test_sessions": "candidate_id = auth.uid() or public.is_staff()",
    "prompts": OWN_SESSION,
    "code_revisions": OWN_SESSION,
    "test_runs": OWN_SESSION,
    "proctor_events": "public.is_staff()",
    "recordings": "public.is_staff()",
    "integrity_log": "public.is_staff()",
    "scorecards": OWN_SESSION,
    "score_overrides": "public.is_staff()",
}


def upgrade() -> None:
    op.execute(
        """
        create or replace function public.integrity_log_immutable() returns trigger
        language plpgsql as $f$
        begin
          raise exception 'integrity_log is append-only';
        end
        $f$;
        """
    )
    op.execute("drop trigger if exists trg_integrity_log_immutable on public.integrity_log")
    op.execute(
        "create trigger trg_integrity_log_immutable before update or delete on public.integrity_log "
        "for each row execute function public.integrity_log_immutable()"
    )

    statements = [
        "if not exists (select 1 from pg_constraint where conname = 'profiles_id_auth_fkey') then "
        "alter table public.profiles add constraint profiles_id_auth_fkey foreign key (id) references auth.users(id) on delete cascade; "
        "end if;",
        "create or replace function public.is_staff() returns boolean language sql stable security definer set search_path = public as "
        "$s$ select coalesce((select role in ('admin','reviewer') and active from public.profiles where id = auth.uid()), false) $s$;",
    ]
    for table in TABLES:
        statements.append(f"alter table public.{table} enable row level security;")
    for table, using in POLICIES.items():
        statements.append(f"drop policy if exists {table}_read on public.{table};")
        statements.append(f"create policy {table}_read on public.{table} for select to authenticated using ({using});")

    body = "\n    ".join(statements)
    # Supabase-only objects (auth schema) are skipped on plain Postgres so local databases still migrate.
    op.execute(
        f"""
        do $do$
        begin
          if exists (select 1 from pg_namespace where nspname = 'auth') then
            {body}
          end if;
        end
        $do$;
        """
    )


def downgrade() -> None:
    op.execute("drop trigger if exists trg_integrity_log_immutable on public.integrity_log")
    op.execute("drop function if exists public.integrity_log_immutable()")
    for table in POLICIES:
        op.execute(f"drop policy if exists {table}_read on public.{table}")
    for table in TABLES:
        op.execute(f"alter table public.{table} disable row level security")
    op.execute("alter table public.profiles drop constraint if exists profiles_id_auth_fkey")
    op.execute("drop function if exists public.is_staff()")
