// Cloudflare Workers types
declare global {
  interface KVNamespace {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  }
}

export interface Env {
  AGENT_KEY: string;
  AGENT_ID: string;
  MULERUN_API_KEY: string;
  MULERUN_API_BASE?: string;
  METERING_ENDPOINT: string;
  METERING_GET_ENDPOINT?: string;
  PRICING_MARKUP_MULTIPLIER?: string;
  SMARTPDF_KV?: KVNamespace;
  DEV_SESSION_ALLOWLIST?: string;
  SESSION_ALLOWED_ORIGINS?: string;
  SESSION_TTL_SECONDS?: string;
  SESSION_VALIDATION_DISABLED?: string;
  LOG_LEVEL?: string;
  INTERNAL_METERING_TOKEN?: string;
  WORD_FC_URL?: string;
  WORD_FC_BEARER?: string;
  // Volcengine Doubao (for context compression)
  ARK_API_KEY?: string;
  ARK_MODEL?: string;
}

export interface PagesFunction {
  (context: {
    request: Request;
    env: Env;
    next: () => Promise<Response>;
  }): Promise<Response>;
}

export interface PagesFunctionWithEnv {
  (context: {
    request: Request;
    env: Env;
    next: () => Promise<Response>;
  }): Promise<Response>;
}
