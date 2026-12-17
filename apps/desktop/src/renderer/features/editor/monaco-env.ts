import * as monaco from "monaco-editor";
import { typescript } from "monaco-editor";
import cssWorkerUrl from "monaco-editor/language/css/css.worker?worker&url";
import editorWorkerUrl from "monaco-editor/editor/editor.worker?worker&url";
import htmlWorkerUrl from "monaco-editor/language/html/html.worker?worker&url";
import jsonWorkerUrl from "monaco-editor/language/json/json.worker?worker&url";
import tsWorkerUrl from "monaco-editor/language/typescript/ts.worker?worker&url";
import { bindEditor } from "./editor-handle";
import { workerBootstrap, workerModuleUrl } from "./monaco-workers";
import { registerTabAutocomplete } from "./tab-autocomplete";

let ready = false;
let instance: monaco.editor.IStandaloneCodeEditor | null = null;

export function ensureMonaco(): typeof monaco {
  if (!ready) {
    self.MonacoEnvironment = {
      getWorker(_workerId, label) {
        return openWorker(workerUrl(label));
      },
    };
    typescript.typescriptDefaults.setEagerModelSync(true);
    typescript.javascriptDefaults.setEagerModelSync(true);
    registerTabAutocomplete(monaco);
    ready = true;
  }
  return monaco;
}

function workerUrl(label: string): string {
  if (label === "json") return jsonWorkerUrl;
  if (label === "css" || label === "scss" || label === "less") return cssWorkerUrl;
  if (label === "html" || label === "handlebars" || label === "razor") return htmlWorkerUrl;
  if (label === "typescript" || label === "javascript") return tsWorkerUrl;
  return editorWorkerUrl;
}

export function openWorker(assetUrl: string): Worker {
  const moduleUrl = new URL(workerModuleUrl(assetUrl), window.location.href).href;
  const blob = new Blob([workerBootstrap(moduleUrl)], { type: "text/javascript" });
  return new Worker(URL.createObjectURL(blob), { type: "module" });
}

export function bindMonaco(editor: monaco.editor.IStandaloneCodeEditor | null): void {
  instance = editor;
  bindEditor(editor);
}

export function monacoEditor(): monaco.editor.IStandaloneCodeEditor | null {
  return instance;
}

export function monacoTheme(theme?: string): string {
  const name = theme || document.documentElement.dataset.theme;
  if (name === "light") return "vs";
  if (name === "hc-light") return "hc-light";
  if (name === "hc-dark") return "hc-black";
  return "vs-dark";
}
