import { expect, test } from "vitest";
import { filterCommands, type Command } from "./commands";

const commands: Command[] = [
  { id: "a", title: "Open Folder", category: "File", run: () => undefined },
  { id: "b", title: "Switch to Light Theme", category: "View", keywords: "color", run: () => undefined, when: () => false },
  { id: "c", title: "Show Explorer", category: "View", run: () => undefined },
];

test("filters commands by every word and hides inactive ones", () => {
  expect(filterCommands(commands, "").map((command) => command.id)).toEqual(["a", "c"]);
  expect(filterCommands(commands, "open").map((command) => command.id)).toEqual(["a"]);
  expect(filterCommands(commands, "show exp").map((command) => command.id)).toEqual(["c"]);
});
