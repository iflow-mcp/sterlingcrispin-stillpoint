const crypto = require("crypto");

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const MAX_SESSIONS = 10000;

function createSession(sessionHash, nowMs) {
  return {
    session_hash: sessionHash,
    created_at: nowMs,
    last_seen_at: nowMs,
    call_count: 0,
    calls_in_current_window: 0,
    window_start: nowMs,
    history: [],
    last_served_id: null,
  };
}

function createSessionManager(config) {
  const sessions = new Map();

  const cleanupTimer = setInterval(() => {
    const nowMs = Date.now();
    for (const [key, session] of sessions.entries()) {
      const lastSeen = session.last_seen_at || session.created_at;
      if (nowMs - lastSeen > SESSION_TTL_MS) {
        sessions.delete(key);
      }
    }
  }, CLEANUP_INTERVAL_MS);

  if (typeof cleanupTimer.unref === "function") {
    cleanupTimer.unref();
  }

  function hashSessionId(sessionId) {
    return crypto
      .createHmac("sha256", config.logHashSecret)
      .update(String(sessionId), "utf8")
      .digest("hex");
  }

  function getSession(sessionHash) {
    return sessions.get(sessionHash) || null;
  }

  function getOrCreateSession(sessionHash, nowMs = Date.now()) {
    let session = sessions.get(sessionHash);
    if (!session) {
      if (sessions.size >= MAX_SESSIONS) {
        return null;
      }
      session = createSession(sessionHash, nowMs);
      sessions.set(sessionHash, session);
    }
    return session;
  }

  function evaluateRequest(session, nowMs = Date.now()) {
    if (!session) {
      return { allowed: true, reason: null };
    }

    session.last_seen_at = nowMs;

    if (nowMs - session.window_start >= config.rateLimitWindowMs) {
      session.window_start = nowMs;
      session.calls_in_current_window = 0;
    }

    if (session.calls_in_current_window >= config.rateLimitMaxPerWindow) {
      return { allowed: false, reason: "rate_limit" };
    }

    return { allowed: true, reason: null };
  }

  function recordDelivery(session, reflectionId, nowMs = Date.now()) {
    if (!session) {
      return null;
    }

    session.last_seen_at = nowMs;
    session.call_count += 1;
    session.calls_in_current_window += 1;
    session.last_served_id = reflectionId;
    session.history.push(reflectionId);

    if (session.history.length > 100) {
      session.history.shift();
    }

    return session.call_count;
  }

  function recordCall(session, nowMs = Date.now()) {
    if (!session) {
      return null;
    }
    session.last_seen_at = nowMs;
    session.call_count += 1;
    session.calls_in_current_window += 1;
    return session.call_count;
  }

  function stop() {
    clearInterval(cleanupTimer);
  }

  return {
    hashSessionId,
    getSession,
    getOrCreateSession,
    evaluateRequest,
    recordDelivery,
    recordCall,
    stop,
    getSessionCount: () => sessions.size,
  };
}

module.exports = {
  createSessionManager,
};
