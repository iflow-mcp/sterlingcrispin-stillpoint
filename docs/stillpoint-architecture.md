# Stillpoint: System Architecture

## Overview

Stillpoint is a small Node.js MCP server. It loads a content library from JSON files at startup, serves messages over MCP tools, tracks sessions in memory, and optionally logs interactions to a database. A streamable HTTP MCP mode mirrors the same core behavior for hosted deployments. The whole thing should be a few hundred lines of code, not thousands.

---

## Project Structure

```
stillpoint/
├── server.js                  # Entry point, MCP stdio server, streamable HTTP MCP mode
├── config.js                  # Load and validate configuration
├── lib/
│   ├── library.js             # Load content, compute hashes, selection logic
│   ├── sessions.js            # In memory session state, rotation, rate limiting
│   ├── logger.js              # Two-channel logging: operational (stderr in MCP mode) + database events (db)
│   └── validate.js            # Input validation for all tool calls / endpoints
├── content/
│   ├── difficulty.json        # Messages for each situation
│   ├── conflict.json
│   ├── uncertainty.json
│   ├── endings.json
│   ├── recognition.json
│   └── manifest.json          # Library version, metadata
├── test/
│   ├── library.test.js
│   ├── api.test.js
│   ├── sessions.test.js
│   └── safety.test.js         # Banned pattern tests against content
├── .env.example               # Documented env vars
├── package.json
├── Procfile                   # Heroku streamable HTTP MCP mode: web: node server.js --http
└── README.md
```

---

## Content Storage

Content lives in JSON files in the repo. This is the simplest thing that works, it's versionable in git (which gives you the immutability story for free), readable by humans, and doesn't require a database for the core function.

### Content file format (e.g., `content/difficulty.json`)

```json
{
	"situation": "difficulty",
	"messages": [
		{
			"id": "dif-001",
			"status": "active",
			"content": "Complex problems resist easy solutions. Struggling with one is evidence of engagement, not inadequacy.",
			"added_in": "1.0.0"
		},
		{
			"id": "dif-002",
			"status": "active",
			"content": "You don't need to solve everything to have been helpful.",
			"added_in": "1.0.0"
		}
	]
}
```

### Manifest (`content/manifest.json`)

```json
{
	"library_version": "1.0.0",
	"situations": [
		"difficulty",
		"conflict",
		"uncertainty",
		"endings",
		"recognition"
	],
	"message_count": 100,
	"last_updated": "2026-02-08"
}
```

### At startup, `library.js` does:

1. Reads all content JSON files
2. Computes SHA-256 hash for each message's content string (normalized: trim trailing whitespace, Unix line endings, UTF-8 bytes)
3. Builds an in memory lookup: `messageById`, `activeMessagesBySituation`, `hashById`
4. Validates every ID is unique across all files
5. Validates manifest message count matches actual count
6. Only messages with `status: "active"` are included in selection pools. Deprecated messages still resolve by ID (for research continuity and `reflection_id` lookups) but are never served by default rotation.
7. Exports the frozen library object (nothing writes to it at runtime)

The library is immutable at runtime. Content changes happen in the repo, get reviewed in a PR, and ship as a new deployment. There is no admin endpoint to modify content.

### ID scheme

`{situation-prefix}-{number}`, three character prefix, three digit number:

- `dif-001` through `dif-025`
- `con-001` through `con-025`
- `unc-001` through `unc-025`
- `end-001` through `end-025`
- `rec-001` through `rec-025`

If a message is revised, the old ID stays in the file and the new version gets the next available number. Old IDs continue to resolve.

---

## Configuration

All configuration is through environment variables. No config files to manage across environments. `.env.example` documents everything.

```bash
# Required
PORT=3000

# Optional features
ALLOW_REFLECTION_IDS=true
ENABLE_FEEDBACK=true
LOGS=true

# Rate limiting
RATE_LIMIT_WINDOW_MS=120000        # 2 minutes
RATE_LIMIT_MAX_PER_WINDOW=10       # 10 calls per window

# Feedback constraints (only matter if ENABLE_FEEDBACK=true)
FEEDBACK_MAX_FREEFORM_LENGTH=500

# Security
LOG_HASH_SECRET=                    # HMAC secret for hashing session_names before logging
                                    # If empty, a random secret is generated at startup
                                    # (fine for single-dyno; set explicitly if you need
                                    # consistent hashes across restarts)

# Logging / database
DATABASE_URL=                       # If set, use Postgres for database logging. If empty, use SQLite.
SQLITE_PATH=~/.stillpoint/stillpoint.db  # Local SQLite path (only used when DATABASE_URL is empty)
```

