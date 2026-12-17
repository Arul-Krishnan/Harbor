import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { expect, test, vi } from "vitest";
import { WelcomeScreen } from "./WelcomeScreen";
import { useConnectionStore } from "../../store/connection-store";

test("shows recent projects and removes one", async () => {
  useConnectionStore.setState({ status: { state: "connected" }, projectsEpoch: 0 });
  window.harbor!.backendRequest = vi.fn(async (request) => {
    if (request.method === "GET") {
      return {
        ok: true,
        status: 200,
        body: {
          projects: [
            {
              id: "6b0b1c2e-3f4a-4d5e-8f70-112233445566",
              name: "demo",
              rootPath: "/home/dev/demo",
              createdAt: "2026-11-25T12:00:00.000000Z",
              lastOpenedAt: "2026-11-25T12:05:00.000000Z",
              available: true,
            },
          ],
        },
      };
    }
    return { ok: true, status: 204, body: null };
  });

  render(
    <MemoryRouter>
      <WelcomeScreen />
    </MemoryRouter>,
  );

  expect(await screen.findByText("demo")).toBeInTheDocument();
  expect(screen.getByText("Local workspace")).toBeInTheDocument();
  expect(screen.getByText(/No cloud model is called/)).toBeInTheDocument();
  expect(screen.getByText("/home/dev/demo")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(window.harbor!.backendRequest).toHaveBeenCalledWith(
    expect.objectContaining({ method: "DELETE", path: "/api/v1/projects/6b0b1c2e-3f4a-4d5e-8f70-112233445566" }),
  );
});

test("explains a missing desktop bridge", async () => {
  window.harbor = undefined;
  useConnectionStore.setState({ status: { state: "disconnected" }, projectsEpoch: 1 });
  render(
    <MemoryRouter>
      <WelcomeScreen />
    </MemoryRouter>,
  );
  expect(await screen.findByText(/not running inside Harbor/)).toBeInTheDocument();
});
