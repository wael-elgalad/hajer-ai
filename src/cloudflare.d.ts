interface D1Result<T = Record<string, unknown>> { results: T[]; success: boolean; meta?: Record<string, unknown>; }
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}
interface D1Database { prepare(query: string): D1PreparedStatement; batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>; }
interface Queue<T = unknown> { send(message: T): Promise<void>; sendBatch(messages: {body:T}[]): Promise<void>; }
interface Fetcher { fetch(request: Request): Promise<Response>; }
interface ExecutionContext { waitUntil(promise: Promise<unknown>): void; passThroughOnException(): void; }
interface MessageBatch<T = unknown> { messages: {body:T; ack():void; retry():void}[]; }
