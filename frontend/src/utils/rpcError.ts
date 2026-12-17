/**
 * Utilidad centralizada para extraer y comparar códigos de error RPC / PostgREST.
 *
 * Los RPCs de Postgres emiten códigos de negocio mediante el contrato:
 *   RAISE EXCEPTION 'CODIGO_DE_DOMINIO: mensaje legible'
 * donde PostgREST suele devolver `code: 'P0001'` (raise_exception genérico)
 * o un SQLSTATE específico como `'42501'` (insufficient_privilege).
 */

const PREFIX_CODE_RE = /^([A-Z][A-Z0-9_]{2,}):/;
const EXACT_CODE_RE = /^[A-Z][A-Z0-9_]{2,}$/;

const LEGACY_MESSAGE_CODE_MAP: ReadonlyArray<{ pattern: string; code: string }> = [
  { pattern: 'ya existe una caja abierta', code: 'CASH_ALREADY_OPEN' },
];

interface ErrorLike {
  code?: unknown;
  message?: unknown;
}

function asErrorLike(err: unknown): ErrorLike | null {
  if (typeof err === 'object' && err !== null) {
    return err as ErrorLike;
  }
  return null;
}

export function extractRpcErrorMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  const obj = asErrorLike(err);
  if (obj && typeof obj.message === 'string') return obj.message;
  return '';
}

export function extractRpcErrorCode(err: unknown): string | undefined {
  const obj = asErrorLike(err);
  const rawCode = obj && typeof obj.code === 'string' ? obj.code.trim() : '';
  const rawMessage = extractRpcErrorMessage(err).trim();

  // 1. Si el mensaje trae prefijo canónico de dominio ('ADMIN_ONLY_ACTION: ...'),
  //    ese código es más específico que el genérico 'P0001' o '42501'.
  const prefixMatch = rawMessage.match(PREFIX_CODE_RE);
  if (prefixMatch) {
    return prefixMatch[1];
  }

  // 2. Si el error trae un código estructurado distinto al genérico 'P0001', usarlo.
  if (rawCode && rawCode !== 'P0001') {
    return rawCode;
  }

  // 3. Si el mensaje completo es un código en MAYÚSCULAS_CON_GUION_BAJO.
  if (EXACT_CODE_RE.test(rawMessage)) {
    return rawMessage;
  }

  // 4. Mapeo acotado y centralizado de mensajes legados sin prefijo.
  const lower = rawMessage.toLowerCase();
  for (const entry of LEGACY_MESSAGE_CODE_MAP) {
    if (lower.includes(entry.pattern)) {
      return entry.code;
    }
  }

  // 5. Fallback al código SQL crudo (ej. 'P0001') si existe.
  return rawCode || undefined;
}

export function isRpcErrorCode(err: unknown, ...codes: string[]): boolean {
  const extracted = extractRpcErrorCode(err);
  if (extracted && codes.includes(extracted)) {
    return true;
  }
  const obj = asErrorLike(err);
  const rawCode = obj && typeof obj.code === 'string' ? obj.code.trim() : '';
  return Boolean(rawCode && codes.includes(rawCode));
}

export function stripRpcErrorPrefix(message: string): string {
  return message.replace(/^[A-Z][A-Z0-9_]{2,}:\s*/, '').trim();
}
