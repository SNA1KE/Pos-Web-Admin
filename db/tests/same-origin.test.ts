import { describe, expect, it } from "vitest";
import { isSameOrigin } from "@/auth/http";

const post = (headers: Record<string, string>) =>
  new Request("http://localhost:3000/api/auth/register", { method: "POST", headers });

describe("isSameOrigin behind a reverse proxy", () => {
  it("accepts the public site even though request.url is internal", () => {
    expect(isSameOrigin(post({ origin: "https://pos.example.com", host: "pos.example.com" }))).toBe(true);
    expect(
      isSameOrigin(post({ origin: "https://pos.example.com", host: "127.0.0.1:3000", "x-forwarded-host": "pos.example.com" })),
    ).toBe(true);
  });

  it("rejects another site and accepts requests without an Origin", () => {
    expect(isSameOrigin(post({ origin: "https://evil.example", host: "pos.example.com" }))).toBe(false);
    expect(isSameOrigin(post({ origin: "not a url", host: "pos.example.com" }))).toBe(false);
    expect(isSameOrigin(post({ host: "pos.example.com" }))).toBe(true);
  });
});
