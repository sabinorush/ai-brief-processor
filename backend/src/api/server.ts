import "dotenv/config";
import { loadEnv } from "../config/env.js";
import { initializeBriefRepository } from "../services/brief-repository.js";
import { closeMongo, connectMongo } from "../services/mongo.js";
import { closeQueue } from "../services/queue.js";
import { buildServer } from "./build-server.js";

const env = loadEnv();
const server = buildServer({ corsOrigin: env.CORS_ORIGIN });

server.addHook("onClose", async () => {
  await closeQueue();
  await closeMongo();
});

async function start(): Promise<void> {
  await connectMongo(env.MONGODB_URI);
  await initializeBriefRepository();
  await server.listen({ port: env.PORT, host: "127.0.0.1" });
}

start().catch(async (error: unknown) => {
  server.log.error(error);
  await server.close();
  process.exit(1);
});
