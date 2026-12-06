import process from 'node:process';

export const E2E_CONFIG = {
  supabaseUrl: process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321',
  anonKey:
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
  serviceRoleKey:
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU',
  adminEmail: 'e2e.admin@local.test',
  adminPassword: 'E2ePassword123!',
  products: [
    {
      id: 'e2e00000-0000-4000-8000-000000000101',
      name: 'Arroz E2E 1kg',
      plu: '9001',
      price: 4500,
      cost_price: 3200,
      current_stock: 20,
      min_stock: 5,
      category: 'Granos',
      measurement_unit: 'unidad',
      is_weighable: false,
      is_active: true,
    },
    {
      id: 'e2e00000-0000-4000-8000-000000000102',
      name: 'Aceite E2E 1L',
      plu: '9002',
      price: 8500,
      cost_price: 6500,
      current_stock: 15,
      min_stock: 3,
      category: 'Aceites',
      measurement_unit: 'unidad',
      is_weighable: false,
      is_active: true,
    },
  ],
  employees: [
    {
      name: 'Empleado Basico E2E',
      username: 'e2e_basic',
      pin: '1234',
      permissions: {
        canFiar: false,
        canManageInventory: false,
        canOpenCloseCash: false,
        canManageRefunds: false,
      },
    },
    {
      name: 'Empleado Caja E2E',
      username: 'e2e_cash',
      pin: '1234',
      permissions: {
        canFiar: false,
        canManageInventory: false,
        canOpenCloseCash: true,
        canManageRefunds: false,
      },
    },
    {
      name: 'Empleado Fiado E2E',
      username: 'e2e_fiar',
      pin: '1234',
      permissions: {
        canFiar: true,
        canManageInventory: false,
        canOpenCloseCash: false,
        canManageRefunds: false,
      },
    },
    {
      name: 'Empleado Inventario E2E',
      username: 'e2e_inv',
      pin: '1234',
      permissions: {
        canFiar: false,
        canManageInventory: true,
        canOpenCloseCash: false,
        canManageRefunds: false,
      },
    },
    {
      name: 'Empleado Reembolso E2E',
      username: 'e2e_refund',
      pin: '1234',
      permissions: {
        canFiar: false,
        canManageInventory: false,
        canOpenCloseCash: false,
        canManageRefunds: true,
      },
    },
  ],
};

let cachedE2EContext = null;

