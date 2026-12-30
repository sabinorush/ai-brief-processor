import { z } from "zod";

export const briefJobDataSchema = z.object({ briefId: z.string().min(1) }).strict();

export type BriefJobData = z.infer<typeof briefJobDataSchema>;
