import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { registerErrorHandler } from "./error-handler.js";
import { briefsRoutes, type BriefsRouteDeps } from "./routes/briefs.js";

export interface BuildServerOptions {
  corsOrigin: string;
  logger?: boolean;
  briefsDeps?: BriefsRouteDeps;
}

// Pure construction: registers routes and the error handler, but never opens
// a port or touches Mongo/Redis itself, so it can be instantiated (and
// exercised with server.inject()) without any live infrastructure behind it.
export function buildServer(options: BuildServerOptions): FastifyInstance {
  const server = Fastify({ logger: options.logger ?? true });
  server.register(cors, { origin: options.corsOrigin });

  server.get("/health", async () => ({ status: "ok" }));
  server.register(briefsRoutes(options.briefsDeps), { prefix: "/briefs" });

  registerErrorHandler(server);

  return server;
}
