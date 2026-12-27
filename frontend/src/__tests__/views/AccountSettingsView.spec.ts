import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import AccountSettingsView from '../../views/AccountSettingsView.vue';
import { useAuthStore } from '../../stores/auth';
import { accountRepository, type StoreAccountProfile } from '../../data/repositories/accountRepository';

const mockPush = vi.fn();
const mockBack = vi.fn();
const mockShowSuccess = vi.fn();
const mockIsOnline = ref(true);

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
  }),
}));

vi.mock('../../composables/useDataSource', () => ({
  useDataSource: () => ({
    isOnline: mockIsOnline,
  }),
}));

vi.mock('../../composables/useNotifications', () => ({
  useNotifications: () => ({
    showSuccess: mockShowSuccess,
    showError: vi.fn(),
    showWarning: vi.fn(),
    showInfo: vi.fn(),
  }),
}));

vi.mock('../../data/repositories/accountRepository', () => ({
  accountRepository: {
    getStoreAccount: vi.fn(),
    updateStoreAccount: vi.fn(),
  },
}));

const baseProfile: StoreAccountProfile = {
  store_id: 'store-123',
  owner_name: 'Yamir Local',
  owner_email: 'ycfamir@gmail.com',
  email_verified: true,
  changes_used: 0,
  changes_limit: 3,
  changes_remaining: 3,
  next_allowed_at: null,
  store_name: 'Tienda La María',
  store_nit: '901.234.567-8',
  store_phone: '300 456 7890',
  store_address: 'Cra 14 # 22-10, Centro',
  terms_version: 'v1.0',
  terms_accepted_at: '2026-11-15T15:00:00.000Z',
  privacy_version: 'v1.0',
  privacy_accepted_at: '2026-11-15T15:00:00.000Z',
};

function setupAdminAuth() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const authStore = useAuthStore();
  authStore.isAuthenticated = true;
  authStore.currentUser = {
    id: 'admin-1',
    name: 'Yamir Local',
    email: 'ycfamir@gmail.com',
    type: 'admin',
    storeId: 'store-123',
    permissions: {
      canManageInventory: true,
      canFiar: true,
      canOpenCloseCash: true,
      canManageRefunds: true,
    },
  };
  authStore.stores = [
    {
      id: 'store-123',
      storeName: 'Tienda La María',
      ownerName: 'Yamir Local',
      email: 'ycfamir@gmail.com',
      password: '',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  return { pinia, authStore };
}

describe('AccountSettingsView.vue (C7 / UX-ADR-013)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsOnline.value = true;
  });

  it('hidrata datos del servidor, mantiene correo en solo lectura y guarda actualizando authStore', async () => {
    const { pinia, authStore } = setupAdminAuth();
    vi.mocked(accountRepository.getStoreAccount).mockResolvedValueOnce(baseProfile);
    vi.mocked(accountRepository.updateStoreAccount).mockResolvedValueOnce({
      ...baseProfile,
      owner_name: 'Yamir Editado',
      store_name: 'Tienda Nueva',
      changes_used: 1,
      changes_remaining: 2,
    });

    const wrapper = mount(AccountSettingsView, {
      global: { plugins: [pinia] },
    });

    await flushPromises();

    expect(wrapper.get('[data-testid="account-changes-badge"]').text()).toContain('3/3 cambios');
    expect(wrapper.get('[data-testid="account-email-readonly"]').text()).toContain('ycfamir@gmail.com');
    expect(wrapper.get('[data-testid="account-email-readonly"]').text()).toContain('Verificado');
    expect((wrapper.get('[data-testid="account-save-btn"]').element as HTMLButtonElement).disabled).toBe(true);

    await wrapper.get('#owner-name').setValue('Yamir Editado');
    await wrapper.get('#store-name').setValue('Tienda Nueva');
    expect((wrapper.get('[data-testid="account-save-btn"]').element as HTMLButtonElement).disabled).toBe(false);

    await wrapper.get('[data-testid="account-save-btn"]').trigger('click');
    await flushPromises();

    expect(accountRepository.updateStoreAccount).toHaveBeenCalledWith({
      storeId: 'store-123',
      ownerName: 'Yamir Editado',
      storeName: 'Tienda Nueva',
      nit: '901.234.567-8',
      phone: '300 456 7890',
      address: 'Cra 14 # 22-10, Centro',
    });
    expect(authStore.currentUser?.name).toBe('Yamir Editado');
    expect(authStore.currentStore?.storeName).toBe('Tienda Nueva');
    expect(wrapper.get('[data-testid="account-changes-badge"]').text()).toContain('2/3 cambios');
    expect(mockShowSuccess).toHaveBeenCalledWith('Cambios guardados correctamente.');
  });

  it('muestra banner N3 con Reintentar ante error de carga y recupera al reintentar', async () => {
    const { pinia } = setupAdminAuth();
    vi.mocked(accountRepository.getStoreAccount)
      .mockRejectedValueOnce(new Error('Fallo de red'))
      .mockResolvedValueOnce(baseProfile);

    const wrapper = mount(AccountSettingsView, {
      global: { plugins: [pinia] },
    });

    await flushPromises();
    expect(wrapper.find('[data-testid="account-error-banner"]').exists()).toBe(true);

    await wrapper.get('[data-testid="account-retry-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="account-error-banner"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="account-changes-badge"]').text()).toContain('3/3 cambios');
  });

  it('bloquea edición y muestra alerta N1 cuando la cuota es 0/3', async () => {
    const { pinia } = setupAdminAuth();
    vi.mocked(accountRepository.getStoreAccount).mockResolvedValueOnce({
      ...baseProfile,
      changes_used: 3,
      changes_remaining: 0,
      next_allowed_at: '2027-01-24T00:00:00.000Z',
    });

    const wrapper = mount(AccountSettingsView, {
      global: { plugins: [pinia] },
    });

    await flushPromises();
    expect(wrapper.find('[data-testid="account-quota-exhausted-alert"]').exists()).toBe(true);
    expect((wrapper.get('#owner-name').element as HTMLInputElement).disabled).toBe(true);
    expect((wrapper.get('[data-testid="account-save-btn"]').element as HTMLButtonElement).disabled).toBe(true);
  });

  it('muestra banner N3 offline y navega a Términos y Política de Datos', async () => {
    const { pinia } = setupAdminAuth();
    vi.mocked(accountRepository.getStoreAccount).mockResolvedValueOnce(baseProfile);

    const wrapper = mount(AccountSettingsView, {
      global: { plugins: [pinia] },
    });
    await flushPromises();

    mockIsOnline.value = false;
    await flushPromises();
    expect(wrapper.find('[data-testid="account-offline-banner"]').exists()).toBe(true);
    expect((wrapper.get('[data-testid="account-save-btn"]').element as HTMLButtonElement).disabled).toBe(true);

    await wrapper.get('[data-testid="account-terms-btn"]').trigger('click');
    expect(mockPush).toHaveBeenCalledWith('/legal/privacy?doc=terms');

    await wrapper.get('[data-testid="account-privacy-btn"]').trigger('click');
    expect(mockPush).toHaveBeenCalledWith('/legal/privacy?doc=privacy');
  });
});
