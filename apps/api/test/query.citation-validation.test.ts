import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { PostgresRetrievalRow } from "@evidencerag/retrieval";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { AppConfigService } from "../src/config/app.config";
import { PG_POOL, type PgPool } from "../src/database/database.module";

const question = "What color is the archive lantern?";
const answer = "The archive lantern is blue.";
const providerBaseUrl = "https://provider.example/v1";
const selectedRow: PostgresRetrievalRow = {
  document_id: "synthetic-archive-guide",
  document_title: "Archive Guide",
  source_type: "public-doc",
  document_version: "v2",
  chunk_id: "synthetic-archive-guide#chunk-001",
  heading_path: ["Archive Lantern Color"],
  normalized_text: answer,
  content_hash: "synthetic-current",
  chunk_version: "v2",
  lexical_rank: 1,
  vector_rank: 1,
  retrieval_score: 0.032
};
const staleRow: PostgresRetrievalRow = {
  ...selectedRow,
  document_id: "synthetic-old-archive-guide",
  document_version: "v1",
  chunk_id: "synthetic-old-archive-guide#chunk-001",
  content_hash: "synthetic-stale",
  chunk_version: "v1",
  lexical_rank: 2,
  vector_rank: 2,
  retrieval_score: 0.031,
  freshness_score: 0.2
};

let app: INestApplication | undefined;

afterEach(async () => {
  try {
    await app?.close();
  } finally {
    app = undefined;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

describe("POST /query citation validation", () => {
  it.each([
    {
      name: "returns the answer with a selected citation",
      row: selectedRow,
      expectedGeneration: {
        status: "answered",
        answer,
        claims: [
          {
            id: "claim-1",
            text: answer,
            citations: [{ documentId: selectedRow.document_id, chunkId: selectedRow.chunk_id, quote: answer }]
          }
        ]
      }
    },
    {
      name: "withholds the answer with an unselected citation",
      row: staleRow,
      expectedGeneration: {
        status: "rejected",
        reason: "citation_validation_failed",
        message: `Provider cited a chunk outside the selected context: ${staleRow.chunk_id}.`
      }
    }
  ])("$name", async ({ row, expectedGeneration }) => {
    vi.spyOn(AppConfigService.prototype, "queryMode", "get").mockReturnValue("postgres");
    vi.spyOn(AppConfigService.prototype, "apiAuthToken", "get").mockReturnValue(undefined);
    vi.spyOn(AppConfigService.prototype, "providerEnv", "get").mockReturnValue({
      LLM_PROVIDER: "openai-compatible",
      OPENAI_API_KEY: "<OPENAI_API_KEY>",
      OPENAI_BASE_URL: providerBaseUrl
    });

    const fetchProvider = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `${providerBaseUrl}/embeddings`) {
        return Response.json({ data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }] });
      }
      if (url === `${providerBaseUrl}/chat/completions`) {
        const body = String(init?.body);
        expect(body).toContain(selectedRow.chunk_id);
        expect(body).not.toContain(staleRow.chunk_id);
        const citations = [{ documentId: row.document_id, chunkId: row.chunk_id }];
        const content = JSON.stringify({ answer, claims: [{ id: "claim-1", text: answer, citations }] });
        return Response.json({ choices: [{ message: { content } }] });
      }
      throw new Error(`Unexpected provider request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchProvider);

    app = await NestFactory.create(AppModule, { logger: false });
    vi.spyOn(app.get<PgPool>(PG_POOL), "query").mockImplementation(async (sql) => {
      if (sql.includes("websearch_to_tsquery")) {
        return { rows: [selectedRow, staleRow] };
      }
      if (sql.includes("INSERT INTO query_traces")) {
        return { rows: [] };
      }
      throw new Error("Unexpected database query");
    });
    configureApp(app);
    await app.init();

    const response = await request(app.getHttpServer()).post("/query").send({ question }).expect(201);

    expect(fetchProvider.mock.calls.map(([url]) => url)).toEqual([
      `${providerBaseUrl}/embeddings`,
      `${providerBaseUrl}/chat/completions`
    ]);
    expect(response.body.trace.selectedChunkIds).toEqual([selectedRow.chunk_id]);
    expect(response.body.trace.rejected).toContainEqual({ chunkId: staleRow.chunk_id, reason: "stale_source" });
    expect(response.body.generation).toEqual(expectedGeneration);
    expect(response.body.trace.generation).toEqual(expectedGeneration);
  });
});
