/** Rewrite a packaged worker URL so Chromium can load it outside app.asar. */

export function workerModuleUrl(assetUrl: string): string {
  if (assetUrl.includes("app.asar") && !assetUrl.includes("app.asar.unpacked")) {
    return assetUrl.replaceAll("app.asar", "app.asar.unpacked");
  }
  return assetUrl;
}

export function workerBootstrap(moduleUrl: string): string {
  return `import ${JSON.stringify(moduleUrl)};\n`;
}

export function editorModelUri(relativePath: string): string {
  const encoded = relativePath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  return `inmemory://harbor/${encoded}`;
}
