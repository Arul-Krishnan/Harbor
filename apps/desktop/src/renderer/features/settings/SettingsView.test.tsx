import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { SettingsView } from "./SettingsView";
import { useConnectionStore } from "../../store/connection-store";

test("shows the low-tier vision limit", async () => {
  useConnectionStore.setState({ status: { state: "connected" }, health: null, meta: null });
  window.harbor!.backendRequest = vi.fn(async (request) => {
    if (request.path === "/api/v1/catalog/models") {
      return {
        ok: true,
        status: 200,
        body: {
          activeProfile: "low",
          memory: { memoryBudgetBytes: 8589934592, maxResidentLargeModels: 1, sequentialLoading: true },
          activeDefaults: {
            "senior-developer": {
              modelId: "qwen2.5-coder-7b-instruct",
              quantization: "Q4_K_M",
              message: null,
              swapBeforeLoad: false,
            },
            vision: {
              modelId: null,
              quantization: null,
              message: "Vision is unavailable on this 8 GB profile.",
              swapBeforeLoad: false,
            },
            embedding: {
              modelId: "qwen3-embedding-8b",
              quantization: "Q4_K_M",
              message: "The embedding model is loaded only after the coder is unloaded.",
              swapBeforeLoad: true,
            },
          },
        },
      };
    }
    return { ok: true, status: 200, body: { status: "ok", version: "0.1.0", database: "ok", dataDir: "/tmp/harbor" } };
  });

  render(<SettingsView />);
  expect(await screen.findByRole("status")).toHaveTextContent("Vision is unavailable on this 8 GB profile.");
  expect(screen.getByText(/qwen2.5-coder-7b-instruct/)).toBeInTheDocument();
});
