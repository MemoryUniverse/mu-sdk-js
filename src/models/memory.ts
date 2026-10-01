/**
 * Memory DTOs — the wire shapes for `MemoryClient#add()` / `#search()`.
 *
 * Faithful mirror of `mu-sdk-python/src/mu_sdk/models/memory.py`. Authority:
 * `api-mcp-surface-spec.md` Appendix A.1 ("frozen — `shared/api.py`"). zod is the runtime
 * validator here exactly as pydantic is on the Python side — schemas below validate the LITERAL
 * wire JSON (snake_case field names), not a translated camelCase view; the SDK's public method
 * options objects (see `../client.ts`) use idiomatic camelCase and are mapped onto these wire
 * field names at the one request-construction boundary, the same way the Python client maps its
 * (already snake_case) kwargs onto `MemoryCreateRequest`'s fields.
 *
 * `namespace` is deliberately ABSENT from the create-request schema: tenancy is derived
 * server-side from the resolved auth identity (`X-Demo-*` headers / bearer claims), never
 * accepted as a client-supplied body field (api-mcp-surface-spec.md §2.2). `MemoryResponse`'s
 * `namespace` is the `to_prefix()` STRING form (Appendix A.1 literal citation) — a different
 * subsystem-spec era than the structured `Namespace` object used on `RecallResult`
 * (see `models/recall.ts`); both are honored as documented rather than silently unified.
 */

import { z } from "zod";

export const contentTypeSchema = z.enum(["text", "code", "url", "image", "transcript"]);
export type ContentType = z.infer<typeof contentTypeSchema>;

export const memoryTierSchema = z.enum(["stm", "mtm", "ltm"]);
export type MemoryTier = z.infer<typeof memoryTierSchema>;

export const polaritySchema = z.enum(["positive", "negative"]);
export type Polarity = z.infer<typeof polaritySchema>;

/** η's plane/partition axis (mirrors `mu_contracts.domain.model.memory.Visibility`). */
export const visibilitySchema = z.enum(["private", "shared"]);
export type Visibility = z.infer<typeof visibilitySchema>;

/**
 * `POST /memories` request body (api-mcp-surface-spec.md Appendix A.1, `api.py:103`).
 *
 * `subject`/`predicate`/`object` are carried here (not enumerated in the terse Appendix citation,
 * but required by the `MemoriesApi.upsert(...)` method signature in both
 * `api-sdk-mcp-surface-design.md` §5.6 and `api-mcp-surface-spec.md` §6 — a structured/triple
 * memory has to reach the server through *some* body field, and `MemoryResponse` already carries
 * `subject?/predicate?/object?` back out) — documented assumption, flagged rather than silently
 * guessed past (same assumption the Python SDK makes; see that module's docstring).
 */
export const memoryCreateRequestSchema = z
  .object({
    content: z.string().min(1),
    content_type: contentTypeSchema.default("text"),
    tier: memoryTierSchema.default("stm"),
    importance_score: z.number().min(0).max(1).default(0.5),
    visibility: visibilitySchema,
    local_memory_id: z.string().nullable().optional(),
    subject: z.string().nullable().optional(),
    predicate: z.string().nullable().optional(),
    object: z.string().nullable().optional(),
    metadata: z.record(z.string()).default({}),
    // AD-346: the WORLD-TIME the activity occurred, asserted by the caller — the hosted-wire half
    // of canonical `AddRequest.occurred_at` (mu-core `contracts/requests.py`). Optional and
    // additive: omitted, the body is byte-identical to the pre-AD-346 wire. A `Date` or ISO-8601
    // string is accepted and serialises to ISO-8601; an unparseable value throws here, loudly,
    // rather than reaching the server as `Invalid Date`.
    occurred_at: z.coerce.date().nullable().optional(),
  })
  .strict();

export type MemoryCreateRequest = z.infer<typeof memoryCreateRequestSchema>;

