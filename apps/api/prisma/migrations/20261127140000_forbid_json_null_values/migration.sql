-- A JSON literal `null` is NOT SQL NULL, so it slipped past extracted_values_gap_xor_value:
-- a row could carry neither a value nor a gap reason (a silent null "value").
-- Forbid JSON null outright: a gap is always SQL NULL + gap_reason; a value is real JSON.
ALTER TABLE "extracted_values"
  ADD CONSTRAINT "extracted_values_no_json_null"
  CHECK (field_value IS NULL OR jsonb_typeof(field_value) <> 'null');

ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_no_json_null"
  CHECK (corrected_value IS NULL OR jsonb_typeof(corrected_value) <> 'null');
