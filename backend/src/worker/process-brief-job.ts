import { briefJobDataSchema } from "../domain/job.js";
import {
  findBriefById,
  markBriefCompleted,
  markBriefProcessing,
} from "../services/brief-repository.js";
import { analyzeBrief } from "../services/llm.js";
import { logger as defaultLogger, type Logger } from "../services/logger.js";

export interface ProcessBriefJobDeps {
  findBriefById: typeof findBriefById;
  markBriefProcessing: typeof markBriefProcessing;
  markBriefCompleted: typeof markBriefCompleted;
  analyzeBrief: typeof analyzeBrief;
  logger: Logger;
}

export const defaultProcessBriefJobDeps: ProcessBriefJobDeps = {
  findBriefById,
  markBriefProcessing,
  markBriefCompleted,
  analyzeBrief,
  logger: defaultLogger,
};

// Pure-ish orchestration of one job: validate the payload, load the brief,
// guard the PENDING -> PROCESSING -> COMPLETED transition, call the LLM.
// Depends only on injected functions so it can run in a unit test without a
// real Redis/Mongo/LLM behind it.
export async function processBriefJob(
  jobId: string | undefined,
  rawData: unknown,
  deps: ProcessBriefJobDeps = defaultProcessBriefJobDeps,
): Promise<void> {
  const data = briefJobDataSchema.parse(rawData);

  const document = await deps.findBriefById(data.briefId);
  if (!document) throw new Error(`Brief ${data.briefId} not found`);

  // A stalled/duplicate execution landing on an already-terminal brief is the
  // only case that should be skipped outright.
  if (document.status === "COMPLETED" || document.status === "FAILED") {
    deps.logger.info("job_skipped", {
      jobId,
      briefId: data.briefId,
      reason: `status_is_${document.status}`,
    });
    return;
  }

  if (document.status === "PENDING") {
    const started = await deps.markBriefProcessing(data.briefId);
    if (!started) {
      deps.logger.info("job_skipped", {
        jobId,
        briefId: data.briefId,
        reason: "concurrent_transition",
      });
      return;
    }
    deps.logger.info("status_transition", {
      jobId,
      briefId: data.briefId,
      from: "PENDING",
      to: "PROCESSING",
    });
  } else {
    // Already PROCESSING: this is BullMQ retrying the *same* job (same
    // jobId = briefId) after a transient failure on a previous attempt, not
    // a different job racing this one. It already owns the PROCESSING state
    // from attempt 1, so there is nothing to re-transition — just retry the
    // LLM call. Skipping here (as an earlier version of this guard did)
    // would silently swallow every retry and leave the brief stuck forever.
    deps.logger.info("job_retry_attempt", { jobId, briefId: data.briefId });
  }

  const llmStartedAt = Date.now();
  try {
    const result = await deps.analyzeBrief(document.brief);
    deps.logger.info("llm_completed", {
      jobId,
      briefId: data.briefId,
      llmDurationMs: Date.now() - llmStartedAt,
    });

    const completed = await deps.markBriefCompleted(data.briefId, result);
    if (completed) {
      deps.logger.info("status_transition", {
        jobId,
        briefId: data.briefId,
        from: "PROCESSING",
        to: "COMPLETED",
      });
    } else {
      deps.logger.error("status_transition_rejected", {
        jobId,
        briefId: data.briefId,
        attemptedTo: "COMPLETED",
      });
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    deps.logger.error("llm_failed", {
      jobId,
      briefId: data.briefId,
      llmDurationMs: Date.now() - llmStartedAt,
      error: message,
    });
    throw error instanceof Error ? error : new Error(message);
  }
}
