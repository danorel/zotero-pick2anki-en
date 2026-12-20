// ============ Shared HTTP types ============
// Separate file to avoid import cycles between http.ts and the adapters.

/** Request options */
export interface HttpRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** text (default) or binary */
  responseType?: "text" | "arraybuffer";
  timeout?: number;
}

/** Response shape returned for every status (only network errors throw) */
export interface HttpResponse {
  status: number;
  text: string;
  json: unknown;
  arrayBuffer: ArrayBuffer | null;
}
