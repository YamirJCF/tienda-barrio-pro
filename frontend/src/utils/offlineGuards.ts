/**
 * Candados operativos para modo offline tras recarga (F5) y validación en POS.
 * Cumple FRD-012-01 RN-OFF-08 (turno < 24h) y SDD-013 RN-013-01 / RN-013-11 (cambio de día).
 */
export interface OfflineCheckoutLockInput {
  isOnline: boolean;
  isAdmin: boolean;
  isCashOpen: boolean;
  isStaleSession: boolean;
  lastApprovedAt?: string | null;
  now?: Date;
}

function getBogotaDateKey(dateInput: Date | string): string | null {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function getOfflineCheckoutLockReason(input: OfflineCheckoutLockInput): string | null {
  if (input.isOnline) return null;

  // Candado (a): Turno de caja abierto > 24h (P_MAX_HORAS_TURNO / RN-OFF-08)
  if (input.isStaleSession) {
    return 'El turno de caja ha caducado por límite de tiempo. Reconecte a internet para cerrar caja.';
  }

  // Candado (b): Cambio de día calendario para empleados sin turno nocturno abierto < 24h
  if (!input.isAdmin && input.lastApprovedAt) {
    const approvedDay = getBogotaDateKey(input.lastApprovedAt);
    const today = getBogotaDateKey(input.now ?? new Date());
    const hasValidOvernightShift = input.isCashOpen && !input.isStaleSession;

    if (approvedDay && today && approvedDay !== today && !hasValidOvernightShift) {
      return 'Tu pase diario cambió de fecha. Reconecta a internet para renovarlo.';
    }
  }

  return null;
}
