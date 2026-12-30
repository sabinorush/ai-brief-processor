import { ObjectId } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BriefDocument } from "../../domain/brief.js";
import { buildServer } from "../build-server.js";
import type { BriefsRouteDeps } from "./briefs.js";

// The real queue module creates a Redis connection at import time. These
// route tests inject their own queue functions, so prevent that unrelated
// infrastructure side effect while loading buildServer/briefsRoutes.
vi.mock("../../services/queue.js", () => ({
  enqueueBriefProcessing: vi.fn(),
  requeueBriefForRetry: vi.fn(),
}));

const briefId = "6a8f8ca3d3a7ad53e9801b6e";
const now = new Date("2026-01-15T12:00:00.000Z");

function makeBrief(overrides: Partial<BriefDocument> = {}): BriefDocument {
  return {
    _id: new ObjectId(briefId),
    title: "Campanha de lançamento",
    brief: "Criar uma campanha para o lançamento do novo produto.",
    status: "PENDING",
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeDeps(overrides: Partial<BriefsRouteDeps> = {}): BriefsRouteDeps {
  return {
    createBrief: vi.fn(async (input) => makeBrief(input)),
    listBriefs: vi.fn(async () => []),
    findBriefById: vi.fn(async () => makeBrief()),
    resetBriefForRetry: vi.fn<BriefsRouteDeps["resetBriefForRetry"]>(async () => ({
      outcome: "reset",
      brief: makeBrief(),
    })),
    markBriefFailed: vi.fn(async () => true),
    enqueueBriefProcessing: vi.fn(async () => undefined),
    requeueBriefForRetry: vi.fn(async () => undefined),
    ...overrides,
  };
}

function createTestServer(deps: BriefsRouteDeps) {
  return buildServer({ corsOrigin: "http://localhost:3000", logger: false, briefsDeps: deps });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("brief routes", () => {
  it("creates a brief, enqueues it and returns 202", async () => {
    const deps = makeDeps();
    const server = createTestServer(deps);

    const response = await server.inject({
      method: "POST",
      url: "/briefs",
      payload: { title: "Campanha de lançamento", brief: "Um briefing suficientemente longo" },
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ id: briefId, status: "PENDING" });
    expect(deps.createBrief).toHaveBeenCalledWith({
      title: "Campanha de lançamento",
      brief: "Um briefing suficientemente longo",
    });
    expect(deps.enqueueBriefProcessing).toHaveBeenCalledWith(briefId);
    await server.close();
  });

  it("returns the standard validation error for an invalid creation payload", async () => {
    const deps = makeDeps();
    const server = createTestServer(deps);

    const response = await server.inject({ method: "POST", url: "/briefs", payload: {} });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(response.json().message).toContain("title");
    expect(deps.createBrief).not.toHaveBeenCalled();
    await server.close();
  });

  it("marks a created brief as failed when enqueueing fails", async () => {
    const deps = makeDeps({
      enqueueBriefProcessing: vi.fn(async () => {
        throw new Error("redis connection refused");
      }),
    });
    const server = createTestServer(deps);

    const response = await server.inject({
      method: "POST",
      url: "/briefs",
      payload: { title: "Campanha", brief: "Conteúdo do briefing" },
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ id: briefId, status: "FAILED" });
    expect(deps.markBriefFailed).toHaveBeenCalledWith(
      briefId,
      "Não foi possível agendar o processamento (fila indisponível).",
    );
    await server.close();
  });

  it("lists briefs returned by the repository", async () => {
    const item = {
      id: briefId,
      title: "Campanha",
      status: "PROCESSING" as const,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    const deps = makeDeps({ listBriefs: vi.fn(async () => [item]) });
    const server = createTestServer(deps);

    const response = await server.inject({ method: "GET", url: "/briefs" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([item]);
    await server.close();
  });

  it("returns a brief DTO by id", async () => {
    const deps = makeDeps();
    const server = createTestServer(deps);

    const response = await server.inject({ method: "GET", url: `/briefs/${briefId}` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: briefId,
      title: "Campanha de lançamento",
      status: "PENDING",
      createdAt: now.toISOString(),
    });
    expect(deps.findBriefById).toHaveBeenCalledWith(briefId);
    await server.close();
  });

  it("rejects a malformed id before querying the repository", async () => {
    const deps = makeDeps();
    const server = createTestServer(deps);

    const response = await server.inject({ method: "GET", url: "/briefs/not-an-id" });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: "VALIDATION_ERROR", message: "Invalid brief id" });
    expect(deps.findBriefById).not.toHaveBeenCalled();
    await server.close();
  });

  it("returns 404 when the brief does not exist", async () => {
    const deps = makeDeps({ findBriefById: vi.fn(async () => null) });
    const server = createTestServer(deps);

    const response = await server.inject({ method: "GET", url: `/briefs/${briefId}` });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: "NOT_FOUND", message: "Brief not found" });
    await server.close();
  });

  it("resets and requeues a failed brief", async () => {
    const retried = makeBrief({ status: "PENDING", retryCount: 1 });
    const deps = makeDeps({
      resetBriefForRetry: vi.fn<BriefsRouteDeps["resetBriefForRetry"]>(async () => ({
        outcome: "reset",
        brief: retried,
      })),
    });
    const server = createTestServer(deps);

    const response = await server.inject({ method: "POST", url: `/briefs/${briefId}/retry` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: briefId, status: "PENDING" });
    expect(deps.requeueBriefForRetry).toHaveBeenCalledWith(briefId);
    await server.close();
  });

  it("returns 409 when the brief is not in FAILED status", async () => {
    const deps = makeDeps({
      resetBriefForRetry: vi.fn<BriefsRouteDeps["resetBriefForRetry"]>(async () => ({
        outcome: "invalid_status",
        status: "PROCESSING",
      })),
    });
    const server = createTestServer(deps);

    const response = await server.inject({ method: "POST", url: `/briefs/${briefId}/retry` });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      code: "CONFLICT",
      message: "Brief cannot be retried while its status is PROCESSING",
    });
    expect(deps.requeueBriefForRetry).not.toHaveBeenCalled();
    await server.close();
  });

  it("returns 404 when retrying a brief that does not exist", async () => {
    const deps = makeDeps({
      resetBriefForRetry: vi.fn<BriefsRouteDeps["resetBriefForRetry"]>(async () => ({
        outcome: "not_found",
      })),
    });
    const server = createTestServer(deps);

    const response = await server.inject({ method: "POST", url: `/briefs/${briefId}/retry` });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: "NOT_FOUND", message: "Brief not found" });
    await server.close();
  });

  it("marks the brief as failed when requeueing a retry fails", async () => {
    const deps = makeDeps({
      requeueBriefForRetry: vi.fn(async () => {
        throw new Error("redis unavailable");
      }),
    });
    const server = createTestServer(deps);

    const response = await server.inject({ method: "POST", url: `/briefs/${briefId}/retry` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: briefId, status: "FAILED" });
    expect(deps.markBriefFailed).toHaveBeenCalledWith(
      briefId,
      "Não foi possível reagendar o processamento (fila indisponível).",
    );
    await server.close();
  });

  it("does not expose unexpected internal errors", async () => {
    const deps = makeDeps({
      listBriefs: vi.fn(async () => {
        throw new Error("mongodb://user:secret@internal-host");
      }),
    });
    const server = createTestServer(deps);

    const response = await server.inject({ method: "GET", url: "/briefs" });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      code: "INTERNAL_ERROR",
      message: "Internal server error",
    });
    expect(response.body).not.toContain("secret");
    await server.close();
  });
});
