import { expect, test } from "vitest";
import { isDirty, useEditorStore } from "./editor-store";

function reset() {
  useEditorStore.setState({
    tabs: [],
    active: null,
    buffers: {},
    diffText: null,
    notice: null,
    pinned: [],
    preview: null,
    split: null,
    secondary: null,
  });
}

function open(path: string, text = "x") {
  // Pin each file so preview-tab replacement doesn't collapse them
  useEditorStore.getState().remember({ relativePath: path, text, byteLength: text.length, language: "plaintext" });
  const state = useEditorStore.getState();
  useEditorStore.setState({ pinned: [...state.pinned, path], preview: null });
}

test("a changed buffer is dirty until it is discarded", () => {
  reset();
  open("src/app.ts", "one");
  expect(isDirty(useEditorStore.getState().buffers["src/app.ts"])).toBe(false);
  useEditorStore.getState().edit("src/app.ts", "two");
  expect(useEditorStore.getState().requestClose("src/app.ts")).toBe("dirty");
  useEditorStore.getState().discard("src/app.ts");
  expect(useEditorStore.getState().tabs).toEqual([]);
});

test("a preview tab is replaced until the file is pinned", () => {
  reset();
  // Use remember() directly so preview-tab replacement logic is exercised
  useEditorStore.getState().remember({ relativePath: "a.ts", text: "a", byteLength: 1, language: "typescript" });
  useEditorStore.getState().remember({ relativePath: "b.ts", text: "b", byteLength: 1, language: "typescript" });
  expect(useEditorStore.getState().tabs).toEqual(["b.ts"]);
  useEditorStore.setState({ pinned: ["b.ts"], preview: null });
  useEditorStore.getState().remember({ relativePath: "b.ts", text: "b", byteLength: 1, language: "typescript" });
  useEditorStore.getState().remember({ relativePath: "c.ts", text: "c", byteLength: 1, language: "typescript" });
  expect(useEditorStore.getState().tabs).toEqual(["b.ts", "c.ts"]);
});

test("discard picks right neighbour then left", () => {
  reset();
  open("a.ts"); open("b.ts"); open("c.ts");
  useEditorStore.setState({ active: "b.ts" });
  useEditorStore.getState().discard("b.ts");
  // right neighbour of b is c
  expect(useEditorStore.getState().active).toBe("c.ts");
  expect(useEditorStore.getState().tabs).toEqual(["a.ts", "c.ts"]);
});

test("discard picks left neighbour when closing the last tab", () => {
  reset();
  open("a.ts"); open("b.ts");
  useEditorStore.setState({ active: "b.ts" });
  useEditorStore.getState().discard("b.ts");
  expect(useEditorStore.getState().active).toBe("a.ts");
});

test("discard sets active to null when no tabs remain", () => {
  reset();
  open("a.ts");
  useEditorStore.getState().discard("a.ts");
  expect(useEditorStore.getState().active).toBeNull();
  expect(useEditorStore.getState().tabs).toEqual([]);
});

test("closeAll removes all tabs and sets active to null", () => {
  reset();
  open("a.ts"); open("b.ts"); open("c.ts");
  useEditorStore.getState().closeAll();
  expect(useEditorStore.getState().tabs).toEqual([]);
  expect(useEditorStore.getState().active).toBeNull();
  expect(Object.keys(useEditorStore.getState().buffers)).toHaveLength(0);
});

test("closeOthers keeps only the specified tab", () => {
  reset();
  open("a.ts"); open("b.ts"); open("c.ts");
  useEditorStore.getState().closeOthers("b.ts");
  expect(useEditorStore.getState().tabs).toEqual(["b.ts"]);
  expect(useEditorStore.getState().active).toBe("b.ts");
});

test("closeToTheRight removes tabs to the right of the given tab", () => {
  reset();
  open("a.ts"); open("b.ts"); open("c.ts"); open("d.ts");
  useEditorStore.setState({ active: "a.ts" });
  useEditorStore.getState().closeToTheRight("b.ts");
  expect(useEditorStore.getState().tabs).toEqual(["a.ts", "b.ts"]);
  expect(useEditorStore.getState().active).toBe("a.ts");
});

test("handleExternalDelete closes the tab and picks a neighbour", () => {
  reset();
  open("a.ts"); open("b.ts"); open("c.ts");
  useEditorStore.setState({ active: "b.ts" });
  useEditorStore.getState().handleExternalDelete("b.ts");
  expect(useEditorStore.getState().tabs).toEqual(["a.ts", "c.ts"]);
  expect(useEditorStore.getState().active).toBe("c.ts");
  expect(useEditorStore.getState().buffers["b.ts"]).toBeUndefined();
});

test("handleExternalDelete is a no-op for files not in tabs", () => {
  reset();
  open("a.ts");
  useEditorStore.getState().handleExternalDelete("not-open.ts");
  expect(useEditorStore.getState().tabs).toEqual(["a.ts"]);
});

test("handleExternalRename updates the tab path and buffer", () => {
  reset();
  open("old.ts", "hello");
  useEditorStore.setState({ active: "old.ts" });
  useEditorStore.getState().handleExternalRename("old.ts", "new.ts", "hello", "typescript");
  expect(useEditorStore.getState().tabs).toEqual(["new.ts"]);
  expect(useEditorStore.getState().active).toBe("new.ts");
  expect(useEditorStore.getState().buffers["new.ts"]?.text).toBe("hello");
  expect(useEditorStore.getState().buffers["old.ts"]).toBeUndefined();
});
