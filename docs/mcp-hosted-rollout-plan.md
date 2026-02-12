# Stillpoint Hosted MCP Rollout Plan

## What we're doing

Two ways to use Stillpoint:

1. **Hosted** — Public MCP endpoint at `https://modelwelfare.xyz/stillpoint/mcp`. Centralized Postgres logging for research data. This is the default recommendation.
2. **Local** — `npx -y stillpoint-mcp` for private/offline use. Already works.

## What we're not doing

- No API key auth (Cloudflare handles abuse protection at the edge)
- No SSE streaming (no client requires it; `POST /stillpoint/mcp` is sufficient)
- No Docker/Kubernetes
- No dashboard UI (query Postgres directly)
- No origin allowlists or app-level auth middleware
- No REST endpoints

---

## Current state (what's already built)

Almost everything:

- `POST /stillpoint/mcp` JSON-RPC works with full session lifecycle
- `Mcp-Session-Id` header management works
- `DELETE /stillpoint/mcp` closes sessions
- Postgres logging works when `DATABASE_URL` is set
- SQLite fallback works for local installs
- Session IDs are HMAC-hashed before persistence
- Per-session rate limiting works
- All four MCP tools work (reflect, feedback, library_info, health)
- stdio MCP transport works for local `npx` installs
- 16 tests pass

---

## What actually needs to happen

### 1. Deploy to Heroku (or Railway/Fly)

The code is ready. Procfile exists.

```bash
heroku create stillpoint-api
heroku addons:create heroku-postgresql:essential-0
git push heroku main
```

Heroku sets `PORT` and `DATABASE_URL` automatically. The server detects Postgres and uses it. Done.

### 2. Domain + Cloudflare

- Point `modelwelfare.xyz` at the Heroku app via Cloudflare
- Cloudflare provides: HTTPS, DDoS protection, IP rate limiting, bot management
- This replaces the need for any app-level auth or API keys
- If abuse becomes a real problem later, add Cloudflare WAF rules or API keys at that point — not before

### 3. Verify client compatibility

Manually test with:
- Claude Code: `claude mcp add stillpoint --transport http https://modelwelfare.xyz/stillpoint/mcp`
- Codex: equivalent HTTP MCP config
- Any other MCP client that supports HTTP transport

This is just using the thing, not a formal test matrix.

### 4. Update README

- Add hosted install command as the primary quickstart
- Keep local `npx` install as the alternative
- Remove or update any references that don't reflect the hosted-first approach

### 5. HTTP session cleanup

The in-memory `handlersBySessionId` map in the HTTP MCP mode doesn't have TTL cleanup (the stdio session manager does, but the HTTP session map in `createApp` doesn't). Add a simple `setInterval` to evict stale HTTP MCP sessions, same pattern as `sessions.js`. This prevents memory growth on a long-running hosted process.

---

## Sequence

- [X] 1. Add HTTP session cleanup (small code change)
- [ ] 2. Deploy to Heroku
- [ ] 3. Set up domain + Cloudflare
- [ ] 4. Test with Claude Code and Codex
- [X] 5. Update README with hosted install commands
- [ ] 6. Ship

---

## Done when

1. `https://modelwelfare.xyz/stillpoint/mcp` accepts MCP connections and returns reflections
2. Postgres is logging interactions
3. `npx -y stillpoint-mcp` still works locally
4. README has copy-paste install commands for both paths