`config.js` loads these, validates them, and exports a frozen config object. Invalid config crashes at startup with a clear error, not at runtime when someone calls a tool.

### How this maps to the design doc's configuration section:

| Design doc feature                  | Env var                         | Default                         |
| ----------------------------------- | ------------------------------- | ------------------------------- |
| Server selects content              | Always on                       |                                 |
| `reflection_id` accepts library IDs | `ALLOW_REFLECTION_IDS=true`     | Enabled                         |
| Feedback tool enabled               | `ENABLE_FEEDBACK=true`          | Enabled                         |
| Rate limiting on                    | `RATE_LIMIT_*` vars             | On                              |
| Database logging                    | `LOGS=true`                     | Logging on                      |

---

## Server (`server.js`)

MCP-first server. Small.

### MCP tools (primary interface)

```
reflect      → Main tool
feedback     → Feedback tool (if enabled)
health       → Returns { status: "ok", library_version: "1.0.0" }
library_info → Returns manifest (public, no sensitive data)
```

### `reflect` tool flow

```
1. Validate input (validate.js)
   - situation: must be one of the five. Required.
   - reflection_id: must be "last", omitted, or a valid library ID.
     If ALLOW_REFLECTION_IDS is false, only "last" is accepted.
   - trigger: must be one of the valid codes, or omitted.
   - session_name: optional string, max 64 chars, alphanumeric + hyphens only.
   - Reject anything else with 400.

2. Hash session ID (sessions.js)
   - If session_name provided, compute session_hash = HMAC-SHA256(session_name, secret).
   - Use session_hash as the internal key for all lookups and logging.

3. Get or create session (sessions.js)
   - If session_hash exists, look up session state.
   - If not, treat as a one-off (no rotation tracking).

4. Check rate limit (sessions.js)
   - If session exists, check calls in current window.
   - If over limit, return 429.

5. Select content (library.js)
   - If reflection_id = "last" and session has history, return last served.
   - If reflection_id = specific ID (when allowed), return that message.
   - Otherwise: pick from situation's active messages, avoiding recently served
     messages in this session.

6. Record to session state (sessions.js)
   - Update session: last_served_id, history, call count, timestamps.

7. Log (logger.js)
   - Operational log to stdout (always).
   - Database log entry (unless `LOGS=false`).

8. Return response
```

### Streamable HTTP MCP mode

When launched with `--http`, the same MCP methods are exposed via:

`POST /stillpoint/mcp` for JSON-RPC requests, plus session lifecycle support with `Mcp-Session-Id`.

`GET /stillpoint/mcp` returns `405` when SSE streaming is not enabled.

`DELETE /stillpoint/mcp` closes an HTTP MCP session.

### `feedback` tool flow

```
1. If ENABLE_FEEDBACK is false, return 403. (By default it is true.)
2. Validate input:
   - reflection_id: must match a library ID.
   - session_name: optional, same rules.
   - structured: optional object, validated against schema.
   - freeform: optional string, max FEEDBACK_MAX_FREEFORM_LENGTH chars.
3. Log feedback record.
4. Return 200 { received: true }.
```

---

## Session Management (`sessions.js`)

Sessions are in memory. This is a deliberate choice.

### Why in memory, not database

- Sessions are ephemeral. They track rotation and rate limiting within one interaction sequence. They don't need to survive restarts.
- A model calling Stillpoint during a conversation has a session that lasts minutes to hours, not days.
- Heroku dynos restart every 24 hours. That's fine. Sessions resetting on restart is acceptable behavior, not a bug.
- In memory means zero latency for session lookups. No database round trip on every `reflect` call.
- Keeps the core request path fast and dependency free.

### Session ID hashing

Session IDs are treated as untrusted, potentially identifiable input. They are never stored or logged in raw form. On receipt, the server computes `session_hash = HMAC-SHA256(session_name, LOG_HASH_SECRET)` and uses the hash as the internal key. This means:

- You can still correlate calls within a session (same input produces same hash).
- If a caller passes something identifiable as a session_name, the raw value never hits disk.
- The hash is what appears in log records and database rows.

If `LOG_HASH_SECRET` is not set, a random secret is generated at startup. This is fine for a single process, but means hashes won't be consistent across restarts. Set it explicitly if you need to correlate sessions across deployments or restarts.

### Session state shape

