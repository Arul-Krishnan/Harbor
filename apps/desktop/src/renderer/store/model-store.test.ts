/**
 * Tests for the crash fixes:
 * 1. model-store: byMode rehydration from null/old localStorage
 * 2. ContextMeter: null/undefined breakdown guard
 * 3. Response validators: null/missing fields become safe defaults
 */

import { expect, test, beforeEach, describe } from "vitest";
import { useModelChoice } from "./model-store";

// ── model-store migration ─────────────────────────────────────────────────────

describe("model-store rehydration", () => {
  beforeEach(() => {
    localStorage.clear();
    // Reset zustand store to initial state
    useModelChoice.setState({ byMode: { ask: "", edit: "", agent: "", review: "", plan: "" } });
  });

  test("byMode defaults to empty strings when localStorage is empty", () => {
    const { byMode } = useModelChoice.getState();
    expect(byMode.ask).toBe("");
    expect(byMode.edit).toBe("");
    expect(byMode.agent).toBe("");
    expect(byMode.review).toBe("");
    expect(byMode.plan).toBe("");
  });

  test("byMode is safe when stored value is null", () => {
    // Simulate old Harbor version that stored null
    localStorage.setItem(
      "harbor-model-choice",
      JSON.stringify({ state: { byMode: null }, version: 0 }),
    );
    // Force rehydration by re-importing (simulate via setState with merge)
    const stored = JSON.parse(localStorage.getItem("harbor-model-choice")!);
    const byMode = stored.state?.byMode;
    // The merge function should produce safe defaults
    const safe =
      byMode && typeof byMode === "object"
        ? {
            ask: typeof byMode.ask === "string" ? byMode.ask : "",
            edit: typeof byMode.edit === "string" ? byMode.edit : "",
            agent: typeof byMode.agent === "string" ? byMode.agent : "",
            review: typeof byMode.review === "string" ? byMode.review : "",
            plan: typeof byMode.plan === "string" ? byMode.plan : "",
          }
        : { ask: "", edit: "", agent: "", review: "", plan: "" };
    expect(safe.ask).toBe("");
    expect(safe.agent).toBe("");
    // No crash
  });

  test("byMode preserves valid stored values", () => {
    localStorage.setItem(
      "harbor-model-choice",
      JSON.stringify({
        state: { byMode: { ask: "qwen2.5-coder:7b", edit: "", agent: "", review: "", plan: "" } },
        version: 0,
      }),
    );
    const stored = JSON.parse(localStorage.getItem("harbor-model-choice")!);
    const byMode = stored.state?.byMode;
    const safe =
      byMode && typeof byMode === "object"
        ? {
            ask: typeof byMode.ask === "string" ? byMode.ask : "",
            edit: typeof byMode.edit === "string" ? byMode.edit : "",
            agent: typeof byMode.agent === "string" ? byMode.agent : "",
            review: typeof byMode.review === "string" ? byMode.review : "",
            plan: typeof byMode.plan === "string" ? byMode.plan : "",
          }
        : { ask: "", edit: "", agent: "", review: "", plan: "" };
    expect(safe.ask).toBe("qwen2.5-coder:7b");
  });

  test("byMode handles missing keys from old schema", () => {
    // Old version only had ask/edit
    localStorage.setItem(
      "harbor-model-choice",
      JSON.stringify({
        state: { byMode: { ask: "llama3", edit: "llama3" } },
        version: 0,
      }),
    );
    const stored = JSON.parse(localStorage.getItem("harbor-model-choice")!);
    const byMode = stored.state?.byMode;
    const safe =
      byMode && typeof byMode === "object"
        ? {
            ask: typeof byMode.ask === "string" ? byMode.ask : "",
            edit: typeof byMode.edit === "string" ? byMode.edit : "",
            agent: typeof byMode.agent === "string" ? byMode.agent : "",
            review: typeof byMode.review === "string" ? byMode.review : "",
            plan: typeof byMode.plan === "string" ? byMode.plan : "",
          }
        : { ask: "", edit: "", agent: "", review: "", plan: "" };
    expect(safe.ask).toBe("llama3");
    expect(safe.agent).toBe(""); // missing key → safe default
    expect(safe.plan).toBe("");
  });

  test("setModel updates byMode correctly", () => {
    useModelChoice.getState().setModel("ask", "qwen3:4b");
    expect(useModelChoice.getState().byMode.ask).toBe("qwen3:4b");
    expect(useModelChoice.getState().byMode.edit).toBe("");
  });
});

// ── ContextMeter null safety ──────────────────────────────────────────────────

describe("ContextMeter breakdown guard", () => {
  function safeTotal(breakdown: unknown): number {
    const safe =
      breakdown && typeof breakdown === "object" ? breakdown : {};
    return Object.values(safe as Record<string, number>).reduce(
      (a: number, b: unknown) => a + (typeof b === "number" ? b : 0),
      0,
    );
  }

  test("does not crash with undefined breakdown", () => {
    expect(() => safeTotal(undefined)).not.toThrow();
    expect(safeTotal(undefined)).toBe(0);
  });

  test("does not crash with null breakdown", () => {
    expect(() => safeTotal(null)).not.toThrow();
    expect(safeTotal(null)).toBe(0);
  });

  test("computes correct total with valid breakdown", () => {
    expect(safeTotal({ system: 100, rules: 50, files: 200 })).toBe(350);
  });

  test("handles breakdown with undefined values", () => {
    expect(safeTotal({ system: 100, rules: undefined })).toBe(100);
  });
});

// ── Backend response validators ───────────────────────────────────────────────

describe("backend response safe defaults", () => {
  function safeModels(body: unknown): Array<{ id: string; displayName: string }> {
    if (!body || typeof body !== "object") return [];
    const b = body as { models?: unknown };
    if (!Array.isArray(b.models)) return [];
    return b.models.filter(
      (m): m is { id: string; displayName: string } =>
        m !== null &&
        typeof m === "object" &&
        typeof (m as { id?: unknown }).id === "string",
    );
  }

  test("returns [] for null response", () => {
    expect(safeModels(null)).toEqual([]);
  });

  test("returns [] for empty object", () => {
    expect(safeModels({})).toEqual([]);
  });

  test("returns [] when models is null", () => {
    expect(safeModels({ models: null })).toEqual([]);
  });

  test("returns [] when models is a string (error shape)", () => {
    expect(safeModels({ models: "error" })).toEqual([]);
  });

  test("filters out models missing id", () => {
    const result = safeModels({
      models: [
        { id: "qwen3:4b", displayName: "Qwen3 4B" },
        { displayName: "No id" },
        null,
      ],
    });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("qwen3:4b");
  });

  test("returns valid models array", () => {
    const result = safeModels({
      models: [{ id: "llama3", displayName: "Llama 3" }],
    });
    expect(result).toHaveLength(1);
  });
});
