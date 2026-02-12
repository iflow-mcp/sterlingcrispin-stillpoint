const http = require("http");

const { loadConfig } = require("../config");
const { createApp, createMcpHandler, createStillpoint } = require("../server");

function requestJson(port, method, route, payload, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const body = payload ? JSON.stringify(payload) : null;
    const headers = body
      ? {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          ...extraHeaders,
        }
      : { ...extraHeaders };

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: route,
        method,
        headers,
      },
      (res) => {
        let responseBody = "";
        res.on("data", (chunk) => {
          responseBody += chunk;
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            json: responseBody ? JSON.parse(responseBody) : null,
          });
        });
      },
    );

    req.on("error", reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}

function makeConfig(overrides = {}) {
  return loadConfig({
    PORT: "3000",
    ENABLE_FEEDBACK: "false",
    LOGS: "false",
    RATE_LIMIT_MAX_PER_WINDOW: "1",
    RATE_LIMIT_WINDOW_MS: "120000",
    LOG_HASH_SECRET: "test-secret",
    ...overrides,
  });
}

describe("mcp streamable http api", () => {
  let server;
  let port;

  beforeEach(async () => {
    const app = createApp({ config: makeConfig() });

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        port = server.address().port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  test("POST /mcp initialize assigns a session", async () => {
    const response = await requestJson(port, "POST", "/stillpoint/mcp", {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });

    expect(response.status).toBe(200);
    expect(response.headers["mcp-session-id"]).toBeTruthy();
    expect(response.json.result.protocolVersion).toBe("2024-11-05");
  });

  test("POST /mcp tools/list and tools/call reflect works with session header", async () => {
    const init = await requestJson(port, "POST", "/stillpoint/mcp", {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    const sessionId = init.headers["mcp-session-id"];

    const toolsList = await requestJson(
      port,
      "POST",
      "/stillpoint/mcp",
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      },
      {
        "Mcp-Session-Id": sessionId,
      },
    );

    expect(toolsList.status).toBe(200);
    const toolNames = toolsList.json.result.tools.map((tool) => tool.name);
    expect(toolNames).toContain("reflect");
    expect(toolNames).toContain("feedback");
    expect(toolNames).toContain("library_info");
    expect(toolNames).toContain("health");

    const reflect = await requestJson(
      port,
      "POST",
      "/stillpoint/mcp",
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "reflect",
          arguments: {
            situation: "difficulty",
            session_name: "session-a",
          },
        },
      },
      {
        "Mcp-Session-Id": sessionId,
      },
    );

    expect(reflect.status).toBe(200);
    expect(reflect.json.result.structuredContent.id).toMatch(/^dif-\d{3}$/);
    expect(reflect.json.result.structuredContent.situation).toBe("difficulty");
    expect(reflect.json.result.structuredContent.content_hash).toHaveLength(64);
  });

  test("POST /mcp without session header rejects non-initialize requests", async () => {
    const response = await requestJson(port, "POST", "/stillpoint/mcp", {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    });

    expect(response.status).toBe(400);
    expect(response.json.error.code).toBe(-32001);
  });

  test("GET /mcp returns 405 when SSE streaming is disabled", async () => {
    const response = await requestJson(port, "GET", "/stillpoint/mcp");
    expect(response.status).toBe(405);
  });

  test("DELETE /mcp closes the MCP session", async () => {
    const init = await requestJson(port, "POST", "/stillpoint/mcp", {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    });
    const sessionId = init.headers["mcp-session-id"];

    const deleted = await requestJson(port, "DELETE", "/stillpoint/mcp", null, {
      "Mcp-Session-Id": sessionId,
    });
    expect(deleted.status).toBe(204);

    const toolsList = await requestJson(
      port,
      "POST",
      "/stillpoint/mcp",
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      },
      {
        "Mcp-Session-Id": sessionId,
      },
    );
    expect(toolsList.status).toBe(404);
  });
});

describe("mcp tools", () => {
  let stillpoint;
  let handle;

  beforeEach(() => {
    stillpoint = createStillpoint({ config: makeConfig() });
    handle = createMcpHandler(stillpoint);
  });

  afterEach(async () => {
    await stillpoint.close();
  });

  test("initialize and list tools", () => {
    const init = handle({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });

    expect(init.result.protocolVersion).toBe("2024-11-05");

    const toolsList = handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });

    const toolNames = toolsList.result.tools.map((tool) => tool.name);
    expect(toolNames).toContain("reflect");
    expect(toolNames).toContain("feedback");
    expect(toolNames).toContain("library_info");
    expect(toolNames).toContain("health");
  });

  test("tools/call reflect returns structured content", () => {
    handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });

    const response = handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "reflect",
        arguments: {
          situation: "difficulty",
          session_name: "session-a",
        },
      },
    });

    expect(response.result.isError).toBeUndefined();
    expect(response.result.structuredContent.id).toMatch(/^dif-\d{3}$/);
    expect(response.result.structuredContent.situation).toBe("difficulty");
    expect(response.result.structuredContent.content_hash).toHaveLength(64);
  });

  test("tools/call feedback returns error result when disabled", () => {
    handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });

    const response = handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "feedback",
        arguments: {
          reflection_id: "dif-001",
          session_name: "session-a",
          structured: { felt_relevant: true },
        },
      },
    });

    expect(response.result.isError).toBe(true);
    expect(response.result.structuredContent.error).toBe("feedback_disabled");
  });
});

describe("feedback rate limiting", () => {
  let stillpoint;
  let handle;

  beforeEach(() => {
    stillpoint = createStillpoint({
      config: makeConfig({ ENABLE_FEEDBACK: "true" }),
    });
    handle = createMcpHandler(stillpoint);
  });

  afterEach(async () => {
    await stillpoint.close();
  });

  test("feedback shares rate limit counter with reflect", () => {
    handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });

    handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "reflect",
        arguments: { situation: "difficulty", session_name: "session-rl" },
      },
    });

    const fb = handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "feedback",
        arguments: { reflection_id: "dif-001", session_name: "session-rl" },
      },
    });

    expect(fb.result.isError).toBe(true);
    expect(fb.result.structuredContent.error).toBe("rate_limited");
  });
});