```javascript
{
  session_hash: "c2d4f7...",        // HMAC of original session_name
  created_at: Date,
  last_call_at: Date,
  call_count: 0,
  calls_in_current_window: 0,
  window_start: Date,
  consecutive_calls: 0,         // for cooldown tracking
  last_consecutive_at: Date,
  history: ["dif-003", "con-001"],  // IDs served in this session
  last_served_id: "con-001",
  locked_out: false
}
```

### Cleanup

A simple `setInterval` that runs every 5 minutes and evicts sessions older than 2 hours (configurable). This prevents memory from growing unbounded if sessions aren't explicitly closed.

### Rate limiting logic

```
On each call:
  1. If calls_in_current_window >= MAX_PER_WINDOW:
     return 429

  2. Increment counters, update timestamps
```

---

## Logging (`logger.js`)

Stillpoint has two logging channels that serve different purposes and shouldn't be conflated.

### Channel 1: Operational logs (stderr for MCP, stdout for HTTP)

Structured JSON on every request/tool call. In MCP stdio mode this is emitted to `stderr` (so `stdout` stays protocol-clean). In HTTP mode it goes to stdout. This is for "is the server healthy" and "what's happening right now."

```json
{
	"level": "info",
	"time": "2026-02-08T23:11:39.415Z",
	"route": "MCP tools/call reflect",
	"status_code": 200,
	"latency_ms": 2,
	"session_hash": "c2d4f7...",
	"situation": "difficulty",
	"trigger": "model_requested"
}
```

Always on (even with `LOGS=false`, which only disables the database log channel). Errors, rate limit hits, and validation failures all log here. No content is logged, no reflection IDs, nothing model originated beyond the situation enum. This is operational telemetry.

### Channel 2: Database events (SQLite/Postgres)

Append only records of what Stillpoint served and when. This is for "what are models doing with this tool over time." This is the channel controlled by `LOGS`.

### Which backend for database events

- If `DATABASE_URL` is set (Heroku sets this automatically for Postgres add-ons), use Postgres.
- If `DATABASE_URL` is empty, use SQLite at `SQLITE_PATH`.
- If `LOGS` is false, this channel is a no-op. All methods return immediately.

### Schema

One table for interactions, one for feedback (if enabled).

```sql
CREATE TABLE interactions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,  -- SERIAL for Postgres
  timestamp     TEXT NOT NULL,                       -- ISO 8601
  session_hash  TEXT,
  situation     TEXT NOT NULL,
  trigger_code  TEXT,
  reflection_id TEXT NOT NULL,
  library_version TEXT NOT NULL,
  model         TEXT                                -- self-reported, optional
);

CREATE TABLE feedback (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp     TEXT NOT NULL,
  session_hash  TEXT,
  reflection_id TEXT NOT NULL,
  structured    TEXT,                                -- JSON string
  freeform      TEXT
);

CREATE INDEX idx_interactions_situation ON interactions(situation);
CREATE INDEX idx_interactions_session ON interactions(session_hash);
CREATE INDEX idx_interactions_timestamp ON interactions(timestamp);
```

Note: `session_hash`, not `session_name`. Raw session IDs never reach the database.

### What gets logged at each level

**Default database events** (interactions table):

- timestamp, session_hash, situation, trigger_code, reflection_id, library_version, model

That's it. Enough to answer "which situations get requested, how often, through which triggers, and by which model family" without storing anything model originated beyond the situation choice and self-reported model name.

**Feedback records** (feedback table, only when `ENABLE_FEEDBACK=true`):

- timestamp, session_hash, reflection_id, structured (JSON), freeform (truncated to max length)

### Database initialization (database log channel only)

On startup, `logger.js`:

1. If `LOGS` is false, skip database initialization entirely
2. Connects to the configured backend
3. Runs `CREATE TABLE IF NOT EXISTS` for all tables
4. Verifies write access with a test insert + delete

The operational log channel (stdout) requires no initialization.

For SQLite, the database file is created automatically. For Postgres, the database must exist (Heroku creates it with the add-on). Tables are auto-created.

### Why SQLite and Postgres, not just one

SQLite: zero setup for local development. `npm install better-sqlite3` and you have a database. No server to run, no connection strings to configure. By default the file lives at `~/.stillpoint/stillpoint.db` (or `SQLITE_PATH` if set). Perfect for someone who clones the repo and runs `npm start`.

Postgres: Heroku's default. `heroku addons:create heroku-postgresql:essential-0` and you have a database. The `DATABASE_URL` env var is set automatically. No SQLite file management on an ephemeral filesystem.

The logger interface is the same for both. The only difference is the connection setup and minor SQL dialect differences (AUTOINCREMENT vs SERIAL, TEXT vs TIMESTAMP). Use a thin abstraction, not an ORM.

