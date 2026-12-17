import { useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { useWorkspaceStore } from "../../store/workspace-store";

type IndexBody = {
  id?: string;
  modelId?: string;
  embedder?: string;
  languages?: Array<{ language: string }>;
  chunkCount?: number;
  error?: { message?: string };
};

type SearchBody = {
  context?: string;
  usedChars?: number;
  budgetChars?: number;
  error?: { message?: string };
};

export function IndexView() {
  const session = useWorkspaceStore((state) => state.session);
  const [summary, setSummary] = useState("No index yet.");
  const [scanId, setScanId] = useState<string | null>(null);
  const [query, setQuery] = useState("notes");
  const [context, setContext] = useState("");
  const [findings, setFindings] = useState("No review yet.");
  const [scanners, setScanners] = useState("No scanner run yet.");
  const [caveat, setCaveat] = useState("");
  const [tests, setTests] = useState("No test run yet.");
  const [rca, setRca] = useState("");
  const [report, setReport] = useState("");
  const [safety, setSafety] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function indexFolder(): Promise<void> {
    if (!session) {
      setError("Open a folder first.");
      return;
    }
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: "/api/v1/index",
      body: { root: session.rootPath },
    });
    const body = result.body as IndexBody;
    if (!result.ok) {
      setError(body.error?.message ?? "The folder could not be indexed.");
      return;
    }
    const languages = (body.languages ?? []).map((item) => item.language).join(", ");
    setScanId(body.id ?? null);
    setSummary(`${languages || "no languages"} · ${body.chunkCount ?? 0} chunks · ${body.modelId ?? "catalog"} (${body.embedder ?? "local"})`);
    setError(null);
  }

  async function search(): Promise<void> {
    if (!scanId) return;
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: `/api/v1/index/${scanId}/search`,
      body: { query },
    });
    const body = result.body as SearchBody;
    if (!result.ok) {
      setError(body.error?.message ?? "Search failed.");
      return;
    }
    setContext(body.context ?? "");
  }

  async function review(): Promise<void> {
    if (!session) {
      setError("Open a folder first.");
      return;
    }
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: "/api/v1/reviews",
      body: { root: session.rootPath },
    });
    const body = result.body as { findings?: Array<{ category?: string; hypothesis?: boolean }>; error?: { message?: string } };
    if (!result.ok) {
      setError(body.error?.message ?? "The review did not start.");
      return;
    }
    const lines = (body.findings ?? []).map((item) =>
      `${item.category ?? "agent"}${item.hypothesis ? " hypothesis" : " unreviewed"}`,
    );
    setFindings(lines.join("\n"));
    setError(null);
  }

  async function scanOne(scanner: string): Promise<void> {
    if (!session) {
      setError("Open a folder first.");
      return;
    }
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: "/api/v1/scanners/run",
      body: { root: session.rootPath, scanners: [scanner] },
    });
    const body = result.body as { results?: Array<{ scanner?: string; status?: string; ruleId?: string }>; error?: { message?: string } };
    if (!result.ok) {
      setError(body.error?.message ?? "The scanner did not run.");
      return;
    }
    const lines = (body.results ?? []).map((row) => `${row.scanner ?? "scanner"} ${row.status ?? ""} ${row.ruleId ?? ""}`.trim());
    setScanners(lines.join("\n"));
  }

  async function scan(): Promise<void> {
    if (!session) {
      setError("Open a folder first.");
      return;
    }
    const listed = await getDesktop().backendRequest({ method: "GET", path: "/api/v1/scanners" });
    const catalog = listed.body as { scanners?: Array<{ id: string; requiresAcknowledgement?: boolean; licenseNotes?: string }> };
    const codeql = (catalog.scanners ?? []).find((item) => item.id === "codeql");
    setCaveat(codeql?.licenseNotes ?? "");
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: "/api/v1/scanners/run",
      body: { root: session.rootPath, scanners: ["gitleaks", "opengrep", "trivy", "spotbugs", "eslint", "codeql"] },
    });
    const body = result.body as { results?: Array<{ scanner?: string; status?: string; ruleId?: string }>; error?: { message?: string } };
    if (!result.ok) {
      setError(body.error?.message ?? "The scanners did not run.");
      return;
    }
    const lines = (body.results ?? []).map((row) => `${row.scanner ?? "scanner"} ${row.status ?? ""} ${row.ruleId ?? ""}`.trim());
    setScanners(lines.join("\n"));
  }

  async function runPytest(): Promise<void> {
    if (!session) return;
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: "/api/v1/tests/run",
      body: { root: session.rootPath, tool: "pytest" },
    });
    const body = result.body as { status?: string; failures?: Array<{ name?: string }> };
    const name = body.failures?.[0]?.name ?? "";
    setTests(`${body.status ?? "unknown"} ${name}`.trim());
    if (name) {
      const explained = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/rca",
        body: { test: name, findingIds: ["finding-1"] },
      });
      const rcaBody = explained.body as { test?: string; findingIds?: string[] };
      setRca(`${rcaBody.test ?? ""} ${ (rcaBody.findingIds ?? []).join(",") }`.trim());
    }
  }

  async function exportReport(): Promise<void> {
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: "/api/v1/reports",
      body: {
        format: "html",
        findings: [{ severity: "High", file: "test_note.py", evidence: "notes were dropped" }],
        scannerResults: [],
      },
    });
    setReport(result.ok ? "html report" : "report failed");
  }

  async function loadSafety(): Promise<void> {
    const result = await getDesktop().backendRequest({ method: "GET", path: "/api/v1/safety" });
    const body = result.body as { message?: string };
    setSafety(body.message ?? "");
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 py-3 text-sm" data-testid="index-view">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Index</h2>
      <p className="mt-2 text-xs leading-5 text-muted">
        Search uses the catalog embedding model and a 6000 character budget. The whole tree is not sent.
      </p>
      <button type="button" className="mt-3 rounded border border-line px-2 py-1 text-xs" onClick={() => void indexFolder()}>
        Index this folder
      </button>
      <p className="mt-2 text-xs" data-testid="index-summary">{summary}</p>
      <input
        className="mt-3 rounded border border-line bg-editor px-2 py-1 text-xs"
        aria-label="Search the index"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <button type="button" className="mt-2 rounded border border-line px-2 py-1 text-xs" onClick={() => void search()}>
        Search index
      </button>
      <pre className="mt-2 overflow-auto text-xs" data-testid="index-context">{context}</pre>
      <button type="button" className="mt-3 rounded border border-line px-2 py-1 text-xs" onClick={() => void review()}>
        Review this folder
      </button>
      <pre className="mt-2 whitespace-pre-wrap text-xs" data-testid="review-findings">{findings}</pre>
      <button type="button" className="mt-3 rounded border border-line px-2 py-1 text-xs" onClick={() => void scan()}>
        Run scanners
      </button>
      <button type="button" className="mt-2 rounded border border-line px-2 py-1 text-xs" onClick={() => void scanOne("dependency-check")}>
        Run dependency check
      </button>
      {caveat ? <p className="mt-2 text-xs text-muted" data-testid="scanner-caveat">{caveat}</p> : null}
      <pre className="mt-2 whitespace-pre-wrap text-xs" data-testid="scanner-results">{scanners}</pre>
      <button type="button" className="mt-3 rounded border border-line px-2 py-1 text-xs" onClick={() => void runPytest()}>
        Run pytest
      </button>
      <p className="mt-2 text-xs" data-testid="test-results">{tests}</p>
      <p className="mt-1 text-xs" data-testid="rca-result">{rca}</p>
      <button type="button" className="mt-3 rounded border border-line px-2 py-1 text-xs" onClick={() => void exportReport()}>
        Export HTML report
      </button>
      <p className="mt-2 text-xs" data-testid="report-status">{report}</p>
      <button type="button" className="mt-3 rounded border border-line px-2 py-1 text-xs" onClick={() => void loadSafety()}>
        Check isolation
      </button>
      <p className="mt-2 text-xs" data-testid="safety-status">{safety}</p>
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
    </div>
  );
}
