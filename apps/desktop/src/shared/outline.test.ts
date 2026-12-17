import { expect, test } from "vitest";
import { outlineSymbols } from "./outline";

test("lists functions and classes with their line numbers", () => {
  const symbols = outlineSymbols("class Notes {\n  ready() {}\n}\nfunction load() {}\n");
  expect(symbols.map((symbol) => symbol.name)).toEqual(["Notes", "load"]);
  expect(symbols[0]?.line).toBe(1);
  expect(symbols[1]?.line).toBe(4);
});
