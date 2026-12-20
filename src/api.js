const API_BASE = '/api';
const TOKEN_KEY = 'fv_saas_token';

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Error HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export const api = {
  // Public & Auth & Public Storefront / QR Verification
  getPublicCatalog: () => request('/public/catalog'),
  verifyPublicDocument: (control, rif = '') =>
    request(
      `/public/verify?control=${encodeURIComponent(control)}&rif=${encodeURIComponent(
        rif
      )}`
    ),
  getPublicStore: (slug) => request(`/public/store/${encodeURIComponent(slug)}`),
  submitPublicStoreOrder: (slug, payload) =>
    request(`/public/store/${encodeURIComponent(slug)}/orders`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (email, password) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  forgotPassword: (email) =>
    request('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (email, code, newPassword) =>
    request('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email, code, newPassword }),
    }),
  registerTenant: (payload) =>
    request('/auth/register-tenant', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getMe: () => request('/auth/me'),
  changePassword: (currentPassword, newPassword) =>
    request('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // Meta & BCV
  getMeta: () => request('/meta'),
  syncBcv: () => request('/bcv/sync', { method: 'POST' }),
  setManualBcv: (rate) =>
    request('/bcv/manual', { method: 'POST', body: JSON.stringify({ rate }) }),

  // Super Admin SaaS Management
  getAdminOverview: () => request('/admin/overview'),
  adminGetBackup: () => request('/admin/backup'),
  adminSendExpiryReminders: () =>
    request('/admin/send-expiry-reminders', { method: 'POST' }),
  adminCreateTenant: (payload) =>
    request('/admin/tenants', { method: 'POST', body: JSON.stringify(payload) }),
  adminUpdateSubscription: (tenantId, payload) =>
    request(`/admin/tenants/${tenantId}/subscription`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  adminResetPassword: (tenantId, newPassword) =>
    request(`/admin/tenants/${tenantId}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    }),
  adminResolveTransaction: (trxId, action) =>
    request(`/admin/transactions/${trxId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  adminSavePlan: (payload) =>
    request('/admin/plans', { method: 'POST', body: JSON.stringify(payload) }),
  adminSaveControlPackage: (payload) =>
    request('/admin/control-packages', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateSaasConfig: (payload) =>
    request('/admin/saas-config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Tenant Operations, Sub-Users, Sales/Purchases Books & Billing
  getTenants: () => request('/tenants'),
  updateTenant: (tenantId, payload) =>
    request(`/tenants/${tenantId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  testPrinter: (tenantId) =>
    request(`/tenants/${tenantId}/printer/test`, { method: 'POST' }),

  getTeam: (tenantId, date = '') =>
    request(
      `/tenants/${tenantId}/team${date ? `?date=${encodeURIComponent(date)}` : ''}`
    ),
  updateBranchFund: (tenantId, branchId, openingFundUsd) =>
    request(`/tenants/${tenantId}/branches/${branchId}/fund`, {
      method: 'PUT',
      body: JSON.stringify({ openingFundUsd }),
    }),
  createTeamMember: (tenantId, payload) =>
    request(`/tenants/${tenantId}/team`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTeamMember: (tenantId, userId, payload) =>
    request(`/tenants/${tenantId}/team/${userId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteTeamMember: (tenantId, userId) =>
    request(`/tenants/${tenantId}/team/${userId}`, {
      method: 'DELETE',
    }),

  getSalesBook: (tenantId, month = '') =>
    request(
      `/tenants/${tenantId}/sales-book${
        month ? `?month=${encodeURIComponent(month)}` : ''
      }`
    ),
  getPurchases: (tenantId) => request(`/tenants/${tenantId}/purchases`),
  createPurchase: (tenantId, payload) =>
    request(`/tenants/${tenantId}/purchases`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getPurchasesBook: (tenantId, month = '') =>
    request(
      `/tenants/${tenantId}/purchases-book${
        month ? `?month=${encodeURIComponent(month)}` : ''
      }`
    ),

  getTenantBilling: (tenantId) => request(`/tenants/${tenantId}/billing`),
  reportPayment: (tenantId, payload) =>
    request(`/tenants/${tenantId}/billing/report-payment`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  startGatewayCheckout: (tenantId, payload) =>
    request(`/tenants/${tenantId}/billing/checkout`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  confirmGatewayCheckout: (tenantId, trxId, payload = {}) =>
    request(`/tenants/${tenantId}/billing/checkout/${trxId}/confirm`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getProducts: (tenantId) => request(`/tenants/${tenantId}/products`),
  createProduct: (tenantId, payload) =>
    request(`/tenants/${tenantId}/products`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProduct: (tenantId, productId, payload) =>
    request(`/tenants/${tenantId}/products/${productId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteProduct: (tenantId, productId) =>
    request(`/tenants/${tenantId}/products/${productId}`, { method: 'DELETE' }),

  getCustomers: (tenantId) => request(`/tenants/${tenantId}/customers`),
  createCustomer: (tenantId, payload) =>
    request(`/tenants/${tenantId}/customers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCustomer: (tenantId, customerId, payload) =>
    request(`/tenants/${tenantId}/customers/${customerId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteCustomer: (tenantId, customerId) =>
    request(`/tenants/${tenantId}/customers/${customerId}`, {
      method: 'DELETE',
    }),

  getOnlineOrders: (tenantId) => request(`/tenants/${tenantId}/online-orders`),
  createOnlineOrder: (tenantId, payload) =>
    request(`/tenants/${tenantId}/online-orders`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getDocuments: (tenantId) => request(`/tenants/${tenantId}/documents`),
  emitDocument: (tenantId, payload) =>
    request(`/tenants/${tenantId}/documents`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  sendDocumentEmail: (tenantId, docId, email) =>
    request(`/tenants/${tenantId}/documents/${docId}/send-email`, {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  getContingency: (tenantId) => request(`/tenants/${tenantId}/contingency`),
  createContingency: (tenantId, payload) =>
    request(`/tenants/${tenantId}/contingency`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  transmitContingency: (tenantId, recordId) =>
    request(`/tenants/${tenantId}/contingency/${recordId}/transmit`, {
      method: 'POST',
    }),
};

export function fmtUsd(n) {
  return `$${Number(n || 0).toFixed(2)}`;
}

export function fmtBs(n) {
  return `Bs. ${Number(n || 0).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
