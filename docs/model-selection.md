# Model selection

Out of the box, Harbor assumes an 8 GB machine. `defaultProfile` is `low`. Every coding agent starts on Qwen2.5-Coder 7B Instruct at Q4_K_M. Other roles use the low-tier model for their category. Mid and high recommendations stay in the file for a later profile switch. They are not loaded on this profile.

## 8 GB memory budget

The low profile budget is 8 GiB (`8589934592` bytes). `1610612736` bytes (1.5 GiB) stay reserved for the IDE, the OS, and a short KV cache. The rest is for weights.

| Resident set | Approximate weights | Fits in 8 GiB with the reserve |
| --- | --- | --- |
| Qwen2.5-Coder 7B Q4, Qwen3 0.6B, and nomic-embed-text | 4.7 GB + 0.5 GB + 0.3 GB | Yes. This is the startup set. The router and the embedding model are under the 2 GB large-model line. |
| Qwen2.5-Coder 7B Q4 and Qwen3 4B Q4 | 4.7 GB + 2.8 GB | No. The 4B is unloaded before it loads, and the coder is loaded again afterwards. |
| Qwen3-Embedding 8B Q4 alone | 5 GB | Yes, but it is not the 8 GB embedding default. |

`maxResidentLargeModels` is 1. A model is large when the selected quant is at least 2 GB. The provider config for this rule is the `profiles.low` object in `default_models.json`. With `HARBOR_PROVIDER=ollama`, Harbor sends the catalog `ollamaTag` to the local engine and unloads the previous tag before a different model generates. Unit tests keep `HARBOR_PROVIDER=fake`.

nomic-embed-text is the 8 GB embedding default. On 26 November 2026 the Apache License 2.0 text was fetched from `https://raw.githubusercontent.com/nomic-ai/contrastors/main/LICENSE`. The Hugging Face checkpoint `nomic-ai/nomic-embed-text-v1.5` still has no `LICENSE` blob; its model card field is `apache-2.0`. Qwen3-Embedding 0.6B still has no `LICENSE` file, so it is not used. Qwen3-Embedding 8B stays the mid and high recommendation because its own checkpoint `LICENSE` is Apache-2.0. The Ollama weights for nomic-embed-text are about 274 MB and may stay loaded beside the coder.

Vision stays unavailable. Settings shows: "Vision is unavailable on this 8 GB profile. The smallest verified open-source vision model in the catalog is Qwen3.6 27B, about 17 GB at Q4."

## Out-of-the-box assignments

| Role | Model | Quant | Loads beside the coder |
| --- | --- | --- | --- |
| Senior, backend, frontend, database, bug fixing, unit testing, performance | Qwen2.5-Coder 7B Instruct | Q4_K_M | It is the coder |
| Project manager, architect, documentation, code review, security, business logic, technical lead, RCA | Qwen3 4B | Q4_K_M | No. Swap |
| Lightweight routing | Qwen3 0.6B | Q8_0 | Yes. It is the router |
| Embedding | nomic-embed-text | F16 | Yes. About 274 MB |
| Vision | none |  | Unavailable on this profile |

The curated catalog is data, in `apps/backend/src/harbor_backend/catalog/default_models.json`. Python loads that file and applies `HARBOR_MODEL_POLICY`. The default is `osi-permissive`: the SPDX id must be an OSI permissive license (Apache-2.0, MIT, BSD, ISC, and the short list in `policy.py`), `osi` must be true, commercial use must be `allowed`, and `verifiedFrom` must be the URL of the checkpoint `LICENSE` file that was read.

`GET /api/v1/catalog/models` returns only the models that pass. A later download manager can add files. It cannot bypass this filter unless the operator sets `HARBOR_MODEL_POLICY=allow-all`.

Nothing here is downloaded until you choose Download in the first-run wizard. The editor does not call a model by itself.

The wizard on an 8 GB machine recommends Qwen2.5-Coder 7B for coding, Qwen3 4B for planning and review, Qwen3 0.6B for routing, and nomic-embed-text for embeddings. DeepSeek-R1 7B (`deepseek-r1:7b`, MIT) is an optional reasoning download and swaps with the coder. DeepSeek-R1 1.5B is the lighter MIT option. DeepSeek-V3 0324 is MIT and is a high-tier model only. The original DeepSeek-V3 checkpoint was not added because its `LICENSE` URL returned 404. Llama-based R1 distills are not in the catalog.