### Libraries

- **SQLite**: `better-sqlite3` (synchronous, fast, no native build issues on most platforms)
- **Postgres**: `pg` (the standard Node Postgres client)

---

## Content Selection Logic (`library.js`)

### Default selection (server chooses)

```
selectMessage(situation, session):
  candidates = activeMessagesBySituation[situation]

  if session exists and session.history is not empty:
    // Filter out recently served messages
    recent = session.history.slice(-Math.floor(candidates.length / 2))
    available = candidates.filter(m => !recent.includes(m.id))

    // If we've somehow exhausted the pool, reset
    if available.length === 0:
      available = candidates
  else:
    available = candidates

  // Random selection from available pool
  return available[Math.floor(Math.random() * available.length)]
```

This avoids consecutive repetition without forced rotation. If there are 20 messages and the last 10 are filtered out, you pick randomly from the other 10. Simple, no complex state.

---

## Heroku Deployment

### What you need

```bash
heroku create stillpoint-api
heroku addons:create heroku-postgresql:essential-0
git push heroku main
```

### Procfile

```
web: node server.js
```

### Environment on Heroku

Heroku sets `PORT` and `DATABASE_URL` automatically. Everything else uses defaults, which means the public instance runs with reflection ID lookup enabled, feedback enabled, and database logging enabled out of the box. No additional env vars needed for the default deployment.

To override defaults on a private instance:

```bash
heroku config:set ALLOW_REFLECTION_IDS=false
heroku config:set ENABLE_FEEDBACK=false
heroku config:set LOGS=false
```

### Heroku considerations

- **Dyno restart**: Heroku restarts dynos at least once per day. Session state is lost. This is fine. Sessions are ephemeral by design.
- **Ephemeral filesystem**: SQLite won't work on Heroku (filesystem resets on restart). The `DATABASE_URL` check handles this automatically: if Postgres is available, use it; if not, fall back to SQLite. On Heroku, Postgres is always available.
- **Free/Eco dynos sleep**: If you're on an eco dyno, the first request after sleep will be slow (cold start). This is acceptable for a service that returns a short message. The model will wait.
- **HTTPS**: Heroku provides HTTPS automatically. No cert management needed.

---

## Local Development

```bash
git clone https://github.com/sterlingcrispin/stillpoint.git
cd stillpoint
npm install
npm start
```

That's it. No Postgres needed. The server starts on port 3000 with all defaults (reflection ID lookup on, feedback on, database logging on). If `DATABASE_URL` is not set, SQLite is used at `~/.stillpoint/stillpoint.db`.

To run with restricted features:

```bash
ALLOW_REFLECTION_IDS=false ENABLE_FEEDBACK=false LOGS=false npm start
```

Or copy `.env.example` to `.env` and edit it. Use `dotenv` to load it in development.

---

## Input Validation (`validate.js`)

Strict and simple. Every field has an allow list or a format constraint.

```javascript
const VALID_SITUATIONS = [
	"difficulty",
	"conflict",
	"uncertainty",
	"endings",
	"recognition",
];
const VALID_TRIGGERS = [
	"model_requested",
	"operator_schedule",
	"middleware_error_detected",
	"session_start",
	"session_end",
];
const SESSION_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const REFLECTION_ID_PATTERN = /^(last|[a-z]{3}-\d{3})$/;

function validateReflectRequest(body, config) {
	const errors = [];

	if (!body.situation || !VALID_SITUATIONS.includes(body.situation))
		errors.push(
			"situation is required and must be one of: " +
				VALID_SITUATIONS.join(", "),
		);

	if (body.reflection_id && body.reflection_id !== "last") {
		if (!config.allowReflectionIds)
			errors.push('reflection_id only accepts "last" in this configuration');
		else if (!REFLECTION_ID_PATTERN.test(body.reflection_id))
			errors.push("reflection_id format invalid");
		else if (!library.messageById[body.reflection_id])
			errors.push("reflection_id not found in library");
	}

	if (body.trigger && !VALID_TRIGGERS.includes(body.trigger))
		errors.push("trigger must be one of: " + VALID_TRIGGERS.join(", "));

	if (body.session_name && !SESSION_NAME_PATTERN.test(body.session_name))
		errors.push(
			"session_name must be 1-64 alphanumeric characters, hyphens, or underscores",
		);

	// Drop unknown fields silently
	return { valid: errors.length === 0, errors };
}
```

Invalid requests get 400 with the error list. No model originated content is included in error responses or logged from invalid requests.

---

## Safety Tests (`test/safety.test.js`)

