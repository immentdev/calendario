import { describe, expect, it } from "vitest";
import { allow, memo } from "@/lib/rate-limit";

describe("rate limit", () => {
  it("blocca oltre il massimo e riapre dopo la finestra", () => {
    const t = 1_000_000;
    expect([1, 2, 3].map((i) => allow("k", 2, 1000, t + i))).toEqual([true, true, false]);
    expect(allow("k", 2, 1000, t + 2000)).toBe(true);
    expect(allow("altro", 2, 1000, t)).toBe(true); // chiavi indipendenti
  });
});

describe("memo", () => {
  it("richieste identiche condividono il calcolo; scade; gli errori non restano", async () => {
    let n = 0;
    const f = async () => ++n;
    const [a, b] = await Promise.all([memo("x", 100, f, 0), memo("x", 100, f, 10)]);
    expect([a, b, n]).toEqual([1, 1, 1]);
    expect(await memo("x", 100, f, 500)).toBe(2);
    await memo("e", 100, async () => { throw new Error("no"); }, 0).catch(() => {});
    await Promise.resolve();
    expect(await memo("e", 100, async () => 7, 1)).toBe(7);
  });
});
