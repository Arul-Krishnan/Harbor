import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { DirectoryEntry } from "@harbor/contracts";
import { FileTree } from "./FileTree";

const readme: DirectoryEntry = {
  name: "README.md",
  relativePath: "README.md",
  kind: "file",
  size: 4,
  modifiedAt: null,
};
const src: DirectoryEntry = {
  name: "src",
  relativePath: "src",
  kind: "directory",
  size: null,
  modifiedAt: null,
};

test("selects a file and expands a directory from the chevron", async () => {
  const onSelect = vi.fn();
  const onToggle = vi.fn();
  render(
    <FileTree
      rootId="root"
      nodes={[
        { entry: src, depth: 0, expanded: false, loading: false },
        { entry: readme, depth: 0, expanded: false, loading: false },
      ]}
      selected={null}
      truncated={false}
      onSelect={onSelect}
      onToggle={onToggle}
    />,
  );
  await userEvent.click(screen.getByText("README.md"));
  expect(onSelect).toHaveBeenCalledWith(readme);
  await userEvent.click(screen.getByRole("button", { name: "Expand src" }));
  expect(onToggle).toHaveBeenCalledWith(src);
});
