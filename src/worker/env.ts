/** D1Database / Fetcher / R2Bucket 由 tsconfig 的 workers-types 全局声明提供 */

/** Workers AI binding 的最小接口（不依赖 workers-types 的版本差异） */
export interface AiBinding {
  run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export interface Env {
  ASSETS: Fetcher;
  AI: AiBinding;
  DB: D1Database;
  VIDEOS: R2Bucket;
  MOCK_AI?: string;
}