async function resolveE2EContext() {
  if (cachedE2EContext?.storeId && cachedE2EContext?.adminUserId) {
    return cachedE2EContext;
  }
  const { supabaseUrl, serviceRoleKey, adminEmail } = E2E_CONFIG;
  assertLocalSupabaseUrl(supabaseUrl);

  const usersList = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    '/auth/v1/admin/users?page=1&per_page=100',
    { method: 'GET' }
  );
  const existingUser = (usersList?.users || []).find(
    (u) => u.email?.toLowerCase() === adminEmail.toLowerCase()
  );
  if (!existingUser?.id) {
    throw new Error(`No se encontró usuario Admin (${adminEmail}) en GoTrue local. Ejecuta seedE2ELocal() primero.`);
  }
  const profiles = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/admin_profiles?id=eq.${existingUser.id}&select=store_id&limit=1`,
    { method: 'GET' }
  );
  const storeId = profiles?.[0]?.store_id;
  if (!storeId) {
    throw new Error(`No se encontró admin_profile/store_id para ${existingUser.id}. Ejecuta seedE2ELocal() primero.`);
  }
  cachedE2EContext = { storeId, adminUserId: existingUser.id };
  return cachedE2EContext;
}

/**
 * Limpieza topológica estricta de tablas transaccionales respetando FKs (hojas -> sales -> batches/padres -> suppliers).
 */
async function cleanE2ETransactionalTables(supabaseUrl, serviceRoleKey, storeId, productIds) {
  const [sessions, existingClients, existingBatches] = await Promise.all([
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/cash_sessions?store_id=eq.${storeId}&select=id`, {
      method: 'GET',
    }),
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/clients?store_id=eq.${storeId}&select=id`, {
      method: 'GET',
    }),
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/inventory_batches?product_id=in.(${productIds})&select=id`, {
      method: 'GET',
    }),
  ]);

  const sessionIds = Array.isArray(sessions) && sessions.length > 0 ? sessions.map((s) => s.id).join(',') : null;
  const clientIds =
    Array.isArray(existingClients) && existingClients.length > 0
      ? existingClients.map((c) => c.id).join(',')
      : null;
  const batchIds =
    Array.isArray(existingBatches) && existingBatches.length > 0
      ? existingBatches.map((b) => b.id).join(',')
      : null;

  // Wave 1: tablas hoja que referencian sales/cash_sessions/clients/inventory_batches
  const wave1Deletes = [
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/daily_passes?store_id=eq.${storeId}`, {
      method: 'DELETE',
    }),
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/supplier_payments?store_id=eq.${storeId}`, {
      method: 'DELETE',
    }),
  ];
  if (sessionIds) {
    wave1Deletes.push(
      apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/cash_movements?session_id=in.(${sessionIds})`, {
        method: 'DELETE',
      })
    );
  }
  if (clientIds) {
    wave1Deletes.push(
      apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/client_ledger?client_id=in.(${clientIds})`, {
        method: 'DELETE',
      })
    );
  }
  if (batchIds) {
    wave1Deletes.push(
      apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/inventory_movement_batches?batch_id=in.(${batchIds})`, {
        method: 'DELETE',
      })
    );
  }
  await Promise.all(wave1Deletes);

  // Wave 2: eliminar sales (con cascada sobre sale_items y sale_item_batches) antes de inventory_batches
  await apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/sales?store_id=eq.${storeId}`, { method: 'DELETE' });

  // Wave 3: inventory_batches (tras sale_item_batches e inventory_movement_batches) y clients (tras sales y client_ledger)
  await Promise.all([
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/inventory_batches?product_id=in.(${productIds})`, {
      method: 'DELETE',
    }),
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/clients?store_id=eq.${storeId}`, { method: 'DELETE' }),
  ]);

  // Wave 4: inventory_movements (primero contra-movimientos por reversed_movement_id_fkey NO ACTION, luego el resto)
  const wave4ReversalDeletes = [
    apiRequest(
      supabaseUrl,
      serviceRoleKey,
      `/rest/v1/inventory_movements?product_id=in.(${productIds})&reversed_movement_id=not.is.null`,
      { method: 'DELETE' }
    ),
  ];
  if (sessionIds) {
    wave4ReversalDeletes.push(
      apiRequest(
        supabaseUrl,
        serviceRoleKey,
        `/rest/v1/inventory_movements?session_id=in.(${sessionIds})&reversed_movement_id=not.is.null`,
        { method: 'DELETE' }
      )
    );
  }
  await Promise.all(wave4ReversalDeletes);

  const wave4Deletes = [
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/inventory_movements?product_id=in.(${productIds})`, {
      method: 'DELETE',
    }),
  ];
  if (sessionIds) {
    wave4Deletes.push(
      apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/inventory_movements?session_id=in.(${sessionIds})`, {
        method: 'DELETE',
      })
    );
  }
  await Promise.all(wave4Deletes);

  // Wave 5: supplier_invoices (tras inventory_movements por reference_invoice_id_fkey) y cash_sessions
  await Promise.all([
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/supplier_invoices?store_id=eq.${storeId}`, {
      method: 'DELETE',
    }),
    apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/cash_sessions?store_id=eq.${storeId}`, {
      method: 'DELETE',
    }),
  ]);

  // Wave 6: suppliers (tras supplier_payments y supplier_invoices)
  await apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/suppliers?store_id=eq.${storeId}`, {
    method: 'DELETE',
  });
}

async function getAdminAccessToken() {
  const { supabaseUrl, anonKey, adminEmail, adminPassword } = E2E_CONFIG;
  const tokenRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  if (!tokenRes.ok) {
    throw new Error(`HTTP ${tokenRes.status} en login Admin E2E: ${await tokenRes.text()}`);
  }
  const tokenData = await tokenRes.json();
  return tokenData.access_token;
}

async function adminRpc(accessToken, fnName, params) {
  const { supabaseUrl, anonKey } = E2E_CONFIG;
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} en ${fnName}: ${await res.text()}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export function assertLocalSupabaseUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`UI-0 SEED GUARD: VITE_SUPABASE_URL inválida: "${rawUrl}"`);
  }
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
    throw new Error(
      `UI-0 SEED GUARD: Prohibido ejecutar seed E2E contra host remoto (${parsed.hostname}). Solo 127.0.0.1 o localhost.`
    );
  }
}

async function apiRequest(baseUrl, serviceRoleKey, path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} en ${path}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

export async function seedE2ELocal() {
  const { supabaseUrl, serviceRoleKey, adminEmail, adminPassword, products } = E2E_CONFIG;
  assertLocalSupabaseUrl(supabaseUrl);

  // 1. Obtener o sembrar versiones legales activas locales (requeridas por handle_new_user_atomic en DB efímera limpia)
  let legalVersions = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    '/rest/v1/legal_document_versions?is_active=eq.true&select=id,document_type',
    { method: 'GET' }
  );
  let termsId = legalVersions.find((v) => v.document_type === 'terms_of_service')?.id;
  let privacyId = legalVersions.find((v) => v.document_type === 'privacy_policy')?.id;

  if (!termsId) {
    termsId = 'e2e00000-0000-4000-8000-000000000901';
    await apiRequest(supabaseUrl, serviceRoleKey, '/rest/v1/legal_document_versions?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: termsId,
        document_type: 'terms_of_service',
        version_code: 'v1.0-e2e',
        change_level: 'major',
        content: 'Términos de servicio E2E local',
        change_summary: 'Versión inicial E2E',
        is_active: true,
      }),
    });
  }

  if (!privacyId) {
    privacyId = 'e2e00000-0000-4000-8000-000000000902';
    await apiRequest(supabaseUrl, serviceRoleKey, '/rest/v1/legal_document_versions?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: privacyId,
        document_type: 'privacy_policy',
        version_code: 'v1.0-e2e',
        change_level: 'major',
        content: 'Política de privacidad E2E local',
        change_summary: 'Versión inicial E2E',
        is_active: true,
      }),
    });
  }

  // 2. Buscar o crear usuario Admin verificado vía GoTrue Admin API local
  const usersList = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    '/auth/v1/admin/users?page=1&per_page=100',
    { method: 'GET' }
  );
  const existingUser = (usersList?.users || []).find(
    (u) => u.email?.toLowerCase() === adminEmail.toLowerCase()
  );

  let adminUserId;
  if (existingUser) {
    adminUserId = existingUser.id;
    await apiRequest(supabaseUrl, serviceRoleKey, `/auth/v1/admin/users/${adminUserId}`, {
      method: 'PUT',
      body: JSON.stringify({
        password: adminPassword,
        email_confirm: true,
        user_metadata: {
          owner_name: 'Admin E2E',
          store_name: 'Tienda E2E Local',
          accepted_terms_version_id: termsId,
          accepted_privacy_version_id: privacyId,
        },
      }),
    });
  } else {
    const created = await apiRequest(supabaseUrl, serviceRoleKey, '/auth/v1/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email: adminEmail,
        password: adminPassword,
        email_confirm: true,
        user_metadata: {
          owner_name: 'Admin E2E',
          store_name: 'Tienda E2E Local',
          accepted_terms_version_id: termsId,
          accepted_privacy_version_id: privacyId,
        },
      }),
    });
    adminUserId = created.id;
  }

  // 3. Leer el store_id creado atómicamente por handle_new_user_atomic
  const profiles = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/admin_profiles?id=eq.${adminUserId}&select=store_id`,
    { method: 'GET' }
  );
  const storeId = profiles?.[0]?.store_id;
  if (!storeId) {
    throw new Error(`No se encontró admin_profile/store_id para ${adminUserId}`);
  }

  // 3b. Garantizar default_credit_limit operativo vía RPC autorizado (en vez de PATCH directo a stores)
  const tokenRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: E2E_CONFIG.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  if (!tokenRes.ok) {
    throw new Error(`HTTP ${tokenRes.status} en login seed Admin: ${await tokenRes.text()}`);
  }
  const tokenData = await tokenRes.json();
  const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/rpc_actualizar_cupo_credito_global`, {
    method: 'POST',
    headers: {
      apikey: E2E_CONFIG.anonKey,
      Authorization: `Bearer ${tokenData.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_store_id: storeId,
      p_default_credit_limit: 100000,
    }),
  });
  if (!rpcRes.ok) {
    throw new Error(`HTTP ${rpcRes.status} en rpc_actualizar_cupo_credito_global: ${await rpcRes.text()}`);
  }

  // 4. Limpiar estado operativo previo de la tienda E2E (orden topológico estricto de FKs)
  const productIds = products.map((p) => p.id).join(',');
  await cleanE2ETransactionalTables(supabaseUrl, serviceRoleKey, storeId, productIds);

  // 5. Upsert 2 productos con stock inicial y su lote FIFO consistente
  for (let i = 0; i < products.length; i += 1) {
    const product = products[i];
    await apiRequest(supabaseUrl, serviceRoleKey, '/rest/v1/products?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        ...product,
        store_id: storeId,
      }),
    });

    await apiRequest(supabaseUrl, serviceRoleKey, '/rest/v1/inventory_batches', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        id: `e2e00000-0000-4000-8000-00000000020${i + 1}`,
        product_id: product.id,
        quantity_initial: product.current_stock,
        quantity_remaining: product.current_stock,
        cost_unit: product.cost_price,
        sale_price: product.price,
        created_by: adminUserId,
      }),
    });
  }

  // 6. Sembrar / normalizar los 5 perfiles de empleados vía RPC crear_empleado (PIN 1234)
  const existingEmployees = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/employees?store_id=eq.${storeId}&select=id,username`,
    { method: 'GET' }
  );
  const byUsername = new Map((existingEmployees || []).map((e) => [e.username, e.id]));

  for (const emp of E2E_CONFIG.employees) {
    const existingId = byUsername.get(emp.username);
    if (!existingId) {
      await adminRpc(tokenData.access_token, 'crear_empleado', {
        p_store_id: storeId,
        p_name: emp.name,
        p_username: emp.username,
        p_pin: emp.pin,
        p_permissions: emp.permissions,
      });
    } else {
      await apiRequest(supabaseUrl, serviceRoleKey, `/rest/v1/employees?id=eq.${existingId}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          name: emp.name,
          is_active: true,
          permissions: emp.permissions,
        }),
      });
    }
  }

  cachedE2EContext = { storeId, adminUserId };

  return {
    adminUserId,
    adminEmail,
    storeId,
    productCount: products.length,
    employeeCount: E2E_CONFIG.employees.length,
  };
}

