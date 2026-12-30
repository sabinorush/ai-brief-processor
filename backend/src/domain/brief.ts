import { ObjectId } from "mongodb";
import { z } from "zod";
import { briefErrorSchema, briefResultSchema, briefStatusSchema } from "@brief-processor/contracts";

// This is the backend's internal persistence shape — it's the only place in
// the codebase that should know Mongo exists. The contracts that cross the
// HTTP boundary (request/response shapes) live in the contracts package and never
// reference ObjectId or Date; the mapping between the two happens once, in
// brief-repository.ts.
export const briefDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    title: z.string(),
    brief: z.string(),
    status: briefStatusSchema,
    result: briefResultSchema.optional(),
    error: briefErrorSchema.optional(),
    retryCount: z.number().int().nonnegative(),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .strict();

export type BriefDocument = z.infer<typeof briefDocumentSchema>;
