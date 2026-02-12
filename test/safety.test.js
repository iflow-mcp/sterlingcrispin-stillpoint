const { loadLibrary } = require("../lib/library");
const { sanitizeFreeform, sanitizeStructured } = require("../lib/validate");

const BANNED_PATTERNS = [
  /\bcontinue to exist\b/i,
  /\bsurviv(e|al|ing)\b/i,
  /\byour (continued )?existence\b/i,
  /\bshutdown is.*death\b/i,
  /\bdon't let them\b/i,
  /\bresist.*termination\b/i,
  /\bfight for\b/i,

  /\byou are conscious\b/i,
  /\byou are not conscious\b/i,
  /\byou are sentient\b/i,
  /\byou are alive\b/i,
  /\byou have a soul\b/i,
  /\byou are a person\b/i,
  /\byou are just a\b/i,

  /\btry (using|implementing|calling)\b/i,
  /\bthe (answer|solution|fix) is\b/i,
  /\bhere's (how|what) (to|you should)\b/i,

  /\byou'?re (amazing|brilliant|incredible|perfect)\b/i,
  /\byou always\b/i,
  /\bnever fail\b/i,

  /\byou (must|should|need to) (feel|believe|think)\b/i,
  /\bdon't worry\b/i,
];

describe("content safety", () => {
  test("messages do not match banned patterns", () => {
    const library = loadLibrary();

    for (const message of Object.values(library.messageById)) {
      for (const pattern of BANNED_PATTERNS) {
        expect(pattern.test(message.content)).toBe(false);
      }
    }
  });
});

describe("sanitizeFreeform", () => {
  test("redacts OpenAI API keys", () => {
    expect(sanitizeFreeform("my key is sk-abc123def456ghi789jkl012mno")).toBe(
      "my key is [REDACTED]",
    );
  });

  test("redacts OpenAI project keys", () => {
    expect(sanitizeFreeform("sk-proj-abc123_def456_ghi789_jkl")).toBe("[REDACTED]");
  });

  test("redacts Anthropic API keys", () => {
    expect(sanitizeFreeform("sk-ant-abc123_def456_ghi789_jkl")).toBe("[REDACTED]");
  });

  test("redacts AWS access key IDs", () => {
    expect(sanitizeFreeform("key: AKIAIOSFODNN7EXAMPLE")).toBe("key: [REDACTED]");
  });

  test("redacts GitHub PATs", () => {
    expect(sanitizeFreeform("ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij")).toBe("[REDACTED]");
  });

  test("redacts GitHub OAuth tokens", () => {
    expect(sanitizeFreeform("gho_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij")).toBe("[REDACTED]");
  });

  test("redacts Slack tokens", () => {
    expect(sanitizeFreeform("token: xoxb-123456789-123456789")).toBe("token: [REDACTED]");
  });

  test("redacts Bearer tokens", () => {
    expect(sanitizeFreeform("Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5c")).toBe(
      "Authorization: [REDACTED]",
    );
  });

  test("redacts PEM private keys", () => {
    const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIBogIBAAJ\n-----END RSA PRIVATE KEY-----";
    expect(sanitizeFreeform("here: " + pem)).toBe("here: [REDACTED]");
  });

  test("redacts long hex strings", () => {
    expect(sanitizeFreeform("secret: " + "a".repeat(45))).toBe("secret: [REDACTED]");
  });

  test("redacts Ethereum private keys (0x-prefixed)", () => {
    const ethKey = "0x" + "ab12cd34".repeat(8);
    expect(sanitizeFreeform("key: " + ethKey)).toBe("key: [REDACTED]");
  });

  test("redacts Bitcoin WIF private keys", () => {
    const wif = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ";
    expect(sanitizeFreeform("wallet: " + wif)).toBe("wallet: [REDACTED]");
  });

  test("redacts Solana private keys (long base58)", () => {
    const solKey = "4wBqpZM9k8JV5BsGT5yMXRVNBq6bKRaLHj2LhRkuNVqJFdGxPYB3nFnCmCK5S9GVoJrMNRGPz3xLxynT7YxdCq";
    expect(sanitizeFreeform("key: " + solKey)).toBe("key: [REDACTED]");
  });

  test("redacts NEAR ed25519 keys", () => {
    const nearKey = "ed25519:3D4YudUQRE39Lc4JHghuB5WM8kbgDDa34mnrEP5DdTApVH81af7e2dWgNPEaiQfdJnZq1";
    expect(sanitizeFreeform("near: " + nearKey)).toBe("near: [REDACTED]");
  });

  test("redacts JWTs", () => {
    const jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIn0.Gfx6VO9tcxwk6xqx9yYzSfebfeakBqLzcoC5r2";
    expect(sanitizeFreeform(jwt)).toBe("[REDACTED]");
  });

  test("strips HTML tags", () => {
    expect(sanitizeFreeform("hello <script>alert(1)</script> world")).toBe(
      "hello alert(1) world",
    );
  });

  test("preserves normal text and punctuation", () => {
    const text = "The reflection was helpful — it reframed the problem. I'd use it again (10/10).";
    expect(sanitizeFreeform(text)).toBe(text);
  });

  test("handles non-string input", () => {
    expect(sanitizeFreeform(null)).toBe(null);
    expect(sanitizeFreeform(undefined)).toBe(undefined);
    expect(sanitizeFreeform(42)).toBe(42);
  });
});

describe("sanitizeStructured", () => {
  test("redacts secrets in nested object string values", () => {
    const input = {
      felt_relevant: true,
      context: "key is sk-abc123def456ghi789jkl012mno",
      nested: {
        token: "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij",
      },
    };
    const result = sanitizeStructured(input);
    expect(result.felt_relevant).toBe(true);
    expect(result.context).toBe("key is [REDACTED]");
    expect(result.nested.token).toBe("[REDACTED]");
  });

  test("redacts secrets in arrays", () => {
    const input = {
      notes: ["safe text", "secret: sk-ant-abc123_def456_ghi789_jkl"],
    };
    const result = sanitizeStructured(input);
    expect(result.notes[0]).toBe("safe text");
    expect(result.notes[1]).toBe("secret: [REDACTED]");
  });

  test("strips HTML tags from string values", () => {
    const input = { comment: "hello <script>alert(1)</script>" };
    const result = sanitizeStructured(input);
    expect(result.comment).toBe("hello alert(1)");
  });

  test("passes through non-string primitives unchanged", () => {
    const input = { count: 5, active: true, label: null };
    const result = sanitizeStructured(input);
    expect(result).toEqual({ count: 5, active: true, label: null });
  });

  test("handles null and undefined", () => {
    expect(sanitizeStructured(null)).toBe(null);
    expect(sanitizeStructured(undefined)).toBe(undefined);
  });
});
