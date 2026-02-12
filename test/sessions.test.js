const { createSessionManager } = require("../lib/sessions");

function makeConfig(overrides = {}) {
  return {
    logHashSecret: "test-secret",
    rateLimitWindowMs: 1000,
    rateLimitMaxPerWindow: 1,
    ...overrides,
  };
}

describe("sessions", () => {
  test("hashes session ids deterministically", () => {
    const manager = createSessionManager(makeConfig());
    const first = manager.hashSessionId("abc");
    const second = manager.hashSessionId("abc");

    expect(first).toBe(second);
    expect(first).toHaveLength(64);

    manager.stop();
  });

  test("enforces per-window rate limit", () => {
    const manager = createSessionManager(makeConfig());
    const hash = manager.hashSessionId("session-1");
    const session = manager.getOrCreateSession(hash, 1000);

    let gate = manager.evaluateRequest(session, 1000);
    expect(gate.allowed).toBe(true);
    manager.recordDelivery(session, "dif-001");

    gate = manager.evaluateRequest(session, 1100);
    expect(gate.allowed).toBe(false);
    expect(gate.reason).toBe("rate_limit");

    manager.stop();
  });

  test("resets the window after the configured interval", () => {
    const manager = createSessionManager(makeConfig());
    const hash = manager.hashSessionId("session-2");
    const session = manager.getOrCreateSession(hash, 1000);

    let gate = manager.evaluateRequest(session, 1000);
    expect(gate.allowed).toBe(true);
    manager.recordDelivery(session, "dif-001", 1000);

    gate = manager.evaluateRequest(session, 1100);
    expect(gate.allowed).toBe(false);
    expect(gate.reason).toBe("rate_limit");

    gate = manager.evaluateRequest(session, 2101);
    expect(gate.allowed).toBe(true);

    manager.stop();
  });
});
