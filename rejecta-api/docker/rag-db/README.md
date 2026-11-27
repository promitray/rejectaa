# Local RAG database (Docker)

A local Postgres (with pgvector) for the evidence-ledger store: the cache of model answers, embeddings, and
each paper's chunk index. This Docker database is for development and testing. The app database
(`DATABASE_URL`) is never used for this, and `services/local_store.py` refuses a Supabase address unless
`RAG_ALLOW_SUPABASE` is on.

## Start

From `rejecta-api/`:

```bash
# once: a password for the local database (any value; this file is git-ignored)
echo "RAG_DB_PASSWORD=<choose one>" > docker/rag-db/.env

docker compose -f docker/rag-db/docker-compose.yml --env-file docker/rag-db/.env up -d
```

Then in `rejecta-api/.env`:

```
RAG_DATABASE_URL=postgresql://rejecta_rag:<the same password>@localhost:5433/rejecta_local
RAG_STORE=auto
```

The API (and `scripts/ledger_stage.py`) creates schema `rag` and its tables on first use.

## Check

```bash
python -m scripts.rag_db_check          # connects, lists the tables and row counts
docker exec -it rejecta-rag-db psql -U rejecta_rag -d rejecta_local -c "\dt rag.*"
```

## Deployed server: a separate Supabase project

Keep this off on a development machine.

1. Create a new Supabase project, only for RAG, in a region near the API server.
2. On the API server set `RAG_DATABASE_URL` to that project's Session pooler URL (without `?...`) and
   `RAG_ALLOW_SUPABASE=true`. A URL of the same project as `DATABASE_URL` or `MIGRATION_DATABASE_URL` is refused.
3. No migration is needed: the API creates schema `rag` and its tables on first use. Do not add `rag` to the
   project's exposed API schemas.
4. After one analysis, check the rows in `rag.kv`, `rag.embeddings` and `rag.paper_chunks`, and check the logs for
   `Local store (postgres) could not` and `RAG_DATABASE_URL`.

The connection uses TLS. Rows are deleted by age, on first use and then daily while the store is in use:
`rag.embeddings` and `rag.paper_chunks` after `RAG_RETENTION_DAYS` (30; 0 keeps them), `rag.kv` after
`LLM_RESPONSE_CACHE_DAYS`. The same applies to the Docker database.

The literature knowledge base (`services/literature`) still accepts only the local database.

## Stop / reset

```bash
docker compose -f docker/rag-db/docker-compose.yml --env-file docker/rag-db/.env down      # stop, keep data
docker compose -f docker/rag-db/docker-compose.yml --env-file docker/rag-db/.env down -v   # stop and delete all data
```

Port 5433 on 127.0.0.1 only, so it does not clash with a Postgres already on 5432 and is not reachable from
other machines.
