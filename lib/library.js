const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MESSAGE_ID_PATTERN = /^[a-z]{3}-\d{3}$/;

function normalizeContent(content) {
  return String(content).replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trimEnd();
}

function computeContentHash(content) {
  return crypto.createHash("sha256").update(normalizeContent(content), "utf8").digest("hex");
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }

  Object.freeze(value);
  for (const item of Object.values(value)) {
    deepFreeze(item);
  }
  return value;
}

function loadLibrary(contentDir = path.join(__dirname, "..", "content")) {
  const manifestPath = path.join(contentDir, "manifest.json");
  const manifest = readJson(manifestPath);

  if (!manifest || !Array.isArray(manifest.situations) || manifest.situations.length === 0) {
    throw new Error("content/manifest.json must include a non-empty situations array");
  }

  const messageById = {};
  const hashById = {};
  const activeMessagesBySituation = {};

  let totalCount = 0;

  for (const situation of manifest.situations) {
    const filePath = path.join(contentDir, `${situation}.json`);
    const file = readJson(filePath);

    if (!file || file.situation !== situation) {
      throw new Error(`${filePath} has an invalid situation field`);
    }

    if (!Array.isArray(file.messages)) {
      throw new Error(`${filePath} is missing a messages array`);
    }

    activeMessagesBySituation[situation] = [];

    for (const message of file.messages) {
      if (!message || typeof message !== "object") {
        throw new Error(`${filePath} contains an invalid message entry`);
      }

      if (typeof message.id !== "string" || !MESSAGE_ID_PATTERN.test(message.id)) {
        throw new Error(`Invalid message id: ${message.id}`);
      }

      if (messageById[message.id]) {
        throw new Error(`Duplicate message id: ${message.id}`);
      }

      if (message.status !== "active" && message.status !== "deprecated") {
        throw new Error(`Message ${message.id} has invalid status: ${message.status}`);
      }

      if (typeof message.content !== "string" || message.content.trim().length === 0) {
        throw new Error(`Message ${message.id} has empty content`);
      }

      const normalizedMessage = {
        id: message.id,
        situation,
        status: message.status,
        content: message.content,
        added_in: typeof message.added_in === "string" ? message.added_in : manifest.library_version,
      };

      messageById[message.id] = normalizedMessage;
      hashById[message.id] = computeContentHash(message.content);

      if (message.status === "active") {
        activeMessagesBySituation[situation].push(normalizedMessage);
      }

      totalCount += 1;
    }
  }

  if (Number.isInteger(manifest.message_count) && manifest.message_count !== totalCount) {
    throw new Error(
      `Manifest message_count (${manifest.message_count}) does not match actual count (${totalCount})`,
    );
  }

  const library = {
    manifest: {
      library_version: manifest.library_version,
      situations: [...manifest.situations],
      message_count: totalCount,
      last_updated: manifest.last_updated,
    },
    messageById,
    hashById,
    activeMessagesBySituation,
  };

  return deepFreeze(library);
}

function selectMessage(library, situation, session) {
  const candidates = library.activeMessagesBySituation[situation];
  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new Error(`No active messages for situation: ${situation}`);
  }

  if (!session || !Array.isArray(session.history) || session.history.length === 0) {
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  const recentCount = Math.max(1, Math.floor(candidates.length / 2));
  const recent = session.history.slice(-recentCount);
  const available = candidates.filter((message) => !recent.includes(message.id));
  const pool = available.length > 0 ? available : candidates;

  return pool[Math.floor(Math.random() * pool.length)];
}

module.exports = {
  loadLibrary,
  selectMessage,
  normalizeContent,
  computeContentHash,
};
