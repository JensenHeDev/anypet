declare module 'onnxruntime-web' {
  export const env: {
    wasm: {
      wasmPaths?: string | Record<string, string>;
      numThreads?: number;
      proxy?: boolean;
    };
    debug?: boolean;
    logLevel?: string;
  };
}
