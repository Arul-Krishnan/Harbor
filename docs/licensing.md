# Licensing

This is a research note for Harbor, not legal advice. Confirm the license file inside the exact checkpoint or tool version you install. Weights and scanner binaries are not shipped with Harbor.

Checked on 25 November 2026 against publisher pages and license texts. “Primary text reviewed” means a license or terms page was opened in this session. “Publisher statement” means the vendor’s README, model card, or announcement was opened and the raw license blob was not. “Unverified” means do not treat the row as cleared.

## Default catalog decision

Harbor's curated catalog is OSI-permissive only: Apache-2.0, MIT, and the other permissive SPDX ids in `harbor_backend.catalog.policy.OSI_PERMISSIVE`. The setting `HARBOR_MODEL_POLICY` defaults to `osi-permissive` and drops anything else. The choice notes and the benchmark citations are in `docs/model-selection.md`.

On 25 November 2026 the checkpoint `LICENSE` file was fetched and was Apache-2.0 or MIT for every model in `default_models.json`. These were left out because the `LICENSE` URL returned 404 or the terms are not OSI-permissive, even when a model card sounded permissive:

- Devstral Small 2 (`mistralai/Devstral-Small-2-24B-Instruct-2512`): the card says Apache-2.0, and the `LICENSE` path returned 404.
- Qwen3-VL 8B Instruct / Thinking and Qwen2.5-VL: no usable `LICENSE` file at the checkpoint URLs that were checked. Qwen2.5-VL stays out because sizes disagree.
- Qwen3-Embedding 0.6B and 4B, and BAAI bge-m3: `LICENSE` returned 404. They stay out.
- nomic-embed-text-v1.5: the Hugging Face repo still has no `LICENSE` blob. On 26 November 2026 the Apache License 2.0 text was fetched from `https://raw.githubusercontent.com/nomic-ai/contrastors/main/LICENSE`, and the model card field is `apache-2.0`. That is the 8 GB embedding default. Qwen3-Embedding-8B's own `LICENSE` file remains the mid and high embedding recommendation.
- Llama, CodeGemma, StarCoder2, DeepSeek-Coder custom-license weights, Qwen2.5-Coder-3B, and Devstral 2 123B: not OSI-permissive. The policy test rejects stand-ins for each of them.

Scanner defaults are OSI (Apache-2.0, MIT, or LGPL-2.1). CodeQL and SonarQube Community Build analyzers are flagged and not enabled. OpenGrep is the default SAST engine. Its rule fork and Semgrep's own rules are not OSI and are not a default pack.

Harbor’s own source is Apache-2.0. That license does not cover models, scanners, or sample code you open in the IDE.

## Optional cloud models

Cloud models are off by default. The app still opens folders, edits files, and runs the local terminal with no network. A cloud model is used only when you select one. There is no automatic fallback from a local model.

Checked on 26 November 2026. Listed only when the weights are Apache-2.0 or MIT and the host has a standing free tier:

| Host | Model | License | Why it is listed |
| --- | --- | --- | --- |
| Groq free plan | gpt-oss 20B and 120B | Apache-2.0. The 20B checkpoint `LICENSE` file was fetched | Standing free tier, no credit card, OpenAI-compatible API. Re-checked 25 November 2026 |
| OpenRouter `:free` | `openai/gpt-oss-120b:free` | Apache-2.0 | The model page lists the price as free. Rate limited |
| SambaNova free tier | gpt-oss 120B | Apache-2.0 | Standing free tier with no payment method until one is linked. Re-checked 25 November 2026 |

These were not listed:

- Qwen and DeepSeek hosted APIs. DeepSeek's own API is paid. OpenRouter's free Qwen and DeepSeek variants that were checked had expired or were not on the free list on 25 November 2026. The MIT and Apache weights remain available locally through Ollama.
- Groq's free Qwen3.8 27B preview. The checkpoint `LICENSE` file was not read in this pass.
- Hugging Face Inference Providers. Access is a credit balance, not a standing free tier.
- Cerebras. The vendor says there is no permanently free tier.
- Ollama Cloud. A standing free tier was not verified.
- Any Llama, Gemma, or other non-OSI weight, even when a host offers it for free.

The API key is encrypted with the operating system key store (`safeStorage`) and is not written to the log. The first cloud request requires a notice that the prompt leaves the computer.

## How to read the classes

| Class | Meaning for Harbor |
| --- | --- |
| OSI-permissive | Apache-2.0, MIT, BSD, and similar. Commercial use is allowed, with notice and attribution duties. |
| Open-weight, restricted | Weights are downloadable, but the license is not an OSI license. Use limits, revenue caps, or an acceptable-use policy apply. |
| Source-available | Source can be read under a non-OSI license such as SSPL, RSAL, or a vendor source-available license. |
| Proprietary / paid | A paid product or a closed API. Harbor will not call these. |
| Unverified | The checkpoint was not checked carefully enough to classify. |

