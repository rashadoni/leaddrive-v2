-- Steps of a pipeline stage and the ticks a deal keeps (src/lib/deals/stage-steps.ts).
-- Both default to empty: every stage and deal reads exactly as before.
ALTER TABLE "pipeline_stages" ADD COLUMN "steps" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_steps_shape_check"
  CHECK (jsonb_typeof("steps") = 'array' AND jsonb_array_length("steps") <= 8);

ALTER TABLE "deals" ADD COLUMN "stageStepTicks" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "deals" ADD CONSTRAINT "deals_stage_step_ticks_shape_check"
  CHECK (jsonb_typeof("stageStepTicks") = 'object');
