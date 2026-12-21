import { expect, spyOn, test } from "bun:test";
import { api } from "./api";

test("a failed request with no body still throws an error with a message", async () => {
  const fetched = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 503 }));
  try {
    await expect(api.get("/api/connectors/status")).rejects.toThrow("Request failed (503)");
  } finally {
    fetched.mockRestore();
  }
});
