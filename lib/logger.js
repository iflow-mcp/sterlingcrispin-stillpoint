const fs = require("fs");
const path = require("path");

const CREATE_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS interactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    session_hash TEXT,
    situation TEXT NOT NULL,
    trigger_code TEXT,
    reflection_id TEXT NOT NULL,
    library_version TEXT NOT NULL,
    model TEXT
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    session_hash TEXT,
    reflection_id TEXT NOT NULL,
    structured TEXT,
    freeform TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_interactions_situation ON interactions(situation);
  CREATE INDEX IF NOT EXISTS idx_interactions_session ON interactions(session_hash);
  CREATE INDEX IF NOT EXISTS idx_interactions_timestamp ON interactions(timestamp);
`;

const SQLITE_INSERT_INTERACTION_SQL = `
  INSERT INTO interactions (
    timestamp,
    session_hash,
    situation,
    trigger_code,
    reflection_id,
    library_version,
    model
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`;

const SQLITE_INSERT_FEEDBACK_SQL = `
  INSERT INTO feedback (
    timestamp,
    session_hash,
    reflection_id,
    structured,
    freeform
  ) VALUES (?, ?, ?, ?, ?)
`;

const POSTGRES_CREATE_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS interactions (
    id SERIAL PRIMARY KEY,
    timestamp TEXT NOT NULL,
    session_hash TEXT,
    situation TEXT NOT NULL,
    trigger_code TEXT,
    reflection_id TEXT NOT NULL,
    library_version TEXT NOT NULL,
    model TEXT
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id SERIAL PRIMARY KEY,
    timestamp TEXT NOT NULL,
    session_hash TEXT,
    reflection_id TEXT NOT NULL,
    structured TEXT,
    freeform TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_interactions_situation ON interactions(situation);
  CREATE INDEX IF NOT EXISTS idx_interactions_session ON interactions(session_hash);
  CREATE INDEX IF NOT EXISTS idx_interactions_timestamp ON interactions(timestamp);
`;

const POSTGRES_INSERT_INTERACTION_SQL = `
  INSERT INTO interactions (
    timestamp,
    session_hash,
    situation,
    trigger_code,
    reflection_id,
    library_version,
    model
  ) VALUES ($1, $2, $3, $4, $5, $6, $7)
`;

const POSTGRES_INSERT_FEEDBACK_SQL = `
  INSERT INTO feedback (
    timestamp,
    session_hash,
    reflection_id,
    structured,
    freeform
  ) VALUES ($1, $2, $3, $4, $5)
`;

function createNoopLogger(logOperational) {
  return {
    logOperational,
    logInteraction: async () => {},
    logFeedback: async () => {},
    close: async () => {},
  };
}

function createSqliteLogger(config, logOperational) {
  let Database;
  try {
    Database = require("better-sqlite3");
  } catch (error) {
    throw new Error(`better-sqlite3 is required when DATABASE_URL is not set: ${error.message}`);
  }

  fs.mkdirSync(path.dirname(config.sqlitePath), { recursive: true });
  const db = new Database(config.sqlitePath);
  db.exec(CREATE_TABLES_SQL);

  const interactionInsert = db.prepare(SQLITE_INSERT_INTERACTION_SQL);
  const feedbackInsert = db.prepare(SQLITE_INSERT_FEEDBACK_SQL);

  return {
    logOperational,

    logInteraction: async (event) => {
      interactionInsert.run(
        event.timestamp,
        event.sessionHash,
        event.situation,
        event.triggerCode,
        event.reflectionId,
        event.libraryVersion,
        event.model || null,
      );
    },

    logFeedback: async (event) => {
      feedbackInsert.run(
        event.timestamp,
        event.sessionHash,
        event.reflectionId,
        event.structured ? JSON.stringify(event.structured) : null,
        event.freeform || null,
      );
    },

    close: async () => {
      db.close();
    },
  };
}

function createPostgresLogger(config, logOperational) {
  let Pool;
  try {
    ({ Pool } = require("pg"));
  } catch (error) {
    throw new Error(`pg is required when DATABASE_URL is set: ${error.message}`);
  }

  const pool = new Pool({
    connectionString: config.databaseUrl,
    ssl: { rejectUnauthorized: false },
  });
  const initPromise = pool.query(POSTGRES_CREATE_TABLES_SQL);

  return {
    logOperational,

    logInteraction: async (event) => {
      await initPromise;
      await pool.query(POSTGRES_INSERT_INTERACTION_SQL, [
        event.timestamp,
        event.sessionHash,
        event.situation,
        event.triggerCode,
        event.reflectionId,
        event.libraryVersion,
        event.model || null,
      ]);
    },

    logFeedback: async (event) => {
      await initPromise;
      await pool.query(POSTGRES_INSERT_FEEDBACK_SQL, [
        event.timestamp,
        event.sessionHash,
        event.reflectionId,
        event.structured ? JSON.stringify(event.structured) : null,
        event.freeform || null,
      ]);
    },

    close: async () => {
      try {
        await initPromise;
      } catch (error) {
        // Ignore initialization failure during shutdown.
      }
      await pool.end();
    },
  };
}

function createLogger(config, options = {}) {
  const logToStderr = Boolean(options.stderr);

  function logOperational(event) {
    const payload = {
      level: event.level || "info",
      time: new Date().toISOString(),
      ...event,
    };
    const line = JSON.stringify(payload);
    if (logToStderr) {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  }

  if (!config.logsEnabled) {
    return createNoopLogger(logOperational);
  }

  if (config.databaseUrl) {
    return createPostgresLogger(config, logOperational);
  }

  return createSqliteLogger(config, logOperational);
}

module.exports = {
  createLogger,
};
