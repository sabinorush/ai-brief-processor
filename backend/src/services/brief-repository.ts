import { ObjectId, type Collection } from "mongodb";
import type {
  BriefDto,
  BriefListItem,
  BriefResult,
  CreateBriefInput,
} from "@brief-processor/contracts";
import { briefDocumentSchema, type BriefDocument } from "../domain/brief.js";
import { getMongoDatabase } from "./mongo.js";

function collection(): Collection<BriefDocument> {
  return getMongoDatabase().collection<BriefDocument>("briefs");
}

// The only place callers need to know a brief id can be validated as a Mongo
// id shape — everything else in the app just passes the opaque string around.
export function isValidBriefId(id: string): boolean {
  return ObjectId.isValid(id);
}

function toObjectId(id: string): ObjectId | null {
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

// The one place that maps the Mongo-shaped persistence document to the
// public DTO consumed by the frontend — ObjectId -> string, Date -> ISO
// string, all in one spot instead of scattered across every route/worker.
export function toBriefDto(document: BriefDocument): BriefDto {
  const { _id, createdAt, updatedAt, ...rest } = document;
  return {
    id: _id.toHexString(),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    ...rest,
  };
}

export async function initializeBriefRepository(): Promise<void> {
  await collection().createIndexes([
    { key: { createdAt: -1 }, name: "createdAt_desc" },
    { key: { status: 1 }, name: "status_asc" },
  ]);
}

export async function createBrief(input: CreateBriefInput): Promise<BriefDocument> {
  const now = new Date();
  const document = briefDocumentSchema.parse({
    _id: new ObjectId(),
    ...input,
    status: "PENDING",
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  });
  await collection().insertOne(document);
  return document;
}

export async function listBriefs(): Promise<BriefListItem[]> {
  const documents = await collection()
    .find({}, { projection: { title: 1, status: 1, createdAt: 1, updatedAt: 1 } })
    .sort({ createdAt: -1 })
    .toArray();
  return documents.map((document) => ({
    id: document._id.toHexString(),
    title: document.title,
    status: document.status,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  }));
}

// A syntactically invalid id (fails isValidBriefId) is treated the same as
// "not found" here — callers that need to tell those apart (e.g. to answer
// 400 vs 404) use isValidBriefId themselves before calling this.
export async function findBriefById(id: string): Promise<BriefDocument | null> {
  const objectId = toObjectId(id);
  if (!objectId) return null;
  const document = await collection().findOne({ _id: objectId });
  return document ? briefDocumentSchema.parse(document) : null;
}

export type ResetBriefForRetryResult =
  | { outcome: "reset"; brief: BriefDocument }
  | { outcome: "not_found" }
  | { outcome: "invalid_status"; status: BriefDocument["status"] };

export async function resetBriefForRetry(id: string): Promise<ResetBriefForRetryResult> {
  const objectId = toObjectId(id);
  if (!objectId) return { outcome: "not_found" };

  const transitioned = await transitionStatus(objectId, "FAILED", {
    $set: { status: "PENDING", updatedAt: new Date() },
    $unset: { error: "" },
    $inc: { retryCount: 1 },
  });

  if (transitioned) {
    const brief = await findBriefById(id);
    if (!brief) throw new Error(`Brief ${id} disappeared after retry reset`);
    return { outcome: "reset", brief };
  }

  const brief = await findBriefById(id);
  if (!brief) return { outcome: "not_found" };
  return { outcome: "invalid_status", status: brief.status };
}

// Guards every write with the status it expects to find, so a delayed or
// duplicate job can never clobber a brief that already moved on (e.g. a
// stalled job resuming after the brief was already marked COMPLETED by a
// second worker). Returns whether the transition actually happened. Kept
// module-private and ObjectId-typed — only the functions below, which
// already validated the id, call it directly.
async function transitionStatus(
  id: ObjectId,
  from: BriefDocument["status"] | BriefDocument["status"][],
  update: Parameters<Collection<BriefDocument>["updateOne"]>[1],
): Promise<boolean> {
  const fromStatuses = Array.isArray(from) ? from : [from];
  const result = await collection().updateOne({ _id: id, status: { $in: fromStatuses } }, update);
  return result.matchedCount === 1;
}

export async function markBriefProcessing(id: string): Promise<boolean> {
  const objectId = toObjectId(id);
  if (!objectId) return false;
  return transitionStatus(objectId, "PENDING", {
    $set: { status: "PROCESSING", updatedAt: new Date() },
  });
}

export async function markBriefCompleted(id: string, result: BriefResult): Promise<boolean> {
  const objectId = toObjectId(id);
  if (!objectId) return false;
  return transitionStatus(objectId, "PROCESSING", {
    $set: { status: "COMPLETED", result, updatedAt: new Date() },
    $unset: { error: "" },
  });
}

// Allowed from PENDING too: a brief can fail before ever reaching PROCESSING
// if enqueueing its job fails right after creation (see the API's compensation
// path for BullMQ/Redis being unavailable).
export async function markBriefFailed(id: string, message: string): Promise<boolean> {
  const objectId = toObjectId(id);
  if (!objectId) return false;
  return transitionStatus(objectId, ["PENDING", "PROCESSING"], {
    $set: { status: "FAILED", error: { message }, updatedAt: new Date() },
    $unset: { result: "" },
  });
}
