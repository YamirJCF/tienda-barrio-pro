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
};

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
  const sessions = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/cash_sessions?store_id=eq.${storeId}&select=id`,
    { method: 'GET' }
  );
  const sessionIds = Array.isArray(sessions) && sessions.length > 0 ? sessions.map((s) => s.id).join(',') : null;

  if (sessionIds) {
    await apiRequest(
      supabaseUrl,
      serviceRoleKey,
      `/rest/v1/cash_movements?session_id=in.(${sessionIds})`,
      { method: 'DELETE' }
    );
  }
  await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/sales?store_id=eq.${storeId}`,
    { method: 'DELETE' }
  );
  await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/inventory_batches?product_id=in.(${productIds})`,
    { method: 'DELETE' }
  );
  await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/inventory_movements?product_id=in.(${productIds})`,
    { method: 'DELETE' }
  );
  if (sessionIds) {
    await apiRequest(
      supabaseUrl,
      serviceRoleKey,
      `/rest/v1/inventory_movements?session_id=in.(${sessionIds})`,
      { method: 'DELETE' }
    );
  }
  await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/supplier_payments?store_id=eq.${storeId}`,
    { method: 'DELETE' }
  );
  await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/supplier_invoices?store_id=eq.${storeId}`,
    { method: 'DELETE' }
  );
  await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/suppliers?store_id=eq.${storeId}`,
    { method: 'DELETE' }
  );
  const existingClients = await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/clients?store_id=eq.${storeId}&select=id`,
    { method: 'GET' }
  );
  if (Array.isArray(existingClients) && existingClients.length > 0) {
    const cIds = existingClients.map((c) => c.id).join(',');
    await apiRequest(
      supabaseUrl,
      serviceRoleKey,
      `/rest/v1/client_ledger?client_id=in.(${cIds})`,
      { method: 'DELETE' }
    );
  }
  await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/clients?store_id=eq.${storeId}`,
    { method: 'DELETE' }
  );
  await apiRequest(
    supabaseUrl,
    serviceRoleKey,
    `/rest/v1/cash_sessions?store_id=eq.${storeId}`,
    { method: 'DELETE' }
  );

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

  return { adminUserId, adminEmail, storeId, productCount: products.length };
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
