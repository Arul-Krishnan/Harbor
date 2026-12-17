declare module "monaco-editor-css";
declare module "*?url" {
  const src: string;
  export default src;
}

declare module "*?worker" {
  const WorkerFactory: new () => Worker;
  export default WorkerFactory;
}

declare module "*?worker&url" {
  const src: string;
  export default src;
}
