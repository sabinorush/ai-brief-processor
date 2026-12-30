import { ObjectId } from "mongodb";
import type { BriefResult } from "@brief-processor/contracts";
import { describe, expect, it, vi } from "vitest";
import type { BriefDocument } from "../domain/brief.js";
import type { Logger } from "../services/logger.js";
import { processBriefJob, type ProcessBriefJobDeps } from "./process-brief-job.js";

function fakeLogger(): Logger {
  return { info: vi.fn(), error: vi.fn() };
}

function makeDocument(overrides: Partial<BriefDocument> = {}): BriefDocument {
  return {
    _id: new ObjectId(),
    title: "Título",
    brief: "Um briefing qualquer",
    status: "PENDING",
    retryCount: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

const fakeResult: BriefResult = {
  summary: "s",
  objective: "o",
  targetAudience: "t",
  themes: ["a"],
  suggestedActions: ["b"],
  risks: [],
};

function makeDeps(overrides: Partial<ProcessBriefJobDeps> = {}): ProcessBriefJobDeps {
  return {
    findBriefById: vi.fn(),
    markBriefProcessing: vi.fn(),
    markBriefCompleted: vi.fn(),
    analyzeBrief: vi.fn(),
    logger: fakeLogger(),
    ...overrides,
  };
}

describe("processBriefJob", () => {
  it("rejects a malformed job payload before touching the repository", async () => {
    const findBriefById = vi.fn();
    const deps = makeDeps({ findBriefById });

    await expect(processBriefJob("job-1", { briefId: "" }, deps)).rejects.toThrow();
    expect(findBriefById).not.toHaveBeenCalled();
  });

  it("throws when the brief does not exist", async () => {
    const deps = makeDeps({ findBriefById: vi.fn().mockResolvedValue(null) });

    await expect(
      processBriefJob("job-1", { briefId: new ObjectId().toHexString() }, deps),
    ).rejects.toThrow(/not found/);
  });

  it.each(["COMPLETED", "FAILED"] as const)(
    "skips processing when the brief is already %s",
    async (status) => {
      const document = makeDocument({ status });
      const markBriefProcessing = vi.fn();
      const analyzeBrief = vi.fn();
      const deps = makeDeps({
        findBriefById: vi.fn().mockResolvedValue(document),
        markBriefProcessing,
        analyzeBrief,
      });

      await processBriefJob("job-1", { briefId: document._id.toHexString() }, deps);

      expect(markBriefProcessing).not.toHaveBeenCalled();
      expect(analyzeBrief).not.toHaveBeenCalled();
    },
  );

  // Regression test: BullMQ retries reuse the same jobId as the brief id, so
  // a retry attempt sees the brief already PROCESSING (set by attempt 1) —
  // that must NOT be treated as "someone else is handling it" and skipped,
  // or every retry after the first failure silently no-ops and the brief is
  // stuck in PROCESSING forever.
  it("retries the LLM call when the brief is already PROCESSING (a BullMQ retry of the same job)", async () => {
    const document = makeDocument({ status: "PROCESSING" });
    const markBriefProcessing = vi.fn();
    const markBriefCompleted = vi.fn().mockResolvedValue(true);
    const analyzeBrief = vi.fn().mockResolvedValue(fakeResult);
    const deps = makeDeps({
      findBriefById: vi.fn().mockResolvedValue(document),
      markBriefProcessing,
      markBriefCompleted,
      analyzeBrief,
    });

    await processBriefJob("job-1", { briefId: document._id.toHexString() }, deps);

    expect(markBriefProcessing).not.toHaveBeenCalled();
    expect(analyzeBrief).toHaveBeenCalledWith(document.brief);
    expect(markBriefCompleted).toHaveBeenCalledWith(document._id.toHexString(), fakeResult);
  });

  it("skips when markBriefProcessing loses the race (guard rejects the transition)", async () => {
    const document = makeDocument({ status: "PENDING" });
    const analyzeBrief = vi.fn();
    const deps = makeDeps({
      findBriefById: vi.fn().mockResolvedValue(document),
      markBriefProcessing: vi.fn().mockResolvedValue(false),
      analyzeBrief,
    });

    await processBriefJob("job-1", { briefId: document._id.toHexString() }, deps);

    expect(analyzeBrief).not.toHaveBeenCalled();
  });

  it("analyzes and completes a PENDING brief", async () => {
    const document = makeDocument({ status: "PENDING" });
    const markBriefCompleted = vi.fn().mockResolvedValue(true);
    const deps = makeDeps({
      findBriefById: vi.fn().mockResolvedValue(document),
      markBriefProcessing: vi.fn().mockResolvedValue(true),
      markBriefCompleted,
      analyzeBrief: vi.fn().mockResolvedValue(fakeResult),
    });

    await processBriefJob("job-1", { briefId: document._id.toHexString() }, deps);

    expect(markBriefCompleted).toHaveBeenCalledWith(document._id.toHexString(), fakeResult);
  });

  it("propagates the LLM error so BullMQ can retry the job", async () => {
    const document = makeDocument({ status: "PENDING" });
    const deps = makeDeps({
      findBriefById: vi.fn().mockResolvedValue(document),
      markBriefProcessing: vi.fn().mockResolvedValue(true),
      analyzeBrief: vi.fn().mockRejectedValue(new Error("LLM down")),
    });

    await expect(
      processBriefJob("job-1", { briefId: document._id.toHexString() }, deps),
    ).rejects.toThrow("LLM down");
  });
});
