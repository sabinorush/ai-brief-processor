import "dotenv/config";
import { Worker } from "bullmq";
import { loadEnv } from "../config/env.js";
import { briefJobDataSchema, type BriefJobData } from "../domain/job.js";
import { markBriefFailed } from "../services/brief-repository.js";
import { closeMongo, connectMongo } from "../services/mongo.js";
import { logger } from "../services/logger.js";
import { briefsQueue, redisConnection } from "../services/queue.js";
import { processBriefJob } from "./process-brief-job.js";

const env = loadEnv();

let worker: Worker<BriefJobData> | undefined;

async function main(): Promise<void> {
  await connectMongo(env.MONGODB_URI);

  worker = new Worker<BriefJobData>("briefs", (job) => processBriefJob(job.id, job.data), {
    connection: redisConnection,
    lockDuration: 30_000,
    maxStalledCount: 2,
  });

  worker.on("completed", (job) => {
    logger.info("job_completed", { jobId: job.id, briefId: job.data.briefId });
  });

  worker.on("failed", async (job, error) => {
    const maxAttempts = job?.opts.attempts ?? 1;
    const attemptsMade = job?.attemptsMade ?? 0;
    const exhausted = Boolean(job && attemptsMade >= maxAttempts);
    // The job payload is only trusted after re-validating it here too — a
    // "failed" listener can in principle fire for a job whose data never
    // matched the shape processBriefJob expects.
    const payload = job ? briefJobDataSchema.safeParse(job.data) : undefined;

    logger.error("job_failed", {
      jobId: job?.id,
      briefId: payload?.success ? payload.data.briefId : undefined,
      attemptsMade,
      maxAttempts,
      exhausted,
      error: error.message,
    });

    if (!job || !exhausted) return;
    if (!payload?.success) {
      logger.error("job_failed_invalid_payload", { jobId: job.id });
      return;
    }

    try {
      const marked = await markBriefFailed(payload.data.briefId, error.message);
      if (marked) {
        logger.info("status_transition", {
          jobId: job.id,
          briefId: payload.data.briefId,
          from: "PROCESSING",
          to: "FAILED",
        });
      } else {
        logger.error("status_transition_rejected", {
          jobId: job.id,
          briefId: payload.data.briefId,
          attemptedTo: "FAILED",
        });
      }
    } catch (persistenceError: unknown) {
      logger.error("failed_status_update_error", {
        jobId: job.id,
        briefId: payload.data.briefId,
        error:
          persistenceError instanceof Error ? persistenceError.message : String(persistenceError),
      });
    }
  });

  worker.on("stalled", (jobId, previousState) => {
    logger.error("job_stalled", { jobId, previousState });
  });

  worker.on("error", (error) => {
    logger.error("worker_error", { error: error.message });
  });

  logger.info("worker_started", { queue: "briefs" });
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("worker_stopping", { signal });
  await worker?.close();
  await briefsQueue.close();
  await redisConnection.quit();
  await closeMongo();
}

main().catch(async (error: unknown) => {
  logger.error("worker_start_failed", {
    error: error instanceof Error ? error.message : String(error),
  });
  await briefsQueue.close();
  await redisConnection.quit();
  await closeMongo();
  process.exit(1);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    shutdown(signal)
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        logger.error("worker_shutdown_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        process.exit(1);
      });
  });
}
