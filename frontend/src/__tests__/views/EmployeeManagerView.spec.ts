import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import EmployeeManagerView from '../../views/EmployeeManagerView.vue';
import EmployeeFormModal from '../../components/EmployeeFormModal.vue';
import { useAuthStore } from '../../stores/auth';
import { useEmployeesStore } from '../../stores/employees';
import type { Employee } from '../../types';

enableAutoUnmount(afterEach);

const mockShowSuccess = vi.fn();
const mockShowError = vi.fn();
const mockShowWarning = vi.fn();

vi.mock('../../composables/useNotifications', () => ({
  useNotifications: () => ({
    showSuccess: mockShowSuccess,
    showError: mockShowError,
    showWarning: mockShowWarning,
    showInfo: vi.fn(),
  }),
}));

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

const basePerms = {
  canManageInventory: false,
  canFiar: false,
  canOpenCloseCash: false,
  canManageRefunds: false,
};

const makeEmployee = (overrides: Partial<Employee> & { id: string; name: string; username: string }): Employee => ({
  storeId: 's1',
  pin: '',
  isActive: true,
  permissions: { ...basePerms },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const modalStubs = {
  BottomNav: true,
  Teleport: true,
  BaseModal: {
    props: ['modelValue', 'title'],
    template: '<div v-if="modelValue"><slot /><slot name="footer" /></div>',
  },
};

describe('C7 — EmployeeManagerView & EmployeeFormModal (Mostrador Cálido)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();

    const authStore = useAuthStore();
    authStore.isAuthenticated = true;
    authStore.currentUser = {
      id: 'admin-1',
      name: 'Admin',
      email: 'ycfamir@gmail.com',
      type: 'admin',
      storeId: 's1',
    } as NonNullable<typeof authStore.currentUser>;
    authStore.stores = [{ id: 's1', storeName: 'Tienda Prueba', ownerName: 'Admin', email: 'ycfamir@gmail.com', password: '', createdAt: '' }];
  });

  it('renderiza lista, chips de permisos, contador X/5 (excluye owner_), filtros y búsqueda', async () => {
    const empStore = useEmployeesStore();
    vi.spyOn(empStore, 'initialize').mockResolvedValue();
    empStore.employees = [
      makeEmployee({ id: '0', name: 'Owner', username: 'owner_abc', permissions: { canManageInventory: true, canFiar: true, canOpenCloseCash: true, canManageRefunds: true } }),
      makeEmployee({ id: '1', name: 'Carlos Mendoza', username: '3001234567', permissions: { ...basePerms, canOpenCloseCash: true, canFiar: true } }),
      makeEmployee({ id: '2', name: 'Laura Gómez', username: '3019876543', isActive: false, permissions: { ...basePerms, canManageInventory: true } }),
    ];

    const wrapper = mount(EmployeeManagerView, { global: { stubs: modalStubs } });
    await flushPromises();

    expect(wrapper.get('[data-testid="active-employees-count"]').text()).toBe('1/5 activos');
    expect(wrapper.text()).toContain('Carlos Mendoza');
    expect(wrapper.text()).toContain('Caja');
    expect(wrapper.text()).toContain('Fiado');
    expect(wrapper.text()).not.toContain('owner_abc');

    // Inactivos
    await wrapper.findAll('button[role="tab"]').find((b) => b.text().trim() === 'Inactivos')!.trigger('click');
    expect(wrapper.text()).toContain('Laura Gómez');
    expect(wrapper.text()).not.toContain('Carlos Mendoza');

    // Activos + búsqueda sin coincidencias
    await wrapper.findAll('button[role="tab"]').find((b) => b.text().trim() === 'Activos')!.trigger('click');
    await wrapper.get('input[type="search"]').setValue('Inexistente');
    expect(wrapper.text()).toContain('No hay empleados que coincidan con el filtro aplicado.');
  });

  it('bloquea creación en 5/5 mostrando banner N1, botón + Nuevo deshabilitado y sin showWarning', async () => {
    const empStore = useEmployeesStore();
    vi.spyOn(empStore, 'initialize').mockResolvedValue();
    empStore.employees = [
      makeEmployee({ id: '1', name: 'Emp 1', username: '1001' }),
      makeEmployee({ id: '2', name: 'Emp 2', username: '1002' }),
      makeEmployee({ id: '3', name: 'Emp 3', username: '1003' }),
      makeEmployee({ id: '4', name: 'Emp 4', username: '1004' }),
      makeEmployee({ id: '5', name: 'Emp 5', username: '1005' }),
    ];

    const wrapper = mount(EmployeeManagerView, { global: { stubs: modalStubs } });
    await flushPromises();

    expect(wrapper.find('[data-testid="employees-limit-banner"]').exists()).toBe(true);
    const newBtn = wrapper.get('[data-testid="new-employee-btn"]');
    expect((newBtn.element as HTMLButtonElement).disabled).toBe(true);
    await newBtn.trigger('click');
    expect(mockShowWarning).not.toHaveBeenCalled();
  });

  it('EmployeeFormModal: muestra PIN al crear, lo oculta al editar y presenta error del servidor inline (N1)', async () => {
    const empStore = useEmployeesStore();
    empStore.employees = [makeEmployee({ id: 'emp-1', name: 'Carlos Mendoza', username: '3001234567', pin: '1234' })];
    vi.spyOn(empStore, 'updateEmployee').mockRejectedValue(new Error('USERNAME_DUPLICATE: Alias ya registrado'));

    // Modo creación: PIN visible
    const createWrapper = mount(EmployeeFormModal, {
      props: { modelValue: true },
      global: { stubs: modalStubs },
    });
    expect(createWrapper.find('[data-testid="employee-pin-section"]').exists()).toBe(true);

    // Modo edición: PIN oculto y error inline N1
    const editWrapper = mount(EmployeeFormModal, {
      props: { modelValue: true, employeeId: 'emp-1' },
      global: { stubs: modalStubs },
    });
    await flushPromises();
    expect(editWrapper.find('[data-testid="employee-pin-section"]').exists()).toBe(false);

    await editWrapper.get('[data-testid="employee-save-btn"]').trigger('click');
    await flushPromises();

    expect(editWrapper.get('[data-testid="employee-form-error"]').text()).toContain('USERNAME_DUPLICATE');
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('Cambiar PIN: camino feliz y rama de error inline (N1)', async () => {
    const empStore = useEmployeesStore();
    vi.spyOn(empStore, 'initialize').mockResolvedValue();
    empStore.employees = [makeEmployee({ id: 'emp-1', name: 'Carlos Mendoza', username: '3001234567' })];
    const pinSpy = vi.spyOn(empStore, 'updatePin').mockRejectedValueOnce(new Error('PIN_INVALID'));

    const wrapper = mount(EmployeeManagerView, { global: { stubs: modalStubs } });
    await flushPromises();

    await wrapper.get('[data-testid="edit-pin-btn-emp-1"]').trigger('click');
    await wrapper.get('[data-testid="new-pin-input"]').setValue('4321');
    await wrapper.get('[data-testid="save-pin-btn"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="pin-modal-error"]').text()).toContain('PIN_INVALID');

    // Camino feliz
    pinSpy.mockResolvedValueOnce();
    await wrapper.get('[data-testid="save-pin-btn"]').trigger('click');
    await flushPromises();
    expect(mockShowSuccess).toHaveBeenCalledWith('PIN actualizado correctamente');
  });

  it('Desactivar empleado: camino feliz y rama de error inline (N1)', async () => {
    const empStore = useEmployeesStore();
    vi.spyOn(empStore, 'initialize').mockResolvedValue();
    empStore.employees = [makeEmployee({ id: 'emp-1', name: 'Carlos Mendoza', username: '3001234567', isActive: true })];
    const toggleSpy = vi.spyOn(empStore, 'toggleActive').mockRejectedValueOnce(new Error('DB_LOCKED'));

    const wrapper = mount(EmployeeManagerView, { global: { stubs: modalStubs } });
    await flushPromises();

    await wrapper.get('[data-testid="toggle-active-emp-1"]').trigger('change');
    expect(wrapper.text()).toContain('Carlos Mendoza perderá acceso inmediato al sistema.');

    await wrapper.get('[data-testid="confirm-deactivate-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="deactivate-modal-error"]').text()).toContain('DB_LOCKED');

    toggleSpy.mockResolvedValueOnce();
    await wrapper.get('[data-testid="confirm-deactivate-btn"]').trigger('click');
    await flushPromises();
    expect(mockShowSuccess).toHaveBeenCalledWith('Empleado desactivado correctamente');
  });

  it('muestra banner N3 con botón Reintentar cuando falla la carga inicial', async () => {
    const empStore = useEmployeesStore();
    const initSpy = vi.spyOn(empStore, 'initialize').mockImplementation(async () => {
      empStore.error = 'Sin conexión con el servidor';
    });

    const wrapper = mount(EmployeeManagerView, { global: { stubs: modalStubs } });
    await flushPromises();

    expect(wrapper.get('[data-testid="employees-error-banner"]').text()).toContain('Sin conexión con el servidor');
    await wrapper.get('[data-testid="employees-retry-btn"]').trigger('click');
    await flushPromises();
    expect(initSpy).toHaveBeenCalledTimes(2);
  });
});
