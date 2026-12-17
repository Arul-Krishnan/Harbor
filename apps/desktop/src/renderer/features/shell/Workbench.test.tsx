import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, test } from "vitest";
import { CommandProvider } from "./CommandProvider";
import { Workbench } from "./Workbench";
import { useConnectionStore } from "../../store/connection-store";

test("opens the command palette from the keyboard and switches activity", async () => {
  useConnectionStore.setState({ status: { state: "disconnected" }, lines: [] });
  render(
    <MemoryRouter initialEntries={["/"]}>
      <CommandProvider>
        <Routes>
          <Route element={<Workbench />}>
            <Route index element={<div>Welcome body</div>} />
          </Route>
        </Routes>
      </CommandProvider>
    </MemoryRouter>,
  );
  expect(screen.getByText("Welcome body")).toBeInTheDocument();
  await userEvent.keyboard("{Control>}{Shift>}p{/Shift}{/Control}");
  expect(screen.getByTestId("command-palette")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByTestId("activity-search"));
  expect(screen.getByRole("heading", { name: "Search" })).toBeInTheDocument();
});
