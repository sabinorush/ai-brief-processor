import type { FastifyInstance } from "fastify";
import { ErrorCode } from "@brief-processor/contracts";
import { ZodError } from "zod";
import { HttpError } from "./http-error.js";

// Every error response follows the same { code, message, details? } shape
// (from the contracts package), and internal error messages (Mongo, Redis, the LLM
// provider) never reach the client — only ever the server logs.
export function registerErrorHandler(server: FastifyInstance): void {
  server.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        code: ErrorCode.VALIDATION_ERROR,
        message: error.issues
          .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
          .join("; "),
      });
    }

    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      });
    }

    // Fastify itself throws for things like a malformed JSON body, tagging
    // the error with a statusCode but no code of ours.
    const statusCode =
      typeof error === "object" && error !== null && "statusCode" in error
        ? (error as { statusCode?: unknown }).statusCode
        : undefined;
    if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) {
      const message = error instanceof Error ? error.message : "Bad request";
      return reply.code(statusCode).send({ code: ErrorCode.BAD_REQUEST, message });
    }

    request.log.error({ err: error }, "Unhandled request error");
    return reply
      .code(500)
      .send({ code: ErrorCode.INTERNAL_ERROR, message: "Internal server error" });
  });
}
