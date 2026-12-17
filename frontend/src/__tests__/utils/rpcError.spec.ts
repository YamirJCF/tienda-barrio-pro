import { describe, it, expect } from 'vitest';
import {
  extractRpcErrorCode,
  extractRpcErrorMessage,
  isRpcErrorCode,
  stripRpcErrorPrefix,
} from '../../utils/rpcError';

describe('rpcError utility', () => {
  it('extrae el código prefijado cuando Postgres devuelve P0001', () => {
    const err = { code: 'P0001', message: 'ADMIN_ONLY_ACTION: Solo el Administrador puede ejecutar esto.' };
    expect(extractRpcErrorCode(err)).toBe('ADMIN_ONLY_ACTION');
    expect(isRpcErrorCode(err, 'ADMIN_ONLY_ACTION')).toBe(true);
    expect(isRpcErrorCode(err, 'P0001')).toBe(true);
    expect(isRpcErrorCode(err, 'NO_OPEN_SESSION')).toBe(false);
  });

  it('extrae el código prefijado incluso cuando SQLSTATE es 42501 y mantiene compatibilidad con 42501', () => {
    const err = { code: '42501', message: 'ADMIN_ONLY_ACTION: Permiso denegado' };
    expect(extractRpcErrorCode(err)).toBe('ADMIN_ONLY_ACTION');
    expect(isRpcErrorCode(err, 'ADMIN_ONLY_ACTION')).toBe(true);
    expect(isRpcErrorCode(err, '42501')).toBe(true);
  });

  it('devuelve el SQLSTATE estructurado cuando no hay prefijo en el mensaje', () => {
    const err = { code: '42501', message: 'permission denied for table cash_sessions' };
    expect(extractRpcErrorCode(err)).toBe('42501');
    expect(isRpcErrorCode(err, '42501', 'ADMIN_ONLY_ACTION')).toBe(true);
  });

  it('acepta Error nativo y strings directos con código prefijado o exacto', () => {
    expect(extractRpcErrorCode(new Error('BATCH_STOCK_INSUFFICIENT: saldo insuficiente'))).toBe(
      'BATCH_STOCK_INSUFFICIENT'
    );
    expect(extractRpcErrorCode('OFFLINE_NOT_ALLOWED: sin conexión')).toBe('OFFLINE_NOT_ALLOWED');
    expect(extractRpcErrorCode('SHIFT_EXPIRED_24H')).toBe('SHIFT_EXPIRED_24H');
  });

  it('mapea el mensaje legado de caja ya abierta al código CASH_ALREADY_OPEN', () => {
    expect(extractRpcErrorCode(new Error('Ya existe una caja abierta para esta tienda'))).toBe(
      'CASH_ALREADY_OPEN'
    );
    expect(isRpcErrorCode('Ya existe una caja abierta', 'CASH_ALREADY_OPEN')).toBe(true);
  });

  it('devuelve undefined para errores sin código ni prefijo y limpia prefijos de mensaje', () => {
    expect(extractRpcErrorCode(new Error('Error inesperado de red'))).toBeUndefined();
    expect(extractRpcErrorCode(null)).toBeUndefined();
    expect(extractRpcErrorMessage(new Error('Detalle'))).toBe('Detalle');
    expect(stripRpcErrorPrefix('INSUFFICIENT_CHANNEL_FUNDS: Saldo insuficiente en Nequi')).toBe(
      'Saldo insuficiente en Nequi'
    );
  });
});
