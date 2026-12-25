export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EVENTS_QUEUE: Queue;
  LOGIN_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  META_VERIFY_TOKEN?: string;
  META_APP_SECRET?: string;
  META_APP_ID?: string;
  META_PAGE_ACCESS_TOKEN?: string;
  META_WHATSAPP_TOKEN?: string;
  META_PHONE_NUMBER_ID?: string;
  META_WABA_ID?: string;
  META_PAGE_ID?: string;
  META_GRAPH_VERSION?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
  APP_NAME?: string;
}
export type Channel = 'facebook' | 'messenger' | 'whatsapp';
