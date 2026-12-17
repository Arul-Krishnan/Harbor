import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { CommandPalette } from "./CommandPalette";
import { useUiStore } from "../../store/ui-store";

test("runs a filtered command from the palette", async () => {
  const run = vi.fn();
  useUiStore.setState({ paletteOpen: true });
  render(
    <CommandPalette
      commands={[
        { id: "file.openFolder", title: "Open Folder", category: "File", run },
        { id: "view.explorer", title: "Show Explorer", category: "View", run: () => undefined },
      ]}
    />,
  );
  const input = screen.getByPlaceholderText("Type a command");
  await userEvent.type(input, "open");
  expect(screen.queryByText("Show Explorer")).not.toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  expect(run).toHaveBeenCalledOnce();
  expect(useUiStore.getState().paletteOpen).toBe(false);
});
