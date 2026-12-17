# Hardware-dependent features

Harbor’s Phase 1 window does not load a model and does not run a scanner. These notes are for later phases so the UI can tell the truth about the machine in front of it.

## Always local

File browsing, the command palette, themes, SQLite history, and the API proxy work on CPU with no GPU and no network. A network is needed only to install Harbor’s own dependencies the first time, and later for the labeled actions below.

## Inference

| Capability | Depends on | What to show |
| --- | --- | --- |
| GGUF through llama.cpp or Ollama | CPU works. NVIDIA CUDA, Apple Metal, and some AMD/Vulkan builds are faster and are optional | Estimated RAM for the quantization, and VRAM only when a GPU offload is selected |
| vLLM | Typically an NVIDIA GPU with enough VRAM. Some AMD builds exist and are not the default assumption | Refuse to offer vLLM when no supported GPU is visible, instead of falling back to a cloud server |
| Transformers | PyTorch CPU, CUDA, or MPS | Same rule: local device or a clear “not available on this machine” |
| Embeddings | Often fit on CPU for the smaller Apache/MIT models | Context length and dimension, not a cloud bill |
| Vision models | Higher RAM/VRAM than text models of the same parameter count | Do not offer a vision agent when the selected model is not loaded |
| Context window | Model config, not the IDE | Router must shrink retrieved context to the loaded model’s window |

Quantization changes memory more than the parameter count does. The catalog stores an estimate. The running engine’s report wins when it disagrees.

Hot swap is engine-specific. If the engine cannot unload, the UI says a restart of that engine is required. It does not switch to a hosted model.

## Scanners and tests

| Tool | Extra requirement |
| --- | --- |
| CodeQL compiled languages | A build that the CodeQL CLI can observe, plus a license that covers that codebase |
| SpotBugs | Compiled JVM bytecode |
| JaCoCo | A test run that executes the code |
| SonarQube Community Build | A JVM and a local server. It is heavy. It is optional |
| Playwright | Browser binaries and their platform packages |
| Container isolation | A local container runtime. If it is missing, say so. Do not silently run on the host |
| Vulnerability DB updates | Network, and a last-updated timestamp when offline |

## Desktop limits

- Linux inotify watches are finite. A large monorepo can exhaust them. The watcher already skips `node_modules` and build folders. Phase 2 should surface `ENOSPC` instead of going silent.
- Electron GPU acceleration can be disabled on remote or virtual displays. The UI still has to work.
- Windows and Linux path policy both go through the same relative-path rules. Drive letters stay inside the main process.
- Very large directories return the first 5,000 visible entries and a truncated flag.

## Features that need a network, and must be labeled

- First-time install of Harbor’s dependencies.
- Model weight downloads and checksum fetches.
- Scanner vulnerability and rule updates.
- Optional documentation lookups the user explicitly runs.

None of these run in the background in Phase 1. None of them may be replaced by a cloud model call.