Cloud access is a separate, off-by-default list in the desktop app. It does not change these local assignments, and a failed cloud request does not switch back to a local model. See `docs/licensing.md`.

## How a model won

A model is in the default file only if its checkpoint `LICENSE` file was fetched on 25 November 2026 and the text was Apache-2.0 or MIT. A model card that says Apache while the `LICENSE` URL returns 404 is not enough. That removed Devstral Small 2, the Qwen3-VL checkpoint ids that were tried, bge-m3, and nomic-embed-text-v1.5.

Among the models that passed, the pick for a category is the one with the strongest published coding or reasoning result that still fits the hardware tier. Harnesses are not mixed. A publisher's internal scaffold is labeled as such and does not override a public board.

Hardware tiers, using a Q4_K_M-style estimate:

| Tier | Budget | What it is for |
| --- | --- | --- |
| low | about 8 GB | Laptop GPU or CPU with a small quant |
| mid | about 24 GB | One consumer GPU, such as a 24 GB card |
| high | multi-GPU or large RAM | Weights that do not fit in 24 GB |

## Coding

| Tier | Winner | Why |
| --- | --- | --- |
| low | Qwen2.5-Coder 7B Instruct | Apache-2.0 `LICENSE` file. Publisher HumanEval 88.4 on the [Qwen2.5-Coder family post](https://qwenlm.github.io/blog/qwen2.5-coder-family/). Q4 is about 5 GB, so it fits the low tier. The 1.5B is in the catalog only as a smaller fallback. |
| mid | Qwen3-Coder 30B-A3B Instruct | Apache-2.0 `LICENSE` file. [llmrun, 16 November 2026](https://llmrun.dev/learn/swe-bench-verified-local-models) lists 60.4% on SWE-bench Verified as the best open result that fits 24 GB at Q4_K_M (about 19 GB). A [2026 local-coding roundup](https://ai-hippo.com/de/local-coding/models/) also cites a vendor OpenHands figure of 51.6% and LiveCodeBench about 40.3. The two numbers are different harnesses; both are higher than treating HumanEval alone as the agent score. About 3B parameters are active per token. |
| high | Qwen3-Coder 480B-A35B Instruct | Apache-2.0 `LICENSE` file. [Metatext, November 2026](https://metatext.io/benchmarks/swe-bench-verified) lists 69.6% on an any-scaffold Verified board. The [bash-only mini-SWE-agent board](https://www.benchleader.com/benchmarks/swe_bench_verified) lists 55.4% (run dated 2 August 2025), which does not beat smaller models on that harness. It is the high tier because it is the largest Apache coder with a published lead on the any-scaffold board, and it needs on the order of 280 GB at Q4. |

Qwen2.5-Coder 32B Instruct stays in the catalog as the dense mid-tier alternative. A 2026 roundup cites HumanEval 92.7 and Aider classic-edit 73.7. Those are completion and edit scores, not the SWE-bench agent score that picked the 30B.

Qwen3.6 27B is Apache-2.0 and newer. Its own card reports SWE-bench Verified 77.2 and LiveCodeBench v6 83.9 on the publisher's internal scaffold. That scaffold is not the public mini-SWE-agent board, so it does not replace the 30B as the coding-agent default. It is the default when the same mid-tier model must also read screenshots.

## Reasoning

| Tier | Winner | Why |
| --- | --- | --- |
| low | Qwen3 4B | Apache-2.0 `LICENSE` file. Small enough for an 8 GB machine and more accurate than the 0.6B for a short plan or classification. |
| mid | DeepSeek-R1 Distill Qwen 32B | Checkpoint `LICENSE` file is MIT. The publisher states the base is Qwen2.5-32B, which is Apache-2.0. Llama distills of R1 are excluded. Q4 is about 20 GB. |
| high | DeepSeek-R1 | Checkpoint `LICENSE` file is MIT. This is the full 671B model (about 37B active), not the older DeepSeek custom model license used by DeepSeek-Coder. Q4 needs on the order of 360 GB. |

QwQ-32B is also Apache-2.0. The [Qwen post of 6 March 2025](https://qwenlm.github.io/blog/qwq-32b/) describes it as comparable to the much larger R1 on their evals. It remains the Apache-only alternative at the mid tier. The distill is the default because it is the R1 reasoning weights in a 32B MIT file.

## Lightweight

On the 8 GB profile the router is Qwen3 0.6B. Planning and review stay on Qwen3 4B. Mid and high profiles still use Qwen3 4B for short routing. Spending a 480B model on a route decision is optional later; the catalog does not do that.

## Embedding

nomic-embed-text is the low-tier embedding model. The Apache-2.0 `LICENSE` in the contrastors training repository was read on 26 November 2026. Qwen3-Embedding 8B remains the mid and high recommendation because that checkpoint's own `LICENSE` file is Apache-2.0. Qwen3-Embedding 0.6B and 4B still do not publish a `LICENSE` file. No new MTEB number was run for this catalog.

## Vision

Qwen3.6 27B is the vision default for mid and high. Its card is `image-text-to-text` and its `LICENSE` file is Apache-2.0. The low tier is empty: no smaller vision checkpoint had a `LICENSE` file that passed. Qwen2.5-VL is excluded because the sizes do not share one license. Qwen3-VL 8B Instruct and Thinking returned 404 for `LICENSE` at the ids that were tried.

## Defaults by role

The Low column is what Harbor selects on an 8 GB machine. Mid and high stay available in the catalog and are not loaded. Frontend development uses Qwen3.6 at mid and high because that model can read a screenshot. On the low profile the frontend agent uses the 7B coder, and vision stays unavailable.

| Role | Low | Mid | High |
| --- | --- | --- | --- |
| Project manager | Qwen3 4B | Qwen3.6 27B | DeepSeek-R1 |
| Software architect | Qwen3 4B | Qwen3.6 27B | DeepSeek-R1 |
| Senior, backend, database, bug fixing, unit testing | Qwen2.5-Coder 7B | Qwen3-Coder 30B-A3B | Qwen3-Coder 480B |
| Frontend developer | Qwen2.5-Coder 7B | Qwen3.6 27B | Qwen3.6 27B |
| Documentation | Qwen3 4B | Qwen3.6 27B | Qwen3.6 27B |
| Code review, security agent, business logic, RCA | Qwen3 4B | R1 Distill Qwen 32B | DeepSeek-R1 |
| Performance | Qwen2.5-Coder 7B | Qwen3-Coder 30B-A3B | DeepSeek-R1 |
| Technical lead | Qwen3 4B | Qwen3.6 27B | DeepSeek-R1 |

Security and performance agents interpret evidence. They do not replace scanners.

## Scanners

`default_scanners.json` uses `osi-including-copyleft`, so Apache-2.0, MIT, and LGPL-2.1 can be defaults. Copyleft is acceptable for a separate scanner process. It is not the model policy.

| Default | License file checked | Role |
| --- | --- | --- |
| OpenGrep | LGPL-2.1 at `opengrep/opengrep` | SAST engine. Do not bundle `opengrep-rules` or `semgrep-rules`; those add the Commons Clause or the Semgrep Rules License. |
| Trivy | Apache-2.0 | Dependencies and images. Database refresh needs a network. |
| Gitleaks | MIT | Secrets. |
| SpotBugs | LGPL-2.1 | JVM bytecode. Find Security Bugs is a separate license and is not enabled here. |
| ESLint | MIT | JavaScript and TypeScript, using the project's own config. |
| OWASP Dependency-Check | Apache-2.0 | Known vulnerabilities. NIST's API now requires a key, so Harbor fills the cache from the project's NVD JSON mirror at `https://dependency-check.github.io/DependencyCheck_Builder/nvd_cache/nvdcve-{0}.json.gz`. The H2 cache lives in `~/.harbor/dependency-check-data`. Later scans pass `--noupdate` and stay offline. |

Semgrep Community Edition's engine is LGPL-2.1 and is optional, not default, because the maintained rules are not OSI.

CodeQL and SonarQube Community Build are flagged. CodeQL's CLI terms are not an OSI license. SonarQube Community Build's bundled analyzers have been Sonar Source-Available License 1.0 since 29 November 2024. Neither is enabled.

## What this does not do

Harbor calls Ollama when `HARBOR_PROVIDER=ollama` and embeds when `HARBOR_EMBEDDER=ollama`. The low-tier tags are `qwen2.5-coder:7b`, `qwen3:4b`, `qwen3:0.6b`, and `nomic-embed-text`. Pull those tags locally. Harbor does not call a cloud model API. Estimates of RAM and VRAM are planning numbers except where a hands-on report records a measurement from this machine.
