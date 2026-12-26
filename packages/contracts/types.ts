import type { z } from 'zod';
import type { Feature, Selection, Target } from '../core/config.js';
import type { Keychain, Slot } from '../core/credentials.js';
import type { Received, Transport } from '../core/http.js';

export type Effect =
  | 'read'
  | 'observed-read'
  | 'probe'
  | 'private-read'
  | 'session'
  | 'mutation'
  | 'proposal'
  | 'billable'
  | 'message'
  | 'realtime';
export interface Policy {
  id: string;
  command: string;
  endpoint: Target;
  stage: string;
  implementation: 'generated' | 'manual';
  source: string | string[];
  credential: 'none' | Slot;
  effect: Effect;
  retry: 'bounded-read' | 'never';
  exportByDefault: boolean;
  permission?: string;
  requiredScopes?: string[];
  featureGates?: Feature[];
  confirmationRequired?: boolean;
  interactiveOnly?: boolean;
  idempotency?: string;
  writesCredential?: Slot;
  removesCredential?: Slot;
  serverFlags?: string[];
}
export type Value = number | string | boolean;
export type Args = Record<string, Value | undefined>;
export type Result = { data: unknown; meta?: Record<string, unknown> };
export interface Options {
  profile?: string;
  dryRun?: boolean;
  quiet?: boolean;
  interactive: boolean;
  yes?: boolean;
  timeoutMs?: number;
  format: 'json' | 'table';
  lang: 'zh-CN' | 'en';
}
export type Runtime = {
  readStdin?: () => Promise<string>;
  fetchImpl?: typeof fetch;
  openBrowser?: (url: URL) => Promise<void>;
  prompts?: {
    ask: (label: string, hidden?: boolean) => Promise<string>;
    confirm: (label: string) => Promise<void>;
  };
  transport: Transport;
  store: Keychain;
  signal: AbortSignal;
  emit: (event: unknown) => void;
};
export type Context = Runtime &
  Selection & {
    op: Policy;
    options: Options;
    args: Args;
    boundScope?: string;
    confirmedCredential?: import('../core/credentials.js').Credential;
    payload?: unknown;
    summary?: Record<string, number>;
    origin: string;
    identity?: { subject?: string; tenant?: string };
  };
export type Spec = {
  zh: string;
  en: string;
  keywords?: string[];
  example: string;
  ref: string;
  input: z.ZodObject;
  output: z.ZodType;
  positions?: string[];
  query?: Record<string, string>;
  fixedQuery?: Record<string, string>;
  columns?: string[];
  preview?: string[];
  sensitive?: string[];
  timeoutMs?: number;
  manual?: boolean;
  local?: string[];
  bind?: (args: Args) => Args;
  response?: (response: Received, ctx: Context) => unknown;
  project?: (body: unknown, ctx: Context) => Result;
  execute?: (ctx: Context) => Promise<Result>;
  invoke?: (c: Context, args: Record<string, unknown>) => Promise<unknown>;
  beforeRead?: (c: Context, headers: Record<string, string>, url: URL) => Promise<void>;
  streamSchema?: z.ZodType;
  fileSchema?: z.ZodType;
  prepare?: (ctx: Context) => Promise<void>;
};
export type Registry = Record<string, Spec>;
export type Summary = Pick<
  Policy,
  | 'id'
  | 'command'
  | 'stage'
  | 'credential'
  | 'effect'
  | 'permission'
  | 'requiredScopes'
  | 'featureGates'
  | 'confirmationRequired'
  | 'interactiveOnly'
  | 'exportByDefault'
> &
  Pick<Spec, 'zh' | 'en' | 'example' | 'positions' | 'columns' | 'keywords'> & { parameters: string[] };
