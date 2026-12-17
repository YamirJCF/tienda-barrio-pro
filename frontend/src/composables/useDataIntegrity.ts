/**
 * useDataIntegrity.ts
 *
 * Composable para verificar y sanitizar datos de localStorage antes
 * de que la aplicación intente leerlos. Previene crashes por datos corruptos.
 *
 * PLAN_DECISION_4 (H8 / SDD-028 RN-CACHE-01): las colecciones masivas ya no
 * viven en localStorage. Las claves legacy de colecciones se PURGAN al inicio
 * y la verificación de integridad queda restringida a las 5 claves
 * escalares/UI vigentes.
 */

import { logger } from '../utils/logger';

// ============================================
// TIPOS Y CONFIGURACIÓN
// ============================================

interface StorageKeyConfig {
  key: string;
  validator: (data: unknown) => boolean;
  description: string;
}

/**
 * PLAN_DECISION_4 (H8): claves legacy de colecciones masivas que ya NO son
 * parte de la arquitectura de caché (SDD-028). Se purgan al inicio de
 * checkDataIntegrity(), incluyendo las variantes con prefijo `audit-`
 * generadas por getStorageKey() en modo auditoría.
 */
const LEGACY_COLLECTION_KEYS_TO_PURGE: string[] = [
  'tienda-inventory',
  'tienda-products-db-cache',
  'tienda-clients',
  'tienda-clients-db-cache',
  'tienda-sales',
  'tienda-sales-db-cache',
  'tienda-employees',
  'tienda-expenses',
  'tienda-store-status',
  'tienda-store-status-v2',
  'audit-batches',
  'config',
  // Variantes con prefijo de modo auditoría (getStorageKey)
  'audit-tienda-inventory',
  'audit-tienda-clients',
  'audit-tienda-sales',
  'audit-tienda-employees',
  'audit-tienda-expenses',
];

// Definición de claves críticas y sus validadores
// (solo claves escalares/UI vigentes — SDD-028 RN-CACHE-01)
const CRITICAL_STORAGE_KEYS: StorageKeyConfig[] = [
  {
    key: 'tienda-auth',
    description: 'Autenticación y tiendas',
    validator: (data: unknown): boolean => {
      if (typeof data !== 'object' || data === null) return false;
      const obj = data as Record<string, unknown>;
      // Debe tener un array de 'stores'
      return Array.isArray(obj.stores);
    },
  },
  {
    key: 'tienda-cart',
    description: 'Carrito de compras',
    validator: (data: unknown): boolean => {
      if (typeof data !== 'object' || data === null) return false;
      const obj = data as Record<string, unknown>;
      // Debe tener un array de 'items'
      return Array.isArray(obj.items);
    },
  },
  {
    key: 'tienda-preferences',
    description: 'Preferencias de UI',
    validator: (data: unknown): boolean => {
      return typeof data === 'object' && data !== null;
    },
  },
  {
    key: 'tienda-config',
    description: 'Configuración del sistema',
    validator: (data: unknown): boolean => {
      if (typeof data !== 'object' || data === null) return false;
      const obj = data as Record<string, unknown>;
      // Debe tener un array de 'paymentMethods'
      return Array.isArray(obj.paymentMethods);
    },
  },
  {
    key: 'tienda-cash-register',
    description: 'Cabecera del turno de caja abierto',
    validator: (data: unknown): boolean => {
      if (typeof data !== 'object' || data === null) return false;
      const obj = data as Record<string, unknown>;

      // Prohibido persistir el resumen esperado del admin (POL-SEC-01)
      if ('adminExpectedSummary' in obj && obj.adminExpectedSummary !== null && obj.adminExpectedSummary !== undefined) {
        return false;
      }

      const session = obj.currentSession;
      if (session === undefined || session === null) {
        return true;
      }
      if (typeof session !== 'object') return false;
      const sessionObj = session as Record<string, unknown>;
      // La cabecera persistida exige id y storeId string
      return typeof sessionObj.id === 'string' && typeof sessionObj.storeId === 'string';
    },
  },
];

// ============================================
// RESULTADO DE LA VERIFICACIÓN
// ============================================

export interface IntegrityCheckResult {
  wasCorrupted: boolean;
  repairedKeys: string[];
  validKeys: string[];
  timestamp: string;
}

// ============================================
// FUNCIÓN PRINCIPAL
// ============================================

/**
 * Verifica la integridad de los datos en localStorage.
 * Primero purga las claves legacy de colecciones masivas (ya no parte de la
 * arquitectura SDD-028) y luego valida las 5 claves escalares/UI vigentes.
 * Si encuentra datos corruptos, los elimina automáticamente.
 *
 * @returns Resultado de la verificación con detalles de las reparaciones
 */
export function checkDataIntegrity(): IntegrityCheckResult {
  const result: IntegrityCheckResult = {
    wasCorrupted: false,
    repairedKeys: [],
    validKeys: [],
    timestamp: new Date().toISOString(),
  };

  console.group('🔍 Data Integrity Check');
  logger.log('Iniciando verificación de integridad...');

  // PLAN_DECISION_4 (H8): purga de claves legacy de colecciones
  for (const legacyKey of LEGACY_COLLECTION_KEYS_TO_PURGE) {
    if (localStorage.getItem(legacyKey) !== null) {
      localStorage.removeItem(legacyKey);
      result.wasCorrupted = true;
      result.repairedKeys.push(`${legacyKey} (legacy purged)`);
      logger.log(`🧹 ${legacyKey}: clave legacy de colección purgada`);
    }
  }

  for (const config of CRITICAL_STORAGE_KEYS) {
    const rawData = localStorage.getItem(config.key);

    // Si la clave no existe, es válido (datos vacíos)
    if (rawData === null) {
      logger.log(`⬜ ${config.key}: No existe (OK)`);
      continue;
    }

    try {
      // Intentar parsear JSON
      const parsedData = JSON.parse(rawData);

      // Validar estructura
      if (config.validator(parsedData)) {
        logger.log(`✅ ${config.key}: Válido`);
        result.validKeys.push(config.key);
      } else {
        // Estructura inválida - purgar
        console.warn(`⚠️ ${config.key}: Estructura inválida - PURGANDO`);
        localStorage.removeItem(config.key);
        result.wasCorrupted = true;
        result.repairedKeys.push(config.key);
      }
    } catch (parseError) {
      // JSON corrupto - purgar
      console.warn(`❌ ${config.key}: JSON corrupto - PURGANDO`, parseError);
      localStorage.removeItem(config.key);
      result.wasCorrupted = true;
      result.repairedKeys.push(config.key);
    }
  }

  // Resumen
  if (result.wasCorrupted) {
    console.warn(`🔧 Reparación completada. Claves purgadas: ${result.repairedKeys.join(', ')}`);
  } else {
    logger.log('✨ Todos los datos están íntegros');
  }

  console.groupEnd();

  return result;
}

/**
 * Hook composable para usar en componentes Vue.
 * Ejecuta la verificación y retorna el resultado reactivo.
 */
export function useDataIntegrity() {
  const integrityResult = checkDataIntegrity();

  return {
    wasCorrupted: integrityResult.wasCorrupted,
    repairedKeys: integrityResult.repairedKeys,
    validKeys: integrityResult.validKeys,
    checkDataIntegrity,
  };
}

export default useDataIntegrity;