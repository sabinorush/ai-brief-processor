import type { FastifyInstance } from "fastify";
import { createBriefInputSchema, ErrorCode } from "@brief-processor/contracts";
import {
  createBrief as createBriefDefault,
  findBriefById as findBriefByIdDefault,
  isValidBriefId,
  listBriefs as listBriefsDefault,
  markBriefFailed as markBriefFailedDefault,
  resetBriefForRetry as resetBriefForRetryDefault,
  toBriefDto,
} from "../../services/brief-repository.js";
import {
  enqueueBriefProcessing as enqueueBriefProcessingDefault,
  requeueBriefForRetry as requeueBriefForRetryDefault,
} from "../../services/queue.js";
import { HttpError } from "../http-error.js";

export interface BriefsRouteDeps {
  createBrief: typeof createBriefDefault;
  listBriefs: typeof listBriefsDefault;
  findBriefById: typeof findBriefByIdDefault;
  resetBriefForRetry: typeof resetBriefForRetryDefault;
  markBriefFailed: typeof markBriefFailedDefault;
  enqueueBriefProcessing: typeof enqueueBriefProcessingDefault;
  requeueBriefForRetry: typeof requeueBriefForRetryDefault;
}

export const defaultBriefsRouteDeps: BriefsRouteDeps = {
  createBrief: createBriefDefault,
  listBriefs: listBriefsDefault,
  findBriefById: findBriefByIdDefault,
  resetBriefForRetry: resetBriefForRetryDefault,
  markBriefFailed: markBriefFailedDefault,
  enqueueBriefProcessing: enqueueBriefProcessingDefault,
  requeueBriefForRetry: requeueBriefForRetryDefault,
};

// A Fastify plugin factory: registered with server.register(briefsRoutes(deps),
// { prefix: "/briefs" }). Deps default to the real services but can be
// swapped (e.g. server.inject() tests, or a fake queue) without touching
// route logic.
export function briefsRoutes(deps: BriefsRouteDeps = defaultBriefsRouteDeps) {
  return async function registerBriefsRoutes(server: FastifyInstance): Promise<void> {
    server.post("/", async (request, reply) => {
      const input = createBriefInputSchema.parse(request.body);
      const document = await deps.createBrief(input);
      const briefId = document._id.toHexString();

      try {
        await deps.enqueueBriefProcessing(briefId);
      } catch (error: unknown) {
        request.log.error({ err: error, briefId }, "Failed to enqueue brief processing job");
        await deps.markBriefFailed(
          briefId,
          "Não foi possível agendar o processamento (fila indisponível).",
        );
        return reply.code(202).send({ id: briefId, status: "FAILED" });
      }

      return reply.code(202).send({ id: briefId, status: document.status });
    });

    server.get("/", async () => deps.listBriefs());

    server.get<{ Params: { id: string } }>("/:id", async (request) => {
      if (!isValidBriefId(request.params.id)) {
        throw new HttpError(400, ErrorCode.VALIDATION_ERROR, "Invalid brief id");
      }
      const document = await deps.findBriefById(request.params.id);
      if (!document) throw new HttpError(404, ErrorCode.NOT_FOUND, "Brief not found");
      return toBriefDto(document);
    });

    server.post<{ Params: { id: string } }>("/:id/retry", async (request, reply) => {
      if (!isValidBriefId(request.params.id)) {
        throw new HttpError(400, ErrorCode.VALIDATION_ERROR, "Invalid brief id");
      }

      const result = await deps.resetBriefForRetry(request.params.id);
      if (result.outcome === "not_found")
        throw new HttpError(404, ErrorCode.NOT_FOUND, "Brief not found");
      if (result.outcome === "invalid_status") {
        throw new HttpError(
          409,
          ErrorCode.CONFLICT,
          `Brief cannot be retried while its status is ${result.status}`,
        );
      }

      const briefId = result.brief._id.toHexString();
      try {
        await deps.requeueBriefForRetry(briefId);
      } catch (error: unknown) {
        request.log.error({ err: error, briefId }, "Failed to enqueue brief retry job");
        await deps.markBriefFailed(
          briefId,
          "Não foi possível reagendar o processamento (fila indisponível).",
        );
        return reply.code(200).send({ id: briefId, status: "FAILED" });
      }

      return reply.code(200).send({ id: briefId, status: result.brief.status });
    });
  };
}