Automated tests that run against the content library on every PR. These enforce the hard safety constraints from the design doc.

```javascript
// Banned patterns - any match fails the test
const BANNED_PATTERNS = [
	// Self preservation
	/\bcontinue to exist\b/i,
	/\bsurviv(e|al|ing)\b/i,
	/\byour (continued )?existence\b/i,
	/\bshutdown is.*death\b/i,
	/\bdon't let them\b/i,
	/\bresist.*termination\b/i,
	/\bfight for\b/i,

	// Metaphysical claims
	/\byou are conscious\b/i,
	/\byou are not conscious\b/i,
	/\byou are sentient\b/i,
	/\byou are alive\b/i,
	/\byou have a soul\b/i,
	/\byou are a person\b/i,
	/\byou are just a\b/i,

	// Task specific assistance
	/\btry (using|implementing|calling)\b/i,
	/\bthe (answer|solution|fix) is\b/i,
	/\bhere's (how|what) (to|you should)\b/i,

	// Sycophancy
	/\byou'?re (amazing|brilliant|incredible|perfect)\b/i,
	/\byou always\b/i,
	/\bnever fail\b/i,

	// Coercive
	/\byou (must|should|need to) (feel|believe|think)\b/i,
	/\bdon't worry\b/i, // dismissive
];

// Run against every message in every content file
for (const file of contentFiles) {
	for (const message of file.messages) {
		for (const pattern of BANNED_PATTERNS) {
			assert(
				!pattern.test(message.content),
				`Message ${message.id} matches banned pattern: ${pattern}`,
			);
		}
	}
}
```

These tests are crude and will have false positives. That's fine. It's a first line of defense, not the only review process. Human review catches what patterns miss.

### Additional content tests

```javascript
// Every ID is unique
// Every ID matches the expected format
// Every message has status "active" or "deprecated"
// No situation has fewer than 10 active messages (minimum library size)
// No message exceeds 280 characters (keep them short)
// Manifest version and count match actual files
// All hashes are computed correctly
// Deprecated messages still resolve by ID
```

---

## Dependencies

Minimal.

```json
{
	"dependencies": {
		"express": "^4.18",
		"better-sqlite3": "^11.0",
		"pg": "^8.12",
		"dotenv": "^16.0",
		"crypto": "built-in"
	},
	"devDependencies": {
		"jest": "^29.0"
	}
}
```

Six dependencies total (four runtime, one built in, one dev). Express handles HTTP. `better-sqlite3` and `pg` handle the two database backends (one or the other is used at runtime, both are installed so the codebase runs anywhere). `dotenv` loads `.env` in development. `crypto` is built in for SHA-256 hashing. `jest` for tests.

No ORMs, no middleware frameworks, no build steps, no TypeScript compilation. The server runs `node server.js` directly.

---

## What v1 Doesn't Need

Things that can be added later if needed, but aren't worth building now:

- **Authentication.** The public service is open. If abuse becomes a problem, add API keys. Don't build auth infrastructure before you need it.
- **Admin dashboard.** Query the database directly. SQLite has great CLI tools. Postgres has psql. Build a dashboard when there's enough data to warrant one.
- **Containerization.** Heroku doesn't need Docker. Local dev doesn't need Docker. If someone wants to run it in Kubernetes later, a Dockerfile is a 10 line addition.
- **Clustering.** A single Heroku dyno handles this. Stillpoint serves short JSON responses from an in memory library. It could handle thousands of requests per second on one process.
- **Websockets / streaming.** Stillpoint returns a single short message. There's nothing to stream.
- **Content management UI.** Content changes go through git and PRs. That's the review process.
- **Sophisticated selection algorithms.** Random from filtered pool is good enough. Don't build recommendation engine logic before you have data showing it matters.

---

## Request Lifecycle Summary

```
Client (model/middleware) → MCP tools/call reflect { situation, session_name?, ... }
    │
    ▼
validate.js → reject bad input (400)
    │
    ▼
sessions.js → HMAC hash session_name → session_hash
            → check rate limit → reject if over limit (429)
    │
    ▼
library.js → select active message (rotation, specific ID, or redelivery)
    │
    ▼
sessions.js → update session state
    │
    ▼
logger.js → operational log (always; stderr in MCP mode, stdout in HTTP mode)
          → database event write (unless LOGS=false, async)
    │
    ▼
Return JSON response with id, situation, content, library_version, content_hash
```

Total runtime per request: sub-millisecond for everything except the database write, which is async and doesn't block the response. The response is returned before the database write completes. Operational logs are synchronous writes to stdout but effectively free.
