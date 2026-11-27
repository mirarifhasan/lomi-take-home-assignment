-- CreateEnum
CREATE TYPE "document_type" AS ENUM ('invoice', 'lease', 'market_report');

-- CreateEnum
CREATE TYPE "version_status" AS ENUM ('queued', 'extracting', 'extracted', 'failed', 'superseded');

-- CreateEnum
CREATE TYPE "attempt_stage" AS ENUM ('parse', 'llm');

-- CreateEnum
CREATE TYPE "attempt_status" AS ENUM ('queued', 'running', 'succeeded', 'failed', 'abandoned', 'cancelled');

-- CreateEnum
CREATE TYPE "review_status" AS ENUM ('pending', 'approved', 'corrected', 'carried_over');

-- CreateEnum
CREATE TYPE "review_action" AS ENUM ('approve', 'correct');

-- CreateEnum
CREATE TYPE "review_source_type" AS ENUM ('human', 'carry_over');

-- CreateEnum
CREATE TYPE "change_kind" AS ENUM ('initial', 'unchanged', 'changed', 'added');

-- CreateEnum
CREATE TYPE "gap_reason" AS ENUM ('not_found', 'evidence_not_verbatim', 'value_not_in_evidence', 'invalid_format', 'model_omitted');

-- CreateTable
CREATE TABLE "documents" (
    "id" TEXT NOT NULL,
    "type" "document_type" NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_versions" (
    "id" UUID NOT NULL,
    "document_id" TEXT NOT NULL,
    "version_no" INTEGER NOT NULL,
    "status" "version_status" NOT NULL DEFAULT 'queued',
    "file_path" TEXT NOT NULL,
    "text_path" TEXT,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extraction_attempts" (
    "id" UUID NOT NULL,
    "document_id" TEXT NOT NULL,
    "version_id" UUID NOT NULL,
    "stage" "attempt_stage" NOT NULL,
    "status" "attempt_status" NOT NULL DEFAULT 'queued',
    "prompt" JSONB,
    "response" JSONB,
    "error" JSONB,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "extraction_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extracted_values" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "field_key" TEXT NOT NULL,
    "field_type" TEXT NOT NULL,
    "field_value" JSONB,
    "evidence_text" TEXT,
    "evidence_start" INTEGER,
    "evidence_end" INTEGER,
    "gap_reason" "gap_reason",
    "gap_detail" TEXT,
    "change_kind" "change_kind" NOT NULL DEFAULT 'initial',
    "previous_value_id" UUID,
    "review_status" "review_status" NOT NULL DEFAULT 'pending',
    "current_review_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "extracted_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "value_id" UUID NOT NULL,
    "action" "review_action" NOT NULL,
    "corrected_value" JSONB,
    "note" TEXT,
    "review_source_type" "review_source_type" NOT NULL,
    "review_source_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "document_versions_in_flight_idx" ON "document_versions"("status") WHERE (status IN ('queued', 'extracting') AND deleted_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_document_id_version_no_key" ON "document_versions"("document_id", "version_no");

-- CreateIndex
CREATE INDEX "extraction_attempts_version_id_created_at_idx" ON "extraction_attempts"("version_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "extracted_values_current_review_id_key" ON "extracted_values"("current_review_id");

-- CreateIndex
CREATE INDEX "extracted_values_version_id_review_status_idx" ON "extracted_values"("version_id", "review_status");

-- CreateIndex
CREATE UNIQUE INDEX "extracted_values_version_field_key" ON "extracted_values"("version_id", "field_key") WHERE (deleted_at IS NULL);

-- CreateIndex
CREATE INDEX "reviews_value_id_created_at_idx" ON "reviews"("value_id", "created_at");

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_attempts" ADD CONSTRAINT "extraction_attempts_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_attempts" ADD CONSTRAINT "extraction_attempts_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "extraction_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_previous_value_id_fkey" FOREIGN KEY ("previous_value_id") REFERENCES "extracted_values"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_current_review_id_fkey" FOREIGN KEY ("current_review_id") REFERENCES "reviews"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_value_id_fkey" FOREIGN KEY ("value_id") REFERENCES "extracted_values"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Integrity rules Prisma cannot express (hand-written; Prisma never drops CHECKs).
-- NOTE: write SQL NULL via Prisma.DbNull, not Prisma.JsonNull (a JSON 'null' is NOT NULL).
-- ---------------------------------------------------------------------------

-- A gap has no value and a reason; a value has no gap reason.
ALTER TABLE "extracted_values"
  ADD CONSTRAINT "extracted_values_gap_xor_value"
  CHECK ((field_value IS NULL) = (gap_reason IS NOT NULL));

-- A correction carries a corrected value; an approval does not.
ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_corrected_value_iff_correct"
  CHECK ((action = 'correct') = (corrected_value IS NOT NULL));

-- A carried-over review must point at the human review it copies.
ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_carry_over_has_source"
  CHECK (review_source_type = 'human' OR review_source_id IS NOT NULL);
