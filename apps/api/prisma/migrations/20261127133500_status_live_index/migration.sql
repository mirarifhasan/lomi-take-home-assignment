-- Replace the in-flight partial index with a `deleted_at IS NULL` one.
-- Postgres normalizes `status IN (...)` to `status = ANY (ARRAY[...])`; Prisma compares the raw
-- predicate text, so the IN-list version would be reported as drift on every `migrate dev`.
DROP INDEX "document_versions_in_flight_idx";

CREATE INDEX "document_versions_status_live_idx" ON "document_versions"("status") WHERE (deleted_at IS NULL);
