import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { briefResultSchema, type BriefResult } from "@brief-processor/contracts";
import { ZodError } from "zod";
import { loadEnv } from "../config/env.js";

const LLM_TIMEOUT_MS = 25_000;

const SYSTEM_PROMPT = `Você é um estrategista de comunicação responsável por transformar briefings em análises objetivas.
Use somente informações presentes no briefing. Quando algo não estiver explícito, registre a incerteza em risks em vez de inventar fatos.
Responda apenas com o JSON, sem texto adicional, seguindo exatamente o schema solicitado.
Cada texto deve ser conciso (poucas frases). As listas (themes, suggestedActions, risks) devem ter entre 1 e 8 itens cada, exceto risks, que pode ser uma lista vazia quando não houver riscos relevantes.

Exemplo mínimo de saída:
{"summary":"Lançamento de um produto","objective":"Gerar conhecimento","targetAudience":"Clientes potenciais","themes":["Benefícios"],"suggestedActions":["Criar campanha de lançamento"],"risks":["Público pouco detalhado"]}`;

export class LlmResultValidationError extends Error {
  constructor(details: string) {
    super(`Invalid LLM result: ${details}`);
    this.name = "LlmResultValidationError";
  }
}

export function parseLlmResult(rawJson: unknown): BriefResult {
  const parsed = briefResultSchema.safeParse(rawJson);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "result"}: ${issue.message}`)
      .join("; ");
    throw new LlmResultValidationError(details);
  }
  return parsed.data;
}

function createOpenRouterClient(): OpenAI {
  const env = loadEnv();
  return new OpenAI({
    apiKey: env.OPENROUTER_API_KEY,
    baseURL: "https://openrouter.ai/api/v1",
    timeout: LLM_TIMEOUT_MS,
    maxRetries: 0,
  });
}

export async function analyzeBrief(brief: string): Promise<BriefResult> {
  try {
    const completion = await createOpenRouterClient().chat.completions.parse({
      model: loadEnv().OPENROUTER_MODEL,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Briefing recebido:\n${brief}` },
      ],
      response_format: zodResponseFormat(briefResultSchema, "brief_result"),
    });

    const message = completion.choices[0]?.message;
    if (!message) throw new Error("OpenRouter returned no response choice");
    if (message.refusal) throw new Error(`OpenRouter refused the briefing: ${message.refusal}`);
    if (message.parsed === null) throw new Error("OpenRouter returned no structured result");

    return parseLlmResult(message.parsed);
  } catch (error: unknown) {
    if (error instanceof LlmResultValidationError) throw error;
    if (error instanceof ZodError) throw new LlmResultValidationError(error.message);
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`LLM request failed: ${message}`, { cause: error });
  }
}
