export const exits = {
  INTERNAL: 1,
  INVALID_ARGUMENT: 2,
  CONFIG_INVALID: 2,
  PROFILE_NOT_FOUND: 2,
  AUTH_REQUIRED: 3,
  AUTH_EXPIRED: 3,
  INTERACTIVE_AUTH_REQUIRED: 3,
  PERMISSION_DENIED: 4,
  CONFIRMATION_REQUIRED: 4,
  NOT_FOUND: 5,
  CAPABILITY_UNAVAILABLE: 5,
  KEYRING_UNAVAILABLE: 5,
  CONFLICT: 6,
  STALE_BASE: 6,
  BUSINESS_REJECTED: 6,
  RATE_LIMITED: 7,
  TIMEOUT: 8,
  NETWORK: 8,
  UPSTREAM: 8,
  CONTRACT_MISMATCH: 9,
  OUTCOME_UNKNOWN: 10,
  PARTIAL_RESULT: 10,
  INTERRUPTED: 130,
} as const;
export type ErrorCode = keyof typeof exits;
export type Details = {
  httpStatus?: number;
  serviceCode?: string | number;
  requiredPermission?: string;
  retryAfterSeconds?: number;
  outcomeUnknown?: boolean;
  field?: string;
  retryable?: boolean;
  localRemoved?: boolean;
  remoteRevocation?: string;
};
export class CliError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details: Details = {},
  ) {
    super(message);
  }
  get exitCode() {
    return exits[this.code];
  }
  payload() {
    return { code: this.code, message: this.message, retryable: false, ...this.details };
  }
}
export function invalid(message: string): never {
  throw new CliError('INVALID_ARGUMENT', message);
}
export function configError(message: string): never {
  throw new CliError('CONFIG_INVALID', message);
}
export function mismatch(): never {
  throw new CliError('CONTRACT_MISMATCH', '服务返回的内容不符合接口契约，请检查地址和版本');
}
export function asCliError(error: unknown): CliError {
  if (error instanceof CliError) return error;
  if (error instanceof Error && ['AbortError', 'ExitPromptError', 'AbortPromptError'].includes(error.name))
    return new CliError('INTERRUPTED', '操作已中断');
  return new CliError('INTERNAL', '操作未完成，请检查本机环境和安装文件');
}
