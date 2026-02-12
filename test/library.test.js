const { computeContentHash, loadLibrary, normalizeContent, selectMessage } = require("../lib/library");

describe("library", () => {
  test("loads library and validates manifest count", () => {
    const library = loadLibrary();

    expect(library.manifest.library_version).toBe("1.0.0");
    expect(Object.keys(library.messageById)).toHaveLength(library.manifest.message_count);
    expect(library.manifest.message_count).toBe(100);
  });

  test("computes deterministic content hash", () => {
    const hashA = computeContentHash("example text\n");
    const hashB = computeContentHash("example text");
    expect(hashA).toBe(hashB);
  });

  test("normalizes windows line endings before hashing", () => {
    const normalized = normalizeContent("a\r\nline\r\n");
    expect(normalized).toBe("a\nline");
  });

  test("selects an active message for a situation", () => {
    const library = loadLibrary();
    const session = { history: ["dif-001", "dif-002" ] };
    const message = selectMessage(library, "difficulty", session);

    expect(message.situation).toBe("difficulty");
    expect(message.status).toBe("active");
  });
});
