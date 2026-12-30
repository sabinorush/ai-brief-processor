import { Db, MongoClient } from "mongodb";

let client: MongoClient | undefined;
let database: Db | undefined;

export async function connectMongo(uri: string): Promise<Db> {
  if (database) return database;
  client = new MongoClient(uri);
  await client.connect();
  database = client.db();
  return database;
}

export function getMongoDatabase(): Db {
  if (!database) throw new Error("MongoDB has not been initialized");
  return database;
}

export async function closeMongo(): Promise<void> {
  await client?.close();
  client = undefined;
  database = undefined;
}