A GGUF or fine-tune remains under the base model’s license. Community “abliterated” uploads are not publisher releases.

## Coding models

| Family | What was checked | Class | Commercial use |
| --- | --- | --- | --- |
| Qwen2.5-Coder 0.5B, 1.5B, 7B, 14B, 32B, base and Instruct | Qwen’s November 2024 model table. Primary statement from the publisher. | OSI-permissive, Apache-2.0 | Allowed, with Apache notice terms |
| Qwen2.5-Coder 3B and 3B-Instruct | Same table, plus later license indexes quoting the Qwen Research grant: non-commercial only | Open-weight, restricted | Not allowed without a separate Alibaba Cloud license |
| Qwen3-Coder 30B-A3B-Instruct and 480B-A35B-Instruct | Hugging Face card field `apache-2.0` and a card commit. Publisher card, license blob not re-read | OSI-permissive if the card matches the file | Allowed if the file is Apache-2.0 |
| Qwen3-Coder-Next | Secondary roundups in 2026 say Apache-2.0. **Unverified** against the checkpoint file | Unverified | Do not default until the file is read |
| DeepSeek-Coder and DeepSeek-Coder-V2 weights | README plus `LICENSE-MODEL` (DeepSeek License Agreement, 23 October 2023). Code repo is MIT. Primary text reviewed | Open-weight, restricted | Commercial use is allowed, including hosted use, but Attachment A use limits apply (illegal use, military use, harm to minors, and other listed harms). Downstream licenses must keep those limits. Not OSI |
| DeepSeek-R1 weights | DeepSeek release note and GitHub README. Primary statement | OSI-permissive, MIT, for R1 itself | Allowed. Distills are different: Qwen distills stay under Apache-2.0; Llama 8B/70B distills stay under the Llama 3.1 or 3.3 community license |
| Devstral 2 123B (`Devstral-2-123B-Instruct-2512`) | Hugging Face `LICENSE` text. Primary text reviewed | Modified MIT, not plain MIT | Allowed below a global consolidated monthly revenue of USD 20 million. Above that, Mistral’s commercial license or hosted service is required. The cap applies to derivatives |
| Devstral Small 2 | Mistral news post, 9 December 2025. Publisher statement | Apache-2.0 per that post | Allowed if the checkpoint file matches the post |
| Devstral Small (May 2025, `Devstral-Small-2505`) | Not re-read. **Unverified** | Unverified | Confirm the file before use |
| StarCoder2 3B, 7B, 15B | BigCode OpenRAIL-M text distributed with StarCoder2. Primary text reviewed. BigCode states this is not an OSI license | Open-weight, restricted | Commercial use is allowed only if the use restrictions travel with the model, including no malware generation and disclosure when machine-generated code is presented as public content |
| CodeGemma and CodeGemma 1.1 | Gemma Terms of Use appendix, last modified 1 April 2026, lists CodeGemma. The Hugging Face repo is gated. Primary text reviewed | Open-weight, restricted. Not OSI | Use must follow the Gemma prohibited-use policy. Redistribution has notice duties. Google reserves a right to restrict use it believes violates the terms |
| Granite Code 3B, 8B, 20B, 34B base and instruct | IBM `granite-code-models` README: “All Granite Code Models are distributed under Apache 2.0”. Publisher statement | OSI-permissive, Apache-2.0 | Allowed. Confirm the file in the exact repo, including later Granite 3.x or 4.x code checkpoints, which were not all re-read |
| Llama 3.1, 3.2, and Llama 4 | Meta community license texts. Primary text reviewed | Open-weight, restricted. Not OSI | Commercial use is allowed under the acceptable-use policy, “Built with Llama” attribution, and a notice file. If the licensee had more than 700 million monthly active users on the version’s release date, Meta’s separate license is required. Llama 3.3’s file was **not** opened; do not assume it is identical |

## Reasoning models

| Family | What was checked | Class | Commercial use |
| --- | --- | --- | --- |
| QwQ-32B | Qwen blog, 6 March 2025, Apache-2.0. Publisher statement | OSI-permissive | Allowed |
| Qwen3 dense and MoE sizes listed on the Qwen3 cards (0.6B through 235B-A22B) | Model-card license fields reported as Apache-2.0. Publisher cards, not every blob re-read | OSI-permissive if the file matches | Allowed when the file is Apache-2.0. Qwen3-Max is a closed API and is out of scope |
| DeepSeek-R1 | See above | MIT for the R1 weights | See distill caveat |
| Magistral Small 2506 | Hugging Face card states Apache-2.0. Publisher statement | OSI-permissive | Allowed if the file matches |
| Mistral Small 4 | Mistral docs: Apache-2.0. Publisher statement | OSI-permissive | Allowed if the file matches |
| Other Mistral “open” models | Mistral help center, 12 August 2026: most are Apache-2.0; some use the modified MIT with the USD 20 million monthly revenue cap | Depends on the card | Read that model’s card. There is no single Mistral license |

