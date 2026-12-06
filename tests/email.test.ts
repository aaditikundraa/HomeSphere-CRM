import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, isRealAddress, renderEmailHtml } from "@/lib/email";

describe("email settings", () => {
  it("stores the SMTP password encrypted and reads it back", () => {
    const stored = encryptSecret("abcd efgh ijkl mnop");
    expect(stored.startsWith("v1:")).toBe(true);
    expect(stored).not.toContain("abcd");
    expect(decryptSecret(stored)).toBe("abcd efgh ijkl mnop");
    expect(encryptSecret("same")).not.toBe(encryptSecret("same")); // random IV each time
  });

  it("refuses a tampered or unknown value instead of throwing", () => {
    const stored = encryptSecret("secret");
    const parts = stored.split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(decryptSecret(parts.join(":"))).toBe("");
    expect(decryptSecret("plain-text")).toBe("");
  });

  it("treats demo domains as demo addresses", () => {
    expect(isRealAddress("deepa@example.com")).toBe(false);
    expect(isRealAddress("professor@homesphere.demo")).toBe(false);
    expect(isRealAddress("someone@gmail.com")).toBe(true);
  });

  it("escapes customer text in the HTML email", () => {
    const html = renderEmailHtml("A <b>", "s", "x <script>", "demo copy");
    expect(html).not.toContain("<script>");
    expect(html).toContain("demo copy");
  });
});
