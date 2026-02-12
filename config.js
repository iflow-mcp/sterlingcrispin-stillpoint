const crypto = require("crypto");
const os = require("os");
const path = require("path");

require("dotenv").config();

function parseBoolean(value, defaultValue) {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  if (value === true || value === "true") {
    return true;
  }
  if (value === false || value === "false") {
    return false;
  }
  throw new Error(`Invalid boolean value: ${value}`);
}

function parseInteger(value, defaultValue, name, min) {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new Error(`${name} must be an integer >= ${min}`);
  }
  return parsed;
}

function parseSqlitePath(value) {
  if (value === undefined || value === null || value === "") {
    return path.join(os.homedir(), ".stillpoint", "stillpoint.db");
  }

  const trimmed = String(value).trim();
  if (trimmed === "~") {
    return os.homedir();
  }
  if (trimmed.startsWith("~/")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function loadConfig(env = process.env) {
  const port = parseInteger(env.PORT, 3000, "PORT", 1);
  const logsEnabled = parseBoolean(env.LOGS, true);

  const config = {
    port,
    allowReflectionIds: parseBoolean(env.ALLOW_REFLECTION_IDS, true),
    enableFeedback: parseBoolean(env.ENABLE_FEEDBACK, true),
    logsEnabled,

    rateLimitWindowMs: parseInteger(env.RATE_LIMIT_WINDOW_MS, 120000, "RATE_LIMIT_WINDOW_MS", 1),
    rateLimitMaxPerWindow: parseInteger(env.RATE_LIMIT_MAX_PER_WINDOW, 10, "RATE_LIMIT_MAX_PER_WINDOW", 1),

    maxHttpMcpSessions: parseInteger(env.MAX_HTTP_MCP_SESSIONS, 0, "MAX_HTTP_MCP_SESSIONS", 0),

    feedbackMaxFreeformLength: parseInteger(
      env.FEEDBACK_MAX_FREEFORM_LENGTH,
      500,
      "FEEDBACK_MAX_FREEFORM_LENGTH",
      1,
    ),
    feedbackMaxStructuredLength: parseInteger(
      env.FEEDBACK_MAX_STRUCTURED_LENGTH,
      2048,
      "FEEDBACK_MAX_STRUCTURED_LENGTH",
      1,
    ),

    logHashSecret:
      env.LOG_HASH_SECRET && String(env.LOG_HASH_SECRET).trim().length > 0
        ? String(env.LOG_HASH_SECRET).trim()
        : crypto.randomBytes(32).toString("hex"),

    cfOriginSecret:
      env.CF_ORIGIN_SECRET && String(env.CF_ORIGIN_SECRET).trim().length > 0
        ? String(env.CF_ORIGIN_SECRET).trim()
        : null,

    databaseUrl: env.DATABASE_URL && String(env.DATABASE_URL).trim().length > 0 ? String(env.DATABASE_URL).trim() : null,
    sqlitePath: parseSqlitePath(env.SQLITE_PATH),
  };

  return Object.freeze(config);
}

module.exports = {
  loadConfig,
};
