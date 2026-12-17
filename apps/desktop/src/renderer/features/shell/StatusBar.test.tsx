import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { StatusBar } from "./StatusBar";
import { useConnectionStore } from "../../store/connection-store";
import { useUiStore } from "../../store/ui-store";

test("shows the service state and toggles the theme", async () => {
  useConnectionStore.setState({ status: { state: "connected" }, health: null });
  useUiStore.setState({ theme: "dark" });
  render(<StatusBar />);
  expect(screen.getByTestId("status-connection")).toHaveTextContent("Connected");
  expect(screen.getByText("Local-first · offline-ready")).toBeInTheDocument();
  await userEvent.click(screen.getByTestId("status-theme"));
  expect(useUiStore.getState().theme).toBe("light");
  expect(document.documentElement.dataset.theme).toBe("light");
});
