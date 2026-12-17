/**
 * Session Lifecycle Coordinator (capa services — hoja del grafo)
 *
 * PLAN_DECISION_3: desacopla stores/auth.ts de los 9 stores operativos.
 * Cada store montado registra sus propios handlers de limpieza de RAM;
 * auth.ts los invoca en destroyAllLocalData() sin importar ningún store.
 *
 * Aislado por instancia activa de Pinia (WeakMap) para evitar fugas entre
 * tests y soportar createPinia() múltiple. Sin dependencias a stores/,
 * data/, composables/ ni views/.
 */
import { getActivePinia, type Pinia } from 'pinia';

interface SessionLifecycleBucket {
    teardownHandlers: Set<() => void>;
    cartDiscardHandlers: Set<() => void>;
}

const bucketsByPinia = new WeakMap<Pinia, SessionLifecycleBucket>();

function getBucket(createIfMissing: boolean): SessionLifecycleBucket | null {
    const pinia = getActivePinia();
    if (!pinia) return null;
    let bucket = bucketsByPinia.get(pinia);
    if (!bucket && createIfMissing) {
        bucket = { teardownHandlers: new Set(), cartDiscardHandlers: new Set() };
        bucketsByPinia.set(pinia, bucket);
    }
    return bucket ?? null;
}

/** Registra un handler de limpieza de RAM para el Pinia activo (ej. vaciar estado de un store). */
export function registerSessionTeardown(handler: () => void): void {
    const bucket = getBucket(true);
    if (bucket) bucket.teardownHandlers.add(handler);
}

/** Registra un handler de descarte de carrito en curso (ej. pase diario expirado). */
export function registerSessionCartDiscard(handler: () => void): void {
    const bucket = getBucket(true);
    if (bucket) bucket.cartDiscardHandlers.add(handler);
}

/** Ejecuta todos los handlers de limpieza registrados en el Pinia activo. */
export function runSessionTeardown(): void {
    const bucket = getBucket(false);
    if (!bucket) return;
    for (const handler of Array.from(bucket.teardownHandlers)) {
        handler();
    }
}

/** Ejecuta todos los handlers de descarte de carrito registrados en el Pinia activo. */
export function runSessionCartDiscard(): void {
    const bucket = getBucket(false);
    if (!bucket) return;
    for (const handler of Array.from(bucket.cartDiscardHandlers)) {
        handler();
    }
}