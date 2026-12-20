import React, { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  ShoppingBag,
  Globe,
  FileText,
  AlertTriangle,
  Package,
  Settings,
  RefreshCw,
  Receipt,
  CheckCircle2,
  CreditCard,
  Crown,
  LogOut,
  ArrowLeft,
  Users,
  BookOpen,
  ClipboardList,
  Download,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api, fmtUsd, fmtBs, getStoredToken, setStoredToken } from './api.js';
import AuthScreen from './components/AuthScreen.jsx';
import SuperAdminDashboard from './components/SuperAdminDashboard.jsx';
import TenantBillingView from './components/TenantBillingView.jsx';
import TeamCashiersView from './components/TeamCashiersView.jsx';
import SalesBookView from './components/SalesBookView.jsx';
import PurchasesBookView from './components/PurchasesBookView.jsx';
import {
  PublicVerifyView,
  PublicStorefrontView,
} from './components/PublicStoreAndVerifyView.jsx';
import PosSupermarketView from './components/PosSupermarketView.jsx';
import OnlineInvoicingView from './components/OnlineInvoicingView.jsx';
import FiscalDocumentsView from './components/FiscalDocumentsView.jsx';
import ContingencyView from './components/ContingencyView.jsx';
import CatalogCustomersView from './components/CatalogCustomersView.jsx';
import SettingsMultiTenantView from './components/SettingsMultiTenantView.jsx';
import DocumentViewerModal from './components/DocumentViewerModal.jsx';

const TENANT_NAV_ITEMS = [
  { id: 'dashboard', label: 'Resumen Negocio', icon: LayoutDashboard, managerOnly: false },
  { id: 'pos', label: 'Caja Rápida (POS)', icon: ShoppingBag, managerOnly: false },
  { id: 'online', label: 'Facturación Online', icon: Globe, managerOnly: false },
  { id: 'documents', label: 'Documentos PA 00093', icon: FileText, managerOnly: false },
  { id: 'sales_book', label: 'Libro Ventas SENIAT', icon: BookOpen, managerOnly: true },
  { id: 'purchases_book', label: 'Compras & Libro IVA', icon: ClipboardList, managerOnly: true },
  { id: 'contingency', label: 'Contingencia (Art. 7)', icon: AlertTriangle, managerOnly: false },
  { id: 'catalog', label: 'Inventario & Clientes', icon: Package, managerOnly: false },
  { id: 'team', label: 'Cajeros & Corte X/Z', icon: Users, managerOnly: true },
  { id: 'billing', label: 'Mi Suscripción & Cupos', icon: CreditCard, managerOnly: true },
  { id: 'settings', label: 'Fiscal & Imprenta API', icon: Settings, managerOnly: true },
];