## Embedding models

| Model | What was checked | Class | Commercial use |
| --- | --- | --- | --- |
| Qwen3-Embedding 0.6B, 4B, 8B | `Qwen/Qwen3-Embedding-8B` LICENSE is Apache-2.0. Primary text reviewed for that file; the smaller sizes are the same family announcement | OSI-permissive | Allowed |
| Qwen3-Reranker | Same family, reported Apache-2.0. Confirm the file | OSI-permissive if confirmed | Allowed if the file matches |
| BAAI bge-m3 | Publisher materials and 2026 indexes say MIT. The raw blob was not re-downloaded here | OSI-permissive, pending the file | Allowed if the file is MIT |
| nomic-embed-text v1 and v1.5 | Apache License 2.0 text fetched on 26 November 2026 from the contrastors repository `LICENSE`. The Hugging Face checkpoint has no `LICENSE` blob; the card field is apache-2.0 | OSI-permissive | Allowed |
| jina-embeddings-v3 and jina-reranker-v2 | Reported CC-BY-NC-4.0 | Restricted | Non-commercial. Not a default |
| jina-embeddings-v4 | The model README has been reported to say the correct license is the Qwen Research License because it derives from Qwen2.5-VL-3B. **Confirm the file.** Do not treat it as Apache | Open-weight, restricted if that README is current | Non-commercial unless a separate license exists |
| jina-embeddings-v5 text and omni weights | Reported CC-BY-NC-4.0 in November 2026 indexes | Restricted | Non-commercial for the self-hosted weights |
| EmbeddingGemma | Reported Gemma terms, gated. **Unverified** in this session | Unverified | Do not default |
| Snowflake Arctic Embed | Secondary sources say Apache-2.0. **Unverified** against the blob | Unverified | Confirm the file |

## Vision models

Qwen2.5-VL does not have one license.

| Checkpoint | What was checked | Class | Commercial use |
| --- | --- | --- | --- |
| Qwen2.5-VL-3B-Instruct | License indexes and a 13 November 2026 fetch: LICENSE is the Qwen Research License, non-commercial | Open-weight, restricted | Not allowed without a commercial license |
| Qwen2.5-VL-7B-Instruct and 32B-Instruct | Card front matter says `apache-2.0`. A 13 November 2026 check reported the LICENSE URL returning 404. Card and file disagree | Unverified until the file in the download matches Apache-2.0 | Do not default on the card field alone |
| Qwen2.5-VL-72B-Instruct | Qwen License Agreement, 100 million monthly active users threshold | Open-weight, restricted | Allowed below that threshold; otherwise ask Alibaba Cloud |
| Qwen2.5-VL AWQ community builds | At least one 7B-AWQ was reported with a Qwen License file while the tag said Apache-2.0 | Unverified / conflicting | Read the file in that repo |
| Qwen3-VL and Qwen3-VL-Embedding | Not classified. The Qwen2.5-VL GitHub repo now redirects toward Qwen3-VL. **Unverified** | Unverified | Do not default |
| Llama 3.2 Vision | Llama 3.2 Community License. Primary text reviewed | Open-weight, restricted | Same 700 million MAU clause, AUP, and attribution as Llama 3.2 |
| Pixtral 12B and Pixtral Large | Not re-read in this session. **Unverified**. Pixtral Large has previously been published under a research license | Unverified | Confirm the card |

## What Harbor should default to, once Phase 3 exists

The catalog is data. These are licensing preferences, not hardcoded model names.

Prefer checkpoints whose file is Apache-2.0 or MIT: Qwen2.5-Coder except the 3B, Qwen3-Coder cards that match Apache-2.0, Qwen3 and QwQ where the file is Apache-2.0, Granite Code, Devstral Small 2, Qwen3-Embedding, nomic-embed-text, and bge-m3 after the MIT file is confirmed.

Do not default: Qwen2.5-Coder-3B, Qwen2.5-VL-3B, Devstral 2 123B if the revenue cap matters, Llama community models, CodeGemma, StarCoder2, DeepSeek custom-license weights, Jina NC weights, or any row marked unverified.

DeepSeek-R1 itself is MIT, which is permissive, but a Llama distill is not “just MIT”.

## Scanners and test tools

