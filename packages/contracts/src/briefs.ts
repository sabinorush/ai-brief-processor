import { z } from "zod";

export const createBriefInputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Informe um título.")
      .max(200, "O título deve ter no máximo 200 caracteres."),
    brief: z
      .string()
      .trim()
      .min(1, "Informe o briefing.")
      .max(10_000, "O briefing deve ter no máximo 10.000 caracteres."),
  })
  .strict();

const shortText = (max: number) => z.string().trim().min(1).max(max);
const listItemText = z.string().trim().min(1).max(300);

export const briefResultSchema = z
  .object({
    summary: shortText(500),
    objective: shortText(300),
    targetAudience: shortText(300),
    themes: z.array(listItemText).min(1).max(8),
    suggestedActions: z.array(listItemText).min(1).max(8),
    // Diferente de themes/suggestedActions, uma lista vazia é um resultado
    // válido aqui: "sem riscos relevantes" é uma conclusão legítima da análise.
    risks: z.array(listItemText).max(8),
  })
  .strict();

export const briefStatusSchema = z.enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED"]);

export const briefErrorSchema = z
  .object({ message: z.string(), code: z.string().optional() })
  .strict();

// The public API shape (what travels over HTTP as JSON) — dates are ISO
// strings here, and the id is a plain string. This is deliberately decoupled
// from however the backend persists a brief internally.
export const briefDtoSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    brief: z.string(),
    status: briefStatusSchema,
    result: briefResultSchema.optional(),
    error: briefErrorSchema.optional(),
    retryCount: z.number().int().nonnegative(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export const briefListItemSchema = briefDtoSchema.pick({
  id: true,
  title: true,
  status: true,
  createdAt: true,
  updatedAt: true,
});

export const createBriefResponseSchema = z
  .object({ id: z.string(), status: briefStatusSchema })
  .strict();

export type CreateBriefInput = z.infer<typeof createBriefInputSchema>;
export type BriefResult = z.infer<typeof briefResultSchema>;
export type BriefStatus = z.infer<typeof briefStatusSchema>;
export type BriefError = z.infer<typeof briefErrorSchema>;
export type BriefDto = z.infer<typeof briefDtoSchema>;
export type BriefListItem = z.infer<typeof briefListItemSchema>;
export type CreateBriefResponse = z.infer<typeof createBriefResponseSchema>;