/** `MemoryResponse` (`api.py:38`) — the full frozen field list, Appendix A.1. */
export const memoryResponseSchema = z
  .object({
    id: z.string(),
    content: z.string(),
    content_type: contentTypeSchema,
    tier: memoryTierSchema,
    state: z.string(),
    importance_score: z.number().min(0).max(1),
    access_count: z.number().int().min(0),
    created_at: z.coerce.date(),
    updated_at: z.coerce.date(),
    // to_prefix() string form (Appendix A.1 literal citation — see module docstring above).
    namespace: z.string(),
    metadata: z.record(z.string()).default({}),
    source: z.string().nullable().optional(),
    speaker_kind: z.string().nullable().optional(),
    speaker_id: z.string().nullable().optional(),
    source_id: z.string().nullable().optional(),
    session_id: z.string().nullable().optional(),
    turn_id: z.string().nullable().optional(),
    entity_id: z.string().nullable().optional(),
    asserted_state: z.string().nullable().optional(),
    gds_pagerank: z.number().nullable().optional(),
    subject: z.string().nullable().optional(),
    predicate: z.string().nullable().optional(),
    object: z.string().nullable().optional(),
    object_kind: z.string().nullable().optional(),
    object_type: z.string().nullable().optional(),
    object_value: z.string().nullable().optional(),
    polarity: polaritySchema.nullable().optional(),
    predicate_cardinality: z.string().nullable().optional(),
    valid_at: z.coerce.date().nullable().optional(),
    invalid_at: z.coerce.date().nullable().optional(),
    expires_at: z.coerce.date().nullable().optional(),
    last_seen: z.coerce.date().nullable().optional(),
    mention_count: z.number().int().min(0).default(1),
    relevance_score: z.number().default(0),
    parent_ids: z.array(z.string()).default([]),
    child_ids: z.array(z.string()).default([]),
    content_hash: z.string().default(""),
  })
  .strict();

export type MemoryResponse = z.infer<typeof memoryResponseSchema>;

/** `MemoryListResponse` (`api.py:145`) — `GET /memories` response, the `.search()` shape. */
export const memoryListResponseSchema = z
  .object({
    memories: z.array(memoryResponseSchema),
    total: z.number().int().min(0),
    tier: memoryTierSchema.nullable().optional(),
  })
  .strict();

export type MemoryListResponse = z.infer<typeof memoryListResponseSchema>;

/**
 * `MemoryWriteResult` — the canonical `add`-receipt DTO (`mu_contracts.contracts.views.
 * MemoryWriteResult`, Decision B: "the honest return is a receipt of what happened, not a re-read
 * of state"). Faithful TS twin of that pydantic model's field set (`memory_id`/`content_hash`/
 * `promoted`/`tiers_written`/`namespace`/`events_emitted`) — `tiers_written`/`events_emitted` are
 * Python `tuple[str, ...]`, typed `readonly string[]` here (TS has no fixed-arity tuple-of-
 * unknown-length type; both serialize to a JSON array on the wire, same as `ContextIndexListView`'s
 * own `symbolic_facts`/`allowed_memory_ids` fields, `./context.ts`).
 *
 * This SDK's own `.add()` (`../client.ts`) does not yet return this shape (it is frozen to the
 * pre-Stage-D `MemoryResponse`/conformance-server shape — verb bodies are frozen this phase, see
 * `../client.ts` module docstring); `MemoryWriteResult` is exported here so the net-new Stage D
 * verbs that DO return it (`get`/`promote`'s documented future-return-shape annotation) have a real
 * type to reference, matching `mu_sdk.models.memory`'s own re-export-for-parity discipline.
 */
export const memoryWriteResultSchema = z
  .object({
    memory_id: z.string(),
    content_hash: z.string(),
    promoted: z.boolean(),
    tiers_written: z.array(z.string()),
    namespace: z.string(),
    events_emitted: z.array(z.string()).default([]),
  })
  .strict();

export type MemoryWriteResult = z.infer<typeof memoryWriteResultSchema>;

/**
 * `MemoryVerbResult` — the receipt of one TARGETED single-memory lifecycle verb
 * (`promote`/`demote`/`update`/`delete`, `mu_contracts.contracts.views.MemoryVerbResult`,
 * build-queue §13 item 5). Distinct from `MemoryWriteResult` (the `add` receipt): these verbs act
 * on an already-resident memory, so the informative fields are the tier transition
 * (`from_tier`/`to_tier`), which tiers were touched (`tiers_affected`), and — for `update` — the
 * old id superseded by the new (`superseded_id`, with `memory_id` being the NEW version's id).
 * `invalidated` is set by `delete` (soft-deleted: state=expired + invalid_at, kept in history).
 */
export const memoryVerbResultSchema = z
  .object({
    memory_id: z.string(),
    verb: z.string(),
    from_tier: z.string().nullable().default(null),
    to_tier: z.string().nullable().default(null),
    tiers_affected: z.array(z.string()).default([]),
    superseded_id: z.string().nullable().default(null),
    invalidated: z.boolean().default(false),
    events_emitted: z.array(z.string()).default([]),
  })
  .strict();

export type MemoryVerbResult = z.infer<typeof memoryVerbResultSchema>;