| Tool | What was checked | Class | Harbor note |
| --- | --- | --- | --- |
| Semgrep Community Edition engine | Semgrep licensing docs. Primary text reviewed | LGPL-2.1 | Run it as a separate executable. Semgrep-maintained registry rules are under the Semgrep Rules License, not LGPL. That license limits use in competing products and SaaS. Third-party rules keep their own licenses. Do not vendor Pro rules |
| CodeQL CLI | GitHub CodeQL terms in `github/codeql-cli-binaries`. Primary text reviewed | Not open source | Without a paid GitHub Advanced Security / Code Security license: academic research, demos, and analysis of OSI-licensed open-source code only. CI database creation is limited to open-source codebases hosted on GitHub.com. Private code and general CI are not permitted. Standard library queries are a separate MIT project; the CLI terms still govern the engine |
| SpotBugs | Commonly LGPL-2.1. The jar’s license was not re-read here | LGPL, confirm the jar | Find Security Bugs is separately licensed; confirm that jar too |
| OWASP Dependency-Check | Commonly Apache-2.0. File not re-read here | Apache-2.0 if the file matches | The NVD data feed is a network update. An offline run uses the last downloaded database |
| Trivy | Commonly Apache-2.0. File not re-read here | Apache-2.0 if the file matches | Vulnerability data and some checks have their own terms. Database refresh needs a network |
| Gitleaks | Commonly MIT. File not re-read here | MIT if the file matches | The default rules ship with the tool; confirm the version’s notice |
| ESLint | MIT. Not re-read this session | MIT | Plugins have their own licenses |
| SonarQube Community Build | Sonar’s license page. Primary text reviewed | LGPL-3.0 for the Community Build source without analyzers. Since 29 November 2024 the binaries stay LGPL-3.0 and the bundled analyzers are Sonar Source-Available License 1.0 | SSAL is not an OSI license. Commercial editions are out of scope. Do not require SonarQube Server as a mandatory dependency |
| JaCoCo | Commonly EPL-2.0. File not re-read | EPL-2.0 if the file matches | EPL obligations apply if Harbor distributes it |
| JUnit 5 | Commonly EPL-2.0. File not re-read | EPL-2.0 if the file matches | Test dependency of user projects, not of Harbor’s runtime |
| Mockito | Commonly MIT. File not re-read | MIT if the file matches | User-project test dependency |
| Jest | Commonly MIT. File not re-read | MIT if the file matches | User-project test dependency |
| Playwright | Commonly Apache-2.0. File not re-read | Apache-2.0 if the file matches | Browsers it downloads have their own terms |

## Datastores named in the platform scope

| Component | What was checked | Class | Note |
| --- | --- | --- | --- |
| SQLite | Public domain. Phase 1 uses it | Permissive | Default store |
| PostgreSQL | PostgreSQL license, permissive. Not re-read this session | Permissive | Preferred if a server database is needed later |
| MongoDB server | SSPL is the current server license and is not OSI. The driver is a separate Apache-2.0 project. Not re-read this session | Source-available server | Do not make MongoDB mandatory |
| Redis 8 and later | redis.io license page. Primary text reviewed | Tri-license: RSALv2, SSPLv1, or AGPLv3 | RSALv2 and SSPL are not OSI. AGPLv3 is OSI and is a strong copyleft with a network clause. Redis 7.2 and earlier stay BSD-3. Redis 7.4 is RSAL/SSPL only |
| Valkey | GitHub license BSD-3-Clause. Publisher statement | OSI-permissive | Prefer Valkey when a Redis-compatible store is needed |
| ChromaDB and Qdrant engines | Commonly Apache-2.0. Files not re-read | Apache-2.0 if the files match | Local only. No Qdrant Cloud requirement |

## Engines and libraries Harbor expects to use later

Ollama and llama.cpp are commonly MIT. vLLM and Hugging Face Transformers are commonly Apache-2.0. PyTorch is BSD-style. NVIDIA’s CUDA drivers and cuDNN are proprietary and are a hardware dependency, not a Harbor dependency. LangGraph and LangChain are commonly MIT. None of these packages are installed in Phase 1, and their license files were not re-read in this session.

Electron, React, Vite, Monaco, FastAPI, and Pydantic are permissive (MIT, or MIT/Apache as published). Monaco is not bundled yet.

## Attention list

1. Do not treat “open weights” as Apache-2.0. Qwen2.5-Coder-3B, Qwen2.5-VL-3B, CodeGemma, StarCoder2, Llama, and DeepSeek-Coder weights are restricted or non-OSI.
2. Devstral 2 123B has a revenue cap even though the text looks like MIT.
3. Qwen2.5-VL 7B/32B cards say Apache-2.0 while a license file was reported missing. Classify the file you download.
4. CodeQL’s CLI terms block private-code and general CI use unless GitHub’s paid product covers that use.
5. Semgrep rules are not LGPL just because the engine is.
6. Sonar analyzers in Community Build are source-available, not LGPL, since 29 November 2024.
7. Redis 8 is not the old BSD license. Valkey remains BSD.
8. MongoDB server is SSPL. Keep it optional.
9. Jina v3/v5 weights are non-commercial. Jina v4 may inherit a Qwen research license.
