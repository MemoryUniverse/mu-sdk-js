/**
 * Pure-unit: Stage D construction (`SdkConfig`-based `MemoryClient` construction) and the net-new
 * `get`/`buildContext`/`share`/`promote`/`demote` verbs, against a fake `Transport` (records the
 * call, returns a canned response) — never a mock of `fetch` itself (DEV-STANDARDS: mocks ONLY in
 * pure unit tests). The real wire round-trip against a REAL running `mu-engine-server` is covered
 * by `tests/integration/engineServerStageD.test.ts`.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BearerAuth } from "../../src/auth.js";
import { MemoryClient } from "../../src/client.js";
import { PlaneFieldRejectedError, SdkConfigError, UnsupportedModeError } from "../../src/errors.js";
import type {
  Transport,
  TransportRequestOptions,
  TransportResponse as TransportResponseType,
} from "../../src/transport.js";
import { TransportResponse } from "../../src/transport.js";

interface RecordedCall {
  method: string;
  path: string;
  params: TransportRequestOptions["params"];
  jsonBody: unknown;
  headers: Record<string, string> | undefined;
}

class RecordingTransport implements Transport {
  readonly calls: RecordedCall[] = [];

  constructor(private readonly response: TransportResponseType) {}

  async request(
    method: string,
    path: string,
    options: TransportRequestOptions = {},
  ): Promise<TransportResponseType> {
    this.calls.push({
      method,
      path,
      params: options.params,
      jsonBody: options.jsonBody,
      headers: options.headers,
    });
    return this.response;
  }

  async close(): Promise<void> {
    return;
  }
}

function transportWith(status: number, jsonBody: unknown): RecordingTransport {
  return new RecordingTransport(new TransportResponse(status, {}, jsonBody));
}

const FAKE_AUTH = new BearerAuth("fake-bearer-token");

const MEMORY_RESPONSE_BODY = {
  id: "mem_1",
  content: "hello",
  content_type: "text",
  tier: "stm",
  state: "active",
  importance_score: 0.5,
  access_count: 0,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  namespace: "org/ws/user/session",
  metadata: {},
  mention_count: 1,
  relevance_score: 0,
  parent_ids: [],
  child_ids: [],
  content_hash: "",
};

describe("MemoryClient — mode=embedded construction", () => {
  it("throws UnsupportedModeError synchronously, before building anything", () => {
    expect(() => new MemoryClient({ mode: "embedded" })).toThrow(UnsupportedModeError);
  });
});

describe("MemoryClient — Stage D config construction", () => {
  it("mode=local_server with no endpoint throws SdkConfigError", () => {
    expect(() => new MemoryClient({ mode: "local_server", auth: FAKE_AUTH })).toThrow(
      SdkConfigError,
    );
  });

  it("mode=remote with no endpoint throws SdkConfigError", () => {
    expect(() => new MemoryClient({ mode: "remote", auth: FAKE_AUTH })).toThrow(SdkConfigError);
  });

  it("explicit auth= wins over token auto-load for mode=local_server", async () => {
    const transport = transportWith(200, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await client.get("mem_1");
      expect(transport.calls[0]?.headers?.Authorization).toBe("Bearer fake-bearer-token");
    } finally {
      await client.close();
    }
  });
});

describe("MemoryClient — mode=local_server token auto-load (design §1.2 FIX 4)", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "mu-sdk-js-clientstaged-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("auto-loads the bearer token from disk when no auth= is given", async () => {
    const tokenPath = path.join(dir, "engine-server.token");
    writeFileSync(tokenPath, "minted-token-abc123", { mode: 0o600 });
    const transport = transportWith(200, MEMORY_RESPONSE_BODY);

    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      tokenPath,
      transport,
    });
    try {
      await client.get("mem_1");
      expect(transport.calls[0]?.headers?.Authorization).toBe("Bearer minted-token-abc123");
    } finally {
      await client.close();
    }
  });

  it("throws EngineServerTokenNotFoundError at construction when the token file is absent", () => {
    const missing = path.join(dir, "never-written");
    expect(
      () =>
        new MemoryClient({
          mode: "local_server",
          endpoint: "http://unit-test.invalid",
          tokenPath: missing,
        }),
    ).toThrow(/engine-server token file/);
  });
});

describe("MemoryClient#get", () => {
  it("mode=local_server sends the REAL mu-engine-server shape: GET /memories/{id}?user=&session=", async () => {
    const transport = transportWith(200, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      const result = await client.get("mem_1", { user: "ada", session: "s1" });
      expect(result?.id).toBe("mem_1");
      expect(transport.calls[0]?.method).toBe("GET");
      expect(transport.calls[0]?.path).toBe("/memories/mem_1");
      expect(transport.calls[0]?.params).toEqual({ user: "ada", session: "s1" });
    } finally {
      await client.close();
    }
  });

  it("legacy construction sends the conformance-server shape: GET /v1/memories/{id}, no params", async () => {
    const transport = transportWith(200, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.get("mem_1");
      expect(result?.id).toBe("mem_1");
      expect(transport.calls[0]?.method).toBe("GET");
      expect(transport.calls[0]?.path).toBe("/v1/memories/mem_1");
      expect(transport.calls[0]?.params).toBeUndefined();
    } finally {
      await client.close();
    }
  });

  it("legacy construction rejects user=/session= — no private plane configured", async () => {
    const transport = transportWith(200, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await expect(client.get("mem_1", { user: "ada" })).rejects.toBeInstanceOf(
        PlaneFieldRejectedError,
      );
      expect(transport.calls).toHaveLength(0); // rejected BEFORE any network call
    } finally {
      await client.close();
    }
  });

  it("returns null on a 404, never throws NotFoundError", async () => {
    const transport = transportWith(404, { detail: "not found", request_id: "req-1" });
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      const result = await client.get("missing");
      expect(result).toBeNull();
    } finally {
      await client.close();
    }
  });
});

describe("MemoryClient#buildContext", () => {
  const CONTEXT_VIEW_BODY = { text: "assembled", items: [], degraded: null };

  it("mode=local_server sends the REAL mu-engine-server body field `query`, not `text`", async () => {
    const transport = transportWith(200, CONTEXT_VIEW_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await client.buildContext("find me", { user: "ada", session: "s1", limit: 5, maxChars: 200 });
      expect(transport.calls[0]?.method).toBe("POST");
      expect(transport.calls[0]?.path).toBe("/v1/context/window");
      expect(transport.calls[0]?.jsonBody).toEqual({
        query: "find me",
        limit: 5,
        user: "ada",
        session: "s1",
        max_chars: 200,
      });
    } finally {
      await client.close();
    }
  });

  it("legacy construction sends the conformance-server body field `text`", async () => {
    const transport = transportWith(200, CONTEXT_VIEW_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await client.buildContext("find me", { limit: 5 });
      expect(transport.calls[0]?.jsonBody).toEqual({ text: "find me", limit: 5 });
    } finally {
      await client.close();
    }
  });
});

describe("MemoryClient#add — R3 reconciliation", () => {
  const WRITE_RESULT_BODY = {
    memory_id: "mem_1",
    content_hash: "abc123",
    promoted: false,
    tiers_written: ["stm"],
    namespace: "org/ws/user/session",
    events_emitted: [],
  };

  it("mode=local_server sends the REAL mu-engine-server AddRequest shape: {content, user, session} only", async () => {
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      const result = await client.add("hello", { user: "ada", session: "s1" });
      expect(transport.calls[0]?.method).toBe("POST");
      expect(transport.calls[0]?.path).toBe("/memories");
      expect(transport.calls[0]?.jsonBody).toEqual({
        content: "hello",
        user: "ada",
        session: "s1",
      });
      expect(result).toEqual(WRITE_RESULT_BODY);
    } finally {
      await client.close();
    }
  });

  it("mode=local_server sends importance_score but still never sends tier/visibility/subject/predicate/object/metadata (those would 422 extra_forbidden on the real server)", async () => {
    // CONTRACT CHANGE, deliberate: `importance_score` MOVED from the excluded set into the wire
    // body once the real mu-engine-server route started honouring it (it now threads to
    // `SurfaceFacade.add` -> the `DeterministicPromoteStage` importance>=threshold gate). While
    // the route dropped it, sending it was a pointless no-op AND omitting it meant no SDK caller
    // could ever get a memory promoted into MTM over the wire. Everything else stays excluded:
    // the real `AddRequest` still has no counterpart for tier/visibility/S/P/O/metadata, so those
    // would genuinely 422 `extra_forbidden`. This test now pins BOTH halves of that boundary.
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await client.add("hello", {
        tier: "mtm",
        importanceScore: 0.9,
        idempotencyKey: "key-1",
        localMemoryId: "lm-1",
        metadata: { k: "v" },
      });
      expect(transport.calls[0]?.jsonBody).toEqual({
        content: "hello",
        importance_score: 0.9,
      });
    } finally {
      await client.close();
    }
  });

  it("mode=local_server omits importance_score entirely when the caller does not supply one", async () => {
    // Backward compatibility guard: a caller that passes no `importanceScore` must still produce
    // a byte-identical body to the pre-change one (no explicit null, no default injected).
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await client.add("hello", { user: "u1" });
      expect(transport.calls[0]?.jsonBody).toEqual({ content: "hello", user: "u1" });
    } finally {
      await client.close();
    }
  });

  it("mode=local_server sends occurred_at (Date -> ISO-8601) on the wire (AD-312 parity)", async () => {
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await client.add("hello", { user: "u1", occurredAt: new Date("2023-05-07T00:00:00Z") });
      expect(transport.calls[0]?.jsonBody).toEqual({
        content: "hello",
        user: "u1",
        occurred_at: "2023-05-07T00:00:00.000Z",
      });
    } finally {
      await client.close();
    }
  });

  it("mode=local_server omits occurred_at when not supplied (byte-identical pre-AD-312 body)", async () => {
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await client.add("hello", { user: "u1" });
      expect(transport.calls[0]?.jsonBody).not.toHaveProperty("occurred_at");
    } finally {
      await client.close();
    }
  });

  it("legacy/shared (hosted) path SENDS occurred_at on the MemoryCreateRequest body (AD-346)", async () => {
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await client.add("hello", { occurredAt: new Date("2023-05-07T13:56:00Z") });
      expect(transport.calls[0]?.path).toBe("/memories");
      expect(transport.calls[0]?.jsonBody).toMatchObject({
        content: "hello",
        visibility: "shared",
        occurred_at: "2023-05-07T13:56:00.000Z",
      });
    } finally {
      await client.close();
    }
  });

  it("legacy/shared path accepts an ISO-8601 string and rejects an unparseable one before sending", async () => {
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await client.add("hello", { occurredAt: "2023-05-07T13:56:00Z" });
      expect(transport.calls[0]?.jsonBody).toMatchObject({
        occurred_at: "2023-05-07T13:56:00.000Z",
      });
      await expect(client.add("hello", { occurredAt: "not a date" })).rejects.toThrow();
      expect(transport.calls).toHaveLength(1);
    } finally {
      await client.close();
    }
  });

  it("legacy/shared path omits occurred_at when not supplied (byte-identical pre-AD-346 body)", async () => {
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await client.add("hello");
      expect(transport.calls[0]?.jsonBody).not.toHaveProperty("occurred_at");
    } finally {
      await client.close();
    }
  });

  it("legacy/shared path parses the hosted plane's write RECEIPT (not only the full row)", async () => {
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.add("hello", { occurredAt: new Date("2023-05-07T00:00:00Z") });
      expect((result as { memory_id: string }).memory_id).toBe(WRITE_RESULT_BODY.memory_id);
    } finally {
      await client.close();
    }
  });

  it("mode=local_server rejects visibility=/subject=/predicate=/object= — no shared plane configured", async () => {
    const transport = transportWith(201, WRITE_RESULT_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await expect(client.add("hello", { visibility: "shared" })).rejects.toBeInstanceOf(
        PlaneFieldRejectedError,
      );
      expect(transport.calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("legacy construction rejects user=/session= — no private plane configured", async () => {
    const transport = transportWith(201, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await expect(client.add("hello", { user: "ada" })).rejects.toBeInstanceOf(
        PlaneFieldRejectedError,
      );
      expect(transport.calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("legacy construction is unchanged: still sends MemoryCreateRequest, parses full MemoryResponse", async () => {
    const transport = transportWith(201, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.add("hello", { visibility: "shared" });
      expect(transport.calls[0]?.path).toBe("/memories");
      expect(transport.calls[0]?.jsonBody).toMatchObject({
        content: "hello",
        visibility: "shared",
      });
      expect((result as { id: string }).id).toBe("mem_1");
    } finally {
      await client.close();
    }
  });
});

describe("MemoryClient#recall — R3 reconciliation", () => {
  const RECALL_RESULT_BODY = {
    namespace: {
      org: "local",
      workspace: "local",
      user: "ada",
      session: "s1",
      visibility: "shared",
    },
    items: [],
    channels_run: { stm: true, mtm: true, ltm: true },
    degraded: null,
    generated_at: new Date().toISOString(),
  };

  it("mode=local_server sends {text, user, session, tier, limit} as BODY fields, no query params", async () => {
    const transport = transportWith(200, RECALL_RESULT_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await client.recall("find me", { user: "ada", session: "s1", tier: "mtm", limit: 7 });
      expect(transport.calls[0]?.method).toBe("POST");
      expect(transport.calls[0]?.path).toBe("/v1/memories/recall");
      expect(transport.calls[0]?.params).toBeUndefined();
      expect(transport.calls[0]?.jsonBody).toEqual({
        text: "find me",
        limit: 7,
        tier: "mtm",
        user: "ada",
        session: "s1",
      });
    } finally {
      await client.close();
    }
  });

  it("mode=local_server never sends channels/mode/persona/max_tokens/correlation_id (real RecallRequest has no such fields)", async () => {
    const transport = transportWith(200, RECALL_RESULT_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await client.recall("find me", { persona: "p1", maxTokens: 100, correlationId: "c1" });
      expect(transport.calls[0]?.jsonBody).toEqual({ text: "find me", limit: 10 });
    } finally {
      await client.close();
    }
  });

  it("legacy construction rejects user=/session= — no private plane configured", async () => {
    const transport = transportWith(200, RECALL_RESULT_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await expect(client.recall("find me", { user: "ada" })).rejects.toBeInstanceOf(
        PlaneFieldRejectedError,
      );
      expect(transport.calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("legacy construction is unchanged: tier still sent as a query param, not a body field", async () => {
    const transport = transportWith(200, RECALL_RESULT_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await client.recall("find me", { tier: "stm" });
      expect(transport.calls[0]?.params).toEqual({ tier: "stm" });
      expect(transport.calls[0]?.jsonBody).not.toHaveProperty("tier");
    } finally {
      await client.close();
    }
  });
});

describe("MemoryClient#consolidate — R3 reconciliation", () => {
  it("mode=local_server parses the real ConsolidateView response (noop, no generated_at)", async () => {
    const transport = transportWith(200, { facts_extracted: 3, added: 2, superseded: 1, noop: 1 });
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      const result = await client.consolidate({ limit: 10, user: "ada", session: "s1" });
      expect(transport.calls[0]?.method).toBe("POST");
      expect(transport.calls[0]?.path).toBe("/v1/memories/consolidate");
      expect(transport.calls[0]?.jsonBody).toEqual({ limit: 10, user: "ada", session: "s1" });
      expect(result).toEqual({ facts_extracted: 3, added: 2, superseded: 1, noop: 1 });
    } finally {
      await client.close();
    }
  });

  it("legacy construction rejects user=/session= — no private plane configured", async () => {
    const transport = transportWith(200, {
      facts_extracted: 0,
      added: 0,
      superseded: 0,
      generated_at: new Date().toISOString(),
    });
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      await expect(client.consolidate({ user: "ada" })).rejects.toBeInstanceOf(
        PlaneFieldRejectedError,
      );
      expect(transport.calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("legacy construction is unchanged: still parses ConsolidateResult (generated_at, no noop)", async () => {
    const now = new Date().toISOString();
    const transport = transportWith(200, {
      facts_extracted: 1,
      added: 1,
      superseded: 0,
      generated_at: now,
    });
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.consolidate({ limit: 5 });
      expect(transport.calls[0]?.jsonBody).toEqual({ limit: 5 });
      expect((result as { generated_at: Date }).generated_at).toBeInstanceOf(Date);
    } finally {
      await client.close();
    }
  });
});

describe("MemoryClient#share — plane-gating", () => {
  it("mode=local_server with no shared= rejects visibility= — no shared plane configured", async () => {
    const transport = transportWith(200, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({
      mode: "local_server",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      await expect(client.share("mem_1", { visibility: "shared" })).rejects.toBeInstanceOf(
        PlaneFieldRejectedError,
      );
      expect(transport.calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("legacy construction (unconditionally shared-plane) sends the request", async () => {
    const transport = transportWith(200, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.share("mem_1", { visibility: "shared" });
      expect(result.id).toBe("mem_1");
      expect(transport.calls[0]?.method).toBe("POST");
      expect(transport.calls[0]?.path).toBe("/v1/memories/mem_1/share");
      expect(transport.calls[0]?.jsonBody).toEqual({ visibility: "shared" });
    } finally {
      await client.close();
    }
  });

  it("mode=remote (shared plane IS the primary plane) sends the request via the primary transport", async () => {
    const transport = transportWith(200, MEMORY_RESPONSE_BODY);
    const client = new MemoryClient({
      mode: "remote",
      endpoint: "http://unit-test.invalid",
      auth: FAKE_AUTH,
      transport,
    });
    try {
      const result = await client.share("mem_1", { visibility: "shared" });
      expect(result.id).toBe("mem_1");
      expect(transport.calls[0]?.path).toBe("/v1/memories/mem_1/share");
    } finally {
      await client.close();
    }
  });
});

describe("MemoryClient#promote / #demote / #update / #delete — REAL wire verbs (item 5)", () => {
  it("promote() POSTs to the real route and returns a MemoryVerbResult", async () => {
    const transport = transportWith(200, {
      memory_id: "mem_1",
      verb: "promote",
      from_tier: "stm",
      to_tier: "mtm",
      tiers_affected: ["mtm"],
    });
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.promote("mem_1", { toTier: "mtm" });
      expect(result.verb).toBe("promote");
      expect(result.to_tier).toBe("mtm");
      expect(transport.calls[0]?.method).toBe("POST");
      expect(transport.calls[0]?.path).toBe("/v1/memories/mem_1/promote");
      expect(transport.calls[0]?.jsonBody).toMatchObject({ to_tier: "mtm" });
    } finally {
      await client.close();
    }
  });

  it("demote() POSTs to the real route", async () => {
    const transport = transportWith(200, {
      memory_id: "mem_1",
      verb: "demote",
      from_tier: "mtm",
      to_tier: "stm",
    });
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.demote("mem_1", { toTier: "stm" });
      expect(result.verb).toBe("demote");
      expect(transport.calls[0]?.path).toBe("/v1/memories/mem_1/demote");
    } finally {
      await client.close();
    }
  });

  it("update() PUTs new content and returns the new memory", async () => {
    const transport = transportWith(200, {
      memory_id: "mem_new",
      verb: "update",
      superseded_id: "mem_1",
    });
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.update("mem_1", "Ada lives in Berlin");
      expect(result.memory_id).toBe("mem_new");
      expect(result.superseded_id).toBe("mem_1");
      expect(transport.calls[0]?.method).toBe("PUT");
      expect(transport.calls[0]?.path).toBe("/memories/mem_1");
      expect(transport.calls[0]?.jsonBody).toMatchObject({ new_content: "Ada lives in Berlin" });
    } finally {
      await client.close();
    }
  });

  it("delete() sends DELETE and returns a soft-delete receipt", async () => {
    const transport = transportWith(200, {
      memory_id: "mem_1",
      verb: "delete",
      invalidated: true,
      tiers_affected: ["stm"],
    });
    const client = new MemoryClient({ transport, auth: FAKE_AUTH });
    try {
      const result = await client.delete("mem_1");
      expect(result.verb).toBe("delete");
      expect(result.invalidated).toBe(true);
      expect(transport.calls[0]?.method).toBe("DELETE");
      expect(transport.calls[0]?.path).toBe("/memories/mem_1");
    } finally {
      await client.close();
    }
  });
});
