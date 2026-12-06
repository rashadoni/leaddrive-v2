-- «Зачем это поле»: the administrator's sentence about an own field (src/lib/custom-fields/own-fields.ts).
ALTER TABLE "custom_fields" ADD COLUMN "description" TEXT;
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_description_length_check"
  CHECK ("description" IS NULL OR char_length("description") <= 300);
