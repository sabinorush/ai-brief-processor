import {
  briefDtoSchema,
  briefListItemSchema,
  createBriefResponseSchema,
  type BriefDto,
  type BriefListItem,
  type CreateBriefInput,
  type CreateBriefResponse,
} from "@brief-processor/contracts";
import { z } from "zod";
import { request } from "@/lib/http/http-client";

export type { BriefDto, BriefListItem, CreateBriefInput, CreateBriefResponse };
export type { BriefStatus } from "@brief-processor/contracts";
export { ApiError, ApiResponseValidationError } from "@/lib/http/http-client";

export function createBrief(input: CreateBriefInput, init?: RequestInit) {
  return request("/briefs", createBriefResponseSchema, {
    ...init,
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listBriefs(init?: RequestInit) {
  return request("/briefs", z.array(briefListItemSchema), init);
}

export function getBrief(id: string, init?: RequestInit) {
  return request(`/briefs/${encodeURIComponent(id)}`, briefDtoSchema, init);
}

export function retryBrief(id: string) {
  return request(`/briefs/${encodeURIComponent(id)}/retry`, createBriefResponseSchema, {
    method: "POST",
  });
}