export default function App() {
  const [publicRoute, setPublicRoute] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('verificar')) {
      return {
        type: 'verify',
        control: p.get('verificar'),
        rif: p.get('rif') || '',
      };
    }
    if (p.get('tienda')) {
      return {
        type: 'store',
        slug: p.get('tienda'),
      };
    }
    return null;
  });

  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [pwaInstallPrompt, setPwaInstallPrompt] = useState(null);

  const [user, setUser] = useState(null);
  const [tab, setTab] = useState('pos');
  const [meta, setMeta] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [supportTenantId, setSupportTenantId] = useState(null);
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [onlineOrders, setOnlineOrders] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [contingency, setContingency] = useState([]);
  const [syncingBcv, setSyncingBcv] = useState(false);
  const [inspectDoc, setInspectDoc] = useState(null);
  const [loading, setLoading] = useState(true);
  const [gatewayBanner, setGatewayBanner] = useState('');

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setPwaInstallPrompt(e);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!pwaInstallPrompt) return;
    pwaInstallPrompt.prompt();
    await pwaInstallPrompt.userChoice.catch(() => {});
    setPwaInstallPrompt(null);
  };

  const bcvRate = meta?.bcv?.rate || 52.45;
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const isCashier = user?.role === 'CASHIER';
  const effectiveTenantId = isSuperAdmin ? supportTenantId : user?.tenantId;
  const activeTenant = tenants.find((t) => t.id === effectiveTenantId) || null;

  const loadTenantData = useCallback(async (tenantId) => {
    if (!tenantId) return;
    const [prods, custs, ords, docs, cont] = await Promise.all([
      api.getProducts(tenantId),
      api.getCustomers(tenantId),
      api.getOnlineOrders(tenantId),
      api.getDocuments(tenantId),
      api.getContingency(tenantId),
    ]);
    setProducts(prods);
    setCustomers(custs);
    setOnlineOrders(ords);
    setDocuments(docs);
    setContingency(cont);
  }, []);

  const hydrateSession = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const [me, m, tList] = await Promise.all([
        api.getMe(),
        api.getMeta(),
        api.getTenants(),
      ]);
      setUser(me.user);
      setMeta(m);
      setTenants(tList);
      if (me.user.role !== 'SUPER_ADMIN' && me.user.tenantId) {
        const params = new URLSearchParams(window.location.search);
        const successTrx = params.get('gateway_success');
        if (successTrx && me.user.role === 'TENANT_ADMIN') {
          try {
            await api.confirmGatewayCheckout(me.user.tenantId, successTrx);
            setGatewayBanner(
              '¡Pago confirmado automáticamente por la pasarela! Tu suscripción o lote de Números de Control ya está activo.'
            );
            window.history.replaceState({}, '', '/');
          } catch {
            // Ignorar si ya fue procesado por webhook
          }
        }

        const refreshedTenants = await api.getTenants();
        setTenants(refreshedTenants);
        const own = refreshedTenants.find((x) => x.id === me.user.tenantId);
        setTab(
          successTrx
            ? 'billing'
            : own?.defaultMode === 'ONLINE'
            ? 'online'
            : 'pos'
        );
        await loadTenantData(me.user.tenantId);
      }
    } catch {
      setStoredToken('');
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [loadTenantData]);

  useEffect(() => {
    if (!publicRoute) {
      hydrateSession();
    }
  }, [hydrateSession, publicRoute]);

  const exitPublicRoute = () => {
    window.history.replaceState({}, '', '/');
    setPublicRoute(null);
    setLoading(true);
    hydrateSession();
  };

  if (publicRoute?.type === 'verify') {
    return (
      <PublicVerifyView
        control={publicRoute.control}
        rif={publicRoute.rif}
        onBackToApp={exitPublicRoute}
      />
    );
  }

  if (publicRoute?.type === 'store') {
    return (
      <PublicStorefrontView
        slug={publicRoute.slug}
        onBackToApp={exitPublicRoute}
      />
    );
  }

  const handleAuthenticated = async ({ token, user: loggedUser }) => {
    setStoredToken(token);
    setLoading(true);
    setSupportTenantId(null);
    setUser(loggedUser);
    await hydrateSession();
  };

  const handleLogout = () => {
    setStoredToken('');
    setUser(null);
    setTenants([]);
    setSupportTenantId(null);
  };

  const handleEnterSupportMode = async (tenantId) => {
    const tList = await api.getTenants();
    setTenants(tList);
    setSupportTenantId(tenantId);
    const chosen = tList.find((t) => t.id === tenantId);
    setTab(chosen?.defaultMode === 'ONLINE' ? 'online' : 'pos');
    await loadTenantData(tenantId);
  };

  const handleExitSupportMode = () => {
    setSupportTenantId(null);
  };

  const handleSyncBcv = async () => {
    setSyncingBcv(true);
    try {
      const updated = await api.syncBcv();
      setMeta((prev) => ({ ...prev, bcv: updated }));
    } finally {
      setSyncingBcv(false);
    }
  };

  const handleManualBcv = async () => {
    const val = window.prompt(
      'Ingresa la tasa oficial BCV (Bs / USD):',
      String(bcvRate)
    );
    if (!val) return;
    const updated = await api.setManualBcv(Number(val));
    setMeta((prev) => ({ ...prev, bcv: updated }));
  };

  const refreshTenantsList = async () => {
    const refreshed = await api.getTenants();
    setTenants(refreshed);
  };

  const handleDocumentEmitted = async (doc) => {
    if (activeTenant) {
      await loadTenantData(activeTenant.id);
    }
    await refreshTenantsList();
    setInspectDoc(doc);
  };

  if (loading) {
    return (
      <div style={{ padding: 40, textAlign: 'center', fontFamily: 'sans-serif' }}>
        Cargando plataforma SaaS...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  // ==========================================================================
  // CONSOLA DUEÑO DEL SAAS (SUPER ADMIN)
  // ==========================================================================
  if (isSuperAdmin && !supportTenantId) {
    return (
      <div className="app-shell">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-icon">
              <Crown size={20} />
            </div>
            <div>
              <h1>{meta?.saasConfig?.platformName || 'FacturaVE SaaS'}</h1>
              <span>Consola Dueño (Super Admin)</span>
            </div>
          </div>

          <div className="tenant-switcher">
            <label>Sesión Activa</label>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc' }}>
              {user.name}
            </div>
            <div style={{ fontSize: 11.5, color: '#94a3b8' }}>{user.email}</div>
            <div className="tenant-meta-badges">
              <span className="badge badge-blue">SUPER ADMIN</span>
              <span className="badge badge-green">SQLITE WAL</span>
            </div>
          </div>

          <div className="nav-list">
            <button className="nav-btn active">
              <Crown size={17} />
              <span>Suscripciones & Pasarelas</span>
            </button>
          </div>

          <button
            className="nav-btn"
            onClick={handleLogout}
            style={{ color: '#fda4af', marginTop: 8 }}
          >
            <LogOut size={17} /> Cerrar Sesión
          </button>

          <div className="sidebar-footer">
            <div>
              <CheckCircle2 size={12} style={{ verticalAlign: 'middle' }} /> Providencia{' '}
              <strong>SNAT/2026/00093</strong>
            </div>
            <div>Motor SQLite 3 Transaccional</div>
          </div>
        </aside>

        <div className="main-area">
          <header className="topbar">
            <div className="topbar-left">
              <h2>Administración Central de tu Negocio SaaS</h2>
              <p>
                Suscripciones, pasarelas automáticas, correos transaccionales y base de
                datos SQLite
              </p>
            </div>
            <div className="topbar-right">
              {pwaInstallPrompt && (
                <button className="btn btn-emerald btn-sm" onClick={handleInstallPwa}>
                  <Download size={13} /> Instalar App
                </button>
              )}
              <div className="bcv-pill">
                <span>Tasa BCV Global: Bs. {bcvRate.toFixed(2)} / USD</span>
                <button
                  className="btn btn-outline btn-sm"
                  style={{ padding: '3px 8px' }}
                  disabled={syncingBcv}
                  onClick={handleSyncBcv}
                >
                  <RefreshCw size={12} /> {syncingBcv ? '...' : 'Sync'}
                </button>
                <button
                  className="btn btn-outline btn-sm"
                  style={{ padding: '3px 8px' }}
                  onClick={handleManualBcv}
                >
                  Editar
                </button>
              </div>
            </div>
          </header>

          <main className="content-body">
            <SuperAdminDashboard
              bcvRate={bcvRate}
              onInspectTenantWorkspace={handleEnterSupportMode}
            />
          </main>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // VISTA COMERCIO SUSCRITO (GERENTE O CAJERO POS)
  // ==========================================================================
  if (!activeTenant) {
    return (
      <div style={{ padding: 40 }}>
        <div className="alert alert-error">
          No se encontró el comercio asignado a esta cuenta.
          <button className="btn btn-outline btn-sm" onClick={handleLogout}>
            Salir
          </button>
        </div>
      </div>
    );
  }

  const sub = activeTenant.subscription || {};
  const visibleNavItems = TENANT_NAV_ITEMS.filter(
    (item) => !isCashier || !item.managerOnly
  );
  const totalSalesUsd = documents
    .filter((d) => d.type === 'FACTURA' && d.fiscalStatus !== 'ANULADA_NC')
    .reduce((sum, d) => sum + (d.fiscal?.totalsUsd?.grandTotal || 0), 0);
  const pendingOrdersCount = onlineOrders.filter(
    (o) => o.status !== 'FACTURADO'
  ).length;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <Receipt size={20} />
          </div>
          <div>
            <h1>{meta?.saasConfig?.platformName || 'FacturaVE SaaS'}</h1>
            <span>POS & Digital PA 00093</span>
          </div>
        </div>

        <div className="tenant-switcher">
          <label>{isCashier ? 'Operador de Caja' : 'Cuenta Suscrita'}</label>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: 'white' }}>
            {activeTenant.tradeName}
          </div>
          <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 2 }}>
            {user.name}
          </div>
          <div className="tenant-meta-badges">
            <span className={`badge ${isCashier ? 'badge-amber' : 'badge-blue'}`}>
              {isCashier ? 'ROL: CAJERO' : 'ROL: GERENTE'}
            </span>
            <span
              className={`badge ${
                sub.status === 'ACTIVE'
                  ? 'badge-green'
                  : sub.status === 'SUSPENDED'
                  ? 'badge-rose'
                  : 'badge-amber'
              }`}
            >
              {sub.status}
            </span>
          </div>
        </div>

        <nav className="nav-list">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-btn ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={17} />
                <span style={{ flex: 1 }}>{item.label}</span>
                {item.id === 'online' && pendingOrdersCount > 0 && (
                  <span className="badge badge-amber">{pendingOrdersCount}</span>
                )}
              </button>
            );
          })}
        </nav>

        {isSuperAdmin ? (
          <button
            className="nav-btn"
            onClick={handleExitSupportMode}
            style={{ background: '#1e40af', color: 'white', marginTop: 8 }}
          >
            <ArrowLeft size={16} /> Volver a Super Admin
          </button>
        ) : (
          <button
            className="nav-btn"
            onClick={handleLogout}
            style={{ color: '#fda4af', marginTop: 8 }}
          >
            <LogOut size={16} /> Cerrar Sesión
          </button>
        )}

        <div className="sidebar-footer">
          <div>
            <CheckCircle2 size={12} style={{ verticalAlign: 'middle' }} /> Providencia{' '}
            <strong>SNAT/2026/00093</strong>
          </div>
          <div>{user.email}</div>
        </div>
      </aside>

      <div className="main-area">
        {isSuperAdmin && (
          <div
            className="no-print"
            style={{
              background: '#1e3a8a',
              color: 'white',
              padding: '8px 22px',
              fontSize: 12.5,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span>
              <Crown size={14} style={{ verticalAlign: 'middle' }} />{' '}
              <strong>Modo Soporte Super Admin:</strong> Estás viendo el POS del cliente{' '}
              <strong>{activeTenant.name}</strong> ({activeTenant.rif})
            </span>
            <button className="btn btn-outline btn-sm" onClick={handleExitSupportMode}>
              <ArrowLeft size={13} /> Volver a mi Panel Dueño SaaS
            </button>
          </div>
        )}

        <header className="topbar">
          <div className="topbar-left">
            <h2>{activeTenant.name}</h2>
            <p>
              {activeTenant.fiscalAddress} · Rubro:{' '}
              <strong>{activeTenant.businessType}</strong> · Ctrl disp:{' '}
              <strong>{sub.controlNumbersBalance ?? 0}</strong>
            </p>
          </div>
          <div className="topbar-right">
            <span
              className={`badge ${isOnline ? 'badge-green' : 'badge-rose'}`}
              style={{ padding: '5px 10px' }}
            >
              {isOnline ? (
                <>
                  <Wifi size={12} /> En Línea
                </>
              ) : (
                <>
                  <WifiOff size={12} /> Offline (Usar Contingencia Art. 7)
                </>
              )}
            </span>

            {pwaInstallPrompt && (
              <button className="btn btn-emerald btn-sm" onClick={handleInstallPwa}>
                <Download size={13} /> Instalar App POS
              </button>
            )}

            <div className="bcv-pill">
              <span>Tasa BCV: Bs. {bcvRate.toFixed(2)} / USD</span>
              <button
                className="btn btn-outline btn-sm"
                style={{ padding: '3px 8px' }}
                disabled={syncingBcv}
                onClick={handleSyncBcv}
              >
                <RefreshCw size={12} /> {syncingBcv ? '...' : 'Sync'}
              </button>
            </div>
          </div>
        </header>

        <main className="content-body">
          {!isOnline && tab !== 'contingency' && (
            <div className="alert alert-warn no-print">
              <div>
                <strong>Sin conexión a internet detectada:</strong> Si necesitas emitir
                ahora mismo, utiliza tu talonario físico y transcríbelo en{' '}
                <strong>Contingencia (Art. 7)</strong>.
              </div>
              <button
                className="btn btn-amber btn-sm"
                onClick={() => setTab('contingency')}
              >
                Abrir Contingencia
              </button>
            </div>
          )}

          {gatewayBanner && (
            <div className="alert alert-success no-print">
              <span>{gatewayBanner}</span>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setGatewayBanner('')}
              >
                OK
              </button>
            </div>
          )}

          {sub.status === 'SUSPENDED' && tab !== 'billing' && (
            <div className="alert alert-error no-print">
              <div>
                <strong>Suscripción suspendida:</strong> La emisión de nuevas facturas
                está bloqueada hasta renovar el plan.
              </div>
              {!isCashier && (
                <button
                  className="btn btn-rose btn-sm"
                  onClick={() => setTab('billing')}
                >
                  Pagar y Activar al Instante
                </button>
              )}
            </div>
          )}

          {tab === 'dashboard' && (
            <div>
              <div className="grid-4" style={{ marginBottom: 16 }}>
                <div className="card">
                  <div className="kpi-label">Facturación Vigente (USD)</div>
                  <div className="kpi-value">{fmtUsd(totalSalesUsd)}</div>
                  <div className="kpi-sub">{fmtBs(totalSalesUsd * bcvRate)} (BCV)</div>
                </div>
                <div className="card">
                  <div className="kpi-label">Cupo Mensual del Plan</div>
                  <div className="kpi-value">
                    {sub.docsUsedThisPeriod || 0} / {sub.docsLimit}
                  </div>
                  <div className="kpi-sub">{sub.planName}</div>
                </div>
                <div className="card">
                  <div className="kpi-label">Saldo Números de Control</div>
                  <div className="kpi-value" style={{ color: '#059669' }}>
                    {sub.controlNumbersBalance ?? 0}
                  </div>
                  <div className="kpi-sub">
                    Próx. Control: 00-
                    {String(activeTenant.nextControlSeq).padStart(8, '0')}
                  </div>
                </div>
                <div className="card">
                  <div className="kpi-label">Pedidos Online Pendientes</div>
                  <div className="kpi-value">{pendingOrdersCount}</div>
                  <div className="kpi-sub">Tienda: /?tienda={activeTenant.slug}</div>
                </div>
              </div>

              <div className="grid-2">
                <div className="card">
                  <div className="card-title">Accesos Rápidos de Operación</div>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <button className="btn btn-primary" onClick={() => setTab('pos')}>
                      <ShoppingBag size={15} /> Caja Rápida + Balanza EAN-13
                    </button>
                    <button
                      className="btn btn-emerald"
                      onClick={() => setTab('online')}
                    >
                      <Globe size={15} /> Pedidos & Tienda Online
                    </button>
                    {!isCashier && (
                      <>
                        <button
                          className="btn btn-outline"
                          onClick={() => setTab('sales_book')}
                        >
                          <BookOpen size={15} /> Libro de Ventas SENIAT
                        </button>
                        <button
                          className="btn btn-outline"
                          onClick={() => setTab('purchases_book')}
                        >
                          <ClipboardList size={15} /> Compras & Retención Proveedores
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="card">
                  <div className="card-title">Arquitectura Completa PA SNAT/2026/00093</div>
                  <ul
                    style={{
                      margin: 0,
                      paddingLeft: 18,
                      fontSize: 13,
                      lineHeight: 1.7,
                    }}
                  >
                    <li>Base de datos SQLite 3 nativa transaccional (WAL ACID).</li>
                    <li>Libros de Ventas y Compras SENIAT con cruce automático de IVA.</li>
                    <li>Lector de etiquetas de balanza electrónica EAN-13 (`20xxxxx`).</li>
                    <li>PWA instalable en Windows, Android y tablets con caché offline.</li>
                  </ul>
                </div>
              </div>
            </div>
          )}

          {tab === 'pos' && (
            <PosSupermarketView
              tenant={activeTenant}
              currentUser={user}
              products={products}
              customers={customers}
              bcvRate={bcvRate}
              paymentMethods={meta?.paymentMethods}
              onDocumentEmitted={handleDocumentEmitted}
            />
          )}

          {tab === 'online' && (
            <OnlineInvoicingView
              tenant={activeTenant}
              products={products}
              orders={onlineOrders}
              bcvRate={bcvRate}
              paymentMethods={meta?.paymentMethods}
              onOrderCreated={() => loadTenantData(activeTenant.id)}
              onInvoiceEmitted={handleDocumentEmitted}
            />
          )}

          {tab === 'documents' && (
            <FiscalDocumentsView
              tenant={activeTenant}
              currentUser={user}
              documents={documents}
              products={products}
              bcvRate={bcvRate}
              onInspectDocument={setInspectDoc}
              onDocumentEmitted={handleDocumentEmitted}
            />
          )}

          {tab === 'sales_book' && !isCashier && (
            <SalesBookView tenant={activeTenant} />
          )}

          {tab === 'purchases_book' && !isCashier && (
            <PurchasesBookView
              tenant={activeTenant}
              products={products}
              bcvRate={bcvRate}
              onPurchaseSaved={async () => {
                await loadTenantData(activeTenant.id);
                await refreshTenantsList();
              }}
              onInspectDocument={setInspectDoc}
            />
          )}

          {tab === 'contingency' && (
            <ContingencyView
              tenant={activeTenant}
              currentUser={user}
              records={contingency}
              bcvRate={bcvRate}
              onChanged={() => loadTenantData(activeTenant.id)}
            />
          )}

          {tab === 'catalog' && (
            <CatalogCustomersView
              tenant={activeTenant}
              currentUser={user}
              products={products}
              customers={customers}
              bcvRate={bcvRate}
              onChanged={() => loadTenantData(activeTenant.id)}
            />
          )}

          {tab === 'team' && !isCashier && (
            <TeamCashiersView
              tenant={activeTenant}
              currentUser={user}
              bcvRate={bcvRate}
            />
          )}

          {tab === 'billing' && !isCashier && (
            <TenantBillingView
              tenant={activeTenant}
              bcvRate={bcvRate}
              onTenantRefresh={refreshTenantsList}
            />
          )}

          {tab === 'settings' && !isCashier && (
            <SettingsMultiTenantView
              tenant={activeTenant}
              printerProviders={meta?.printerProviders}
              onTenantUpdated={refreshTenantsList}
            />
          )}
        </main>
      </div>

      {inspectDoc && (
        <DocumentViewerModal
          doc={inspectDoc}
          tenant={activeTenant}
          onClose={() => setInspectDoc(null)}
        />
      )}
    </div>
  );
}
