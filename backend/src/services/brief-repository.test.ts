// Integration tests: these exercise the real MongoDB query semantics behind
// the status-transition guard (matchedCount, the $in filter) instead of a
// hand-rolled fake, which is what actually matters for BE-01's guarantee.
// Precondition: a local MongoDB reachable at TEST_MONGODB_URI (defaults to
// the same instance docker-compose brings up, using a separate database).
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { BriefResult } from "@brief-processor/contracts";
import {
  createBrief,
  findBriefById,
  isValidBriefId,
  markBriefCompleted,
  markBriefFailed,
  markBriefProcessing,
  resetBriefForRetry,
} from "./brief-repository.js";
import { closeMongo, connectMongo, getMongoDatabase } from "./mongo.js";

const TEST_MONGODB_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://localhost:27017/brief_processor_test";

const fakeResult: BriefResult = {
  summary: "s",
  objective: "o",
  targetAudience: "t",
  themes: ["a"],
  suggestedActions: ["b"],
  risks: [],
};

async function createBriefId(): Promise<string> {
  const brief = await createBrief({ title: "t", brief: "b" });
  return brief._id.toHexString();
}

beforeAll(async () => {
  await connectMongo(TEST_MONGODB_URI);
});

afterEach(async () => {
  await getMongoDatabase().collection("briefs").deleteMany({});
});

afterAll(async () => {
  await closeMongo();
});

describe("id validation", () => {
  it("rejects a malformed brief id without touching Mongo", () => {
    expect(isValidBriefId("not-an-object-id")).toBe(false);
    expect(isValidBriefId("6a8f8ca3d3a7ad53e9801b6e")).toBe(true);
  });

  it("treats a malformed id as not-found rather than throwing", async () => {
    await expect(findBriefById("not-an-object-id")).resolves.toBeNull();
    await expect(markBriefProcessing("not-an-object-id")).resolves.toBe(false);
  });
});

describe("guarded status transitions", () => {
  it("moves PENDING -> PROCESSING", async () => {
    const id = await createBriefId();

    await expect(markBriefProcessing(id)).resolves.toBe(true);
  });

  it("refuses a second PENDING -> PROCESSING transition once already PROCESSING", async () => {
    const id = await createBriefId();
    await markBriefProcessing(id);

    await expect(markBriefProcessing(id)).resolves.toBe(false);
  });

  it("refuses to complete a brief that never entered PROCESSING", async () => {
    const id = await createBriefId();

    await expect(markBriefCompleted(id, fakeResult)).resolves.toBe(false);
  });

  it("does not let a stale/duplicate worker overwrite an already-COMPLETED brief", async () => {
    const id = await createBriefId();
    await markBriefProcessing(id);
    await markBriefCompleted(id, fakeResult);

    const staleAttempt = await markBriefCompleted(id, {
      ...fakeResult,
      summary: "resultado de uma tentativa atrasada — não deveria persistir",
    });

    expect(staleAttempt).toBe(false);
  });

  it("allows PENDING -> FAILED (the enqueue-compensation path)", async () => {
    const id = await createBriefId();

    await expect(markBriefFailed(id, "fila indisponível")).resolves.toBe(true);
  });

  it("allows PROCESSING -> FAILED after the LLM call fails", async () => {
    const id = await createBriefId();
    await markBriefProcessing(id);

    await expect(markBriefFailed(id, "LLM indisponível")).resolves.toBe(true);
  });
});

describe("resetBriefForRetry", () => {
  it("resets a FAILED brief to PENDING and increments retryCount", async () => {
    const id = await createBriefId();
    await markBriefFailed(id, "erro qualquer");

    const result = await resetBriefForRetry(id);

    expect(result).toMatchObject({ outcome: "reset", brief: { status: "PENDING", retryCount: 1 } });
  });

  it("refuses to reset a brief that is not FAILED", async () => {
    const id = await createBriefId();

    const result = await resetBriefForRetry(id);

    expect(result).toEqual({ outcome: "invalid_status", status: "PENDING" });
  });

  it("reports not_found for a nonexistent id", async () => {
    const result = await resetBriefForRetry("6a8f8ca3d3a7ad53e9801b6e");

    expect(result).toEqual({ outcome: "not_found" });
  });
});