/**
 * Reset rápido (< 1s) de estado transaccional por spec sin tocar GoTrue ni versiones legales.
 */
export async function resetE2ETransactionalState() {
  const startedAt = Date.now();
  const { supabaseUrl, serviceRoleKey, products, employees } = E2E_CONFIG;
  const { storeId, adminUserId } = await resolveE2EContext();
  const productIds = products.map((p) => p.id).join(',');

  // 1-4. Limpieza topológica compartida
  await cleanE2ETransactionalTables(supabaseUrl, serviceRoleKey, storeId, productIds);

  // 5. Restaurar productos + lotes FIFO + permisos/estado activo de los 5 empleados en paralelo
  const restores = [];
  for (let i = 0; i < products.length; i += 1) {
    const product = products[i];
    restores.push(
      apiRequest(supabaseUrl, serviceRoleKey, '/rest/v1/products?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ ...product, store_id: storeId }),
      })
    );
  }
  for (const emp of employees) {
    restores.push(
      apiRequest(
        supabaseUrl,
        serviceRoleKey,
        `/rest/v1/employees?store_id=eq.${storeId}&username=eq.${encodeURIComponent(emp.username)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ is_active: true, permissions: emp.permissions }),
        }
      )
    );
  }
  await Promise.all(restores);

  // Insertar lotes después de upsert de products
  await Promise.all(
    products.map((product, i) =>
      apiRequest(supabaseUrl, serviceRoleKey, '/rest/v1/inventory_batches', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          id: `e2e00000-0000-4000-8000-00000000020${i + 1}`,
          product_id: product.id,
          quantity_initial: product.current_stock,
          quantity_remaining: product.current_stock,
          cost_unit: product.cost_price,
          sale_price: product.price,
          created_by: adminUserId,
        }),
      })
    )
  );

  return { storeId, durationMs: Date.now() - startedAt };
}

/**
 * Polling acotado sobre daily_passes (status=pending) + aprobación vía rpc_gestionar_dispositivo como Admin.
 */
export async function approvePendingDailyPass(
  username,
  { timeoutMs = 10000, pollIntervalMs = 250 } = {}
) {
  const { supabaseUrl, serviceRoleKey } = E2E_CONFIG;
  const { storeId } = await resolveE2EContext();

  const empRows = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/employees?store_id=eq.${storeId}&username=eq.${encodeURIComponent(username)}&select=id&limit=1`,
    { method: 'GET' }
  );
  const employeeId = empRows?.[0]?.id;
  if (!employeeId) {
    throw new Error(`Empleado E2E no encontrado: ${username}`);
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const passes = await apiRequest(
      supabaseUrl,
      serviceRoleKey,
      `/rest/v1/daily_passes?employee_id=eq.${employeeId}&status=eq.pending&order=requested_at.desc&limit=1&select=id`,
      { method: 'GET' }
    );
    const passId = passes?.[0]?.id;
    if (passId) {
      const adminToken = await getAdminAccessToken();
      await adminRpc(adminToken, 'rpc_gestionar_dispositivo', {
        p_pass_id: passId,
        p_action: 'approve',
      });
      return { passId, employeeId };
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`Timeout (${timeoutMs}ms) esperando daily_pass pending para ${username}`);
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('seed-e2e-local.mjs')
) {
  seedE2ELocal()
    .then((result) => {
      console.log('[seed-e2e-local] OK:', JSON.stringify(result));
    })
    .catch((err) => {
      console.error('[seed-e2e-local] ERROR:', err.message);
      process.exit(1);
    });
}
