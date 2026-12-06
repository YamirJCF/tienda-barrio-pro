import { assertLocalSupabaseUrl, seedE2ELocal } from '../../scripts/e2e/seed-e2e-local.mjs';

export default async function globalSetup() {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
  assertLocalSupabaseUrl(supabaseUrl);

  const seeded = await seedE2ELocal();
  console.log('[E2E globalSetup] Seed local verificado:', JSON.stringify(seeded));
}
