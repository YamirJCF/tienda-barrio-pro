# 🦅 Protocolo de Validación: Resiliencia Offline y Sincronización

**Tipo de Prueba:** Pruebas de Integración Reales (Producción o Build Local `npm run build && npm run preview`)
**Objetivo:** Verificar que la aplicación soporte la pérdida total de conectividad, persista los datos ("cache") y se sincronice automáticamente al recuperar la señal.

> **⚠️ FRONTERA DE ENTORNO (`dev` vs `preview`/Producción):**
> La validación de Service Worker, precache y recarga completa (`F5`) sin conexión **DEBE ejecutarse sobre `npm run build && npm run preview`** (o en producción). El servidor `npm run dev` no activa Service Worker.

> **⚠️ ADVERTENCIA CRÍTICA:**
> A diferencia del Modo Auditoría, estas pruebas **SÍ ENVÍAN DATOS** a la base de datos real (Supabase).
> *   **Recomendación:** Use un usuario de prueba o una tienda de prueba para no ensuciar datos contables reales.
> *   **Requisito:** `Audit.off()` debe estar activado (Modo Producción habilitado).

---

## 1. Conceptos Clave

*   **Persistencia ("El Cache"):** La capacidad de la App de guardar datos en su dispositivo (`IndexedDB` y `localStorage`) cuando no hay nube.
*   **Cola de Sincronización (SyncQueue):** El buzón de salida donde se acumulan las ventas esperando internet.
*   **Reconciliación:** El proceso automático de enviar esos datos cuando vuelve la señal.

---

## 2. Herramientas Necesarias

No necesita software especial, solo su navegador (Chrome/Edge):
1.  Presione `F12` para abrir las herramientas de desarrollador.
2.  Vaya a la pestaña **Network** (Red).
3.  Busque el menú desplegable que dice "No throttling" o "Sin limitaciones".
4.  Seleccione **Offline** para "cortar el cable" virtualmente.

---

## 3. Guía Paso a Paso (El "Test de Fuego")

### Escenario A: Lectura Offline (La Prueba de Memoria)
*Objetivo: Verificar que puedo ver mis datos sin internet.*

1.  **Preparación:** Inicie sesión estando conectado para bajar los datos iniciales.
2.  **Corte:** Active **Offline** en la pestaña Network.
3.  **Acción:** Recargue la página (F5) o navegue entre secciones.
4.  **Validación Esperada:**
    *   [ ] La aplicación carga correctamente.
    *   [ ] El inventario y productos son visibles.
    *   [ ] No aparecen pantallas de error ("Dinosaurio de Chrome").
    *   [ ] (Opcional) Aparece un indicador visual de "Sin Conexión".

### Escenario B: Escritura Offline (La Prueba del Buzón)
*Objetivo: Verificar que puedo vender sin internet.*

1.  **Estado:** Mantenga el navegador en **Offline**.
2.  **Acción:** Realice una venta completa en el POS.
3.  **Validación Esperada:**
    *   [ ] La venta se procesa con éxito visualmente (ticket, confirmación).
    *   [ ] El stock local se descuenta inmediatamente.
    *   [ ] La venta aparece en "Historial de Ventas" (localmente).

### Escenario C: Sincronización (La Prueba de Reconciliación)
> **⚠️ REQUISITO PREVIO:** Este paso requiere una conexión Backend (Supabase) funcional.
> Si no tiene backend configurado, **la prueba fallará aquí** (y es el comportamiento esperado).

*Objetivo: Verificar que los datos suben a la nube.*

1.  **Acción:** Desactive el modo **Offline** (vuelva a "No throttling").
2.  **Observación:** Observe la consola (`Console`) o la pestaña Network.
3.  **Validación Esperada (Con Backend Activo):**
    *   [ ] El sistema detecta la red (`Online`).
    *   [ ] La `SyncQueue` se dispara automáticamente con candado *single-flight* (y backoff `2s -> 6s -> 15s` ante fallo transitorio).
    *   [ ] Si el token o pase diario expiró durante el corte, la cola entra en pausa (`PausadaPorAuth`) solicitando re-autenticación sin enviar ventas a DLQ.
    *   [ ] Si el servidor rechaza por `INSUFFICIENT_STOCK`, la venta pasa de inmediato a DLQ sin bloquear el resto de la cola.
    *   [ ] Tras drenar la cola, se refrescan los stores (`sales`, `inventory`, `cashRegister`) y se notifica `"X ventas sincronizadas"`.
    *   [ ] Verifica en Supabase (Dashboard) que la venta creada en el paso B ya existe en la nube.

**Validación Esperada (Sin Backend - Estado Actual):**
    *   [x] El sistema detecta la red (`Online`).
    *   [x] La `SyncQueue` intenta enviar los datos.
    *   [x] **Error Controlado:** La consola muestra error de conexión (404/Network Error) pero la App **NO SE ROMPE**.
    *   [x] Los datos permanecen en la cola o pasan a DLQ (Dead Letter Queue).

---

## 4. Solución de Problemas Comunes

| Síntoma | Diagnóstico | Solución |
| :--- | :--- | :--- |
| **Al recargar offline, sale el dinosaurio.** | El entorno es `npm run dev` (sin SW) o Workbox no tiene `navigateFallback: 'index.html'`. | Probar siempre sobre `npm run build && npm run preview` y verificar `vite.config.ts`. |
| **La venta offline da error.** | La validación de stock local falló, turno >24h (`RN-OFF-08`) o método no permitido (`fiado`). | Revisar logs de consola y estado local de caja/stock. |
| **Al volver online, no sube la venta.** | Error de formato en `p_idempotency_key`, token vencido (`PausadaPorAuth`) o cola atascada sin backoff. | Revisar consola (`[SyncQueue]`) y verificar autenticación activa. |

---

**Firma Digital de Validación:**
*AntiGravity Agent - Lead QA*
