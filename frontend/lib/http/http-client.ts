import { apiErrorSchema } from "@brief-processor/contracts";
import type { ZodType } from "zod";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export class ApiResponseValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiResponseValidationError";
  }
}

export async function request<T>(path: string, schema: ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });

  if (!response.ok) {
    let message = `A API respondeu com status ${response.status}.`;
    let code: string | undefined;
    try {
      const body: unknown = await response.json();
      const parsedError = apiErrorSchema.safeParse(body);
      if (parsedError.success) {
        message = parsedError.data.message;
        code = parsedError.data.code;
      }
    } catch {
      /* A resposta de erro não contém JSON válido. */
    }
    throw new ApiError(message, response.status, code);
  }

  const raw: unknown = await response.json();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiResponseValidationError(
      `Resposta da API não corresponde ao contrato esperado: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}
