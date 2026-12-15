/** Sanitized, structured E10 transport failures; raw driver messages may contain data or secrets. */
export class E10ReadError extends Error {
  constructor(readonly code: string, readonly retryable: boolean) {
    super(code === 'E10_READ_TIMEOUT' ? 'E10读取超时' : code === 'E10_CONNECTION_INTERRUPTED' ? 'E10只读连接中断' : 'E10只读适配器失败');
    this.name = 'E10ReadError';
  }
}

export function e10ReadFailure(stderr: string): E10ReadError {
  try {
    const value = JSON.parse(stderr.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '{}');
    if (value.retryable === true && value.code === 'E10_READ_TIMEOUT') return new E10ReadError(value.code, true);
    if (value.retryable === true && value.code === 'E10_CONNECTION_INTERRUPTED') return new E10ReadError(value.code, true);
  } catch { /* Do not leak unstructured stderr into logs. */ }
  return new E10ReadError('E10_READ_FAILED', false);
}
