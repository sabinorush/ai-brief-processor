import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { loadEnv } from "../config/env.js";
import type { BriefJobData } from "../domain/job.js";

const env = loadEnv();

export const redisConnection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

export const briefsQueue = new Queue<BriefJobData, void, "process-brief">("briefs", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2_000 },
  },
});

export async function closeQueue(): Promise<void> {
  await briefsQueue.close();
  await redisConnection.quit();
}

const ENQUEUE_TIMEOUT_MS = 5_000;

// ioredis (configured with maxRetriesPerRequest: null, as BullMQ recommends
// for workers) keeps retrying a dropped connection instead of rejecting, so
// a raw briefsQueue.add()/getJob() can hang far longer than an HTTP request
// should wait. Bounding it here is what actually makes callers' compensation
// paths (mark the brief FAILED instead of leaving it PENDING) fire within a
// reasonable time instead of hanging indefinitely.
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

// Callers only need to know "this either enqueues the job or throws" — they
// never see BullMQ, jobId, or the timeout workaround above.
export async function enqueueBriefProcessing(briefId: string): Promise<void> {
  await withTimeout(
    briefsQueue.add("process-brief", { briefId }, { jobId: briefId }),
    ENQUEUE_TIMEOUT_MS,
    "Timed out enqueueing brief processing job",
  );
}

export async function requeueBriefForRetry(briefId: string): Promise<void> {
  await withTimeout(
    (async () => {
      const previousJob = await briefsQueue.getJob(briefId);
      if (previousJob) await previousJob.remove();
      await briefsQueue.add("process-brief", { briefId }, { jobId: briefId });
    })(),
    ENQUEUE_TIMEOUT_MS,
    "Timed out enqueueing brief retry job",
  );
}
