import React, { useState, useEffect, useCallback } from 'react';
import {
  Crown,
  Users,
  DollarSign,
  CheckCircle2,
  XCircle,
  PauseCircle,
  PlayCircle,
  Plus,
  ExternalLink,
  Layers,
  Settings,
  Zap,
  X,
  KeyRound,
  Database,
  Download,
  Mail,
  Bell,
} from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';

const STATUS_BADGE = {
  ACTIVE: ['Activa', 'badge-green'],
  TRIAL: ['Trial 14d', 'badge-blue'],
  PAST_DUE: ['Pago Pendiente', 'badge-amber'],
  SUSPENDED: ['Suspendida', 'badge-rose'],
};

export default function SuperAdminDashboard({ bcvRate, onInspectTenantWorkspace }) {
  const [subTab, setSubTab] = useState('clients'); // clients | payments | plans | gateways | emails | billing_config
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');

  const [editTenant, setEditTenant] = useState(null);
  const [subForm, setSubForm] = useState({
    planId: '',
    status: 'ACTIVE',
    addControlNumbers: 0,
    extendDays: 0,
  });

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    rif: '',
    fiscalAddress: '',
    email: '',
    password: '123456',
    businessType: 'SUPERMERCADO',
    taxCondition: 'ORDINARIO',
    planId: 'plan_pyme',
    durationDays: 30,
    initialControlNumbers: 1500,
  });

  const [planForm, setPlanForm] = useState({
    id: '',
    name: '',
    priceUsd: '',
    annualPriceUsd: '',
    docsLimit: 1000,
    maxBranches: 2,
    maxUsers: 4,
    includedControlNumbers: 500,
  });

  const [pkgForm, setPkgForm] = useState({
    id: '',
    name: '',
    quantity: 1000,
    priceUsd: '',
    costUsd: '',
  });

  const [configEdit, setConfigEdit] = useState(null);
  const [passForm, setPassForm] = useState({ currentPassword: '', newPassword: '' });

  const refresh = useCallback(async () => {
    const data = await api.getAdminOverview();
    setOverview(data);
    setConfigEdit(data.saasConfig);
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (loading || !overview) {
    return <div className="card">Cargando Panel de Super Admin SaaS...</div>;
  }

  const {
    dbEngine,
    metrics,
    tenants,
    plans,
    controlPackages,
    transactions,
    emailOutbox,
  } = overview;
  const webhookBase = `${window.location.origin}/api/webhooks`;

  const handleDownloadBackup = async () => {
    const snap = await api.adminGetBackup();
    const blob = new Blob([JSON.stringify(snap, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FacturaVE_SQLite_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMsg('Respaldo completo de base de datos SQLite descargado.');
  };

  const handleSendExpiryReminders = async () => {
    const res = await api.adminSendExpiryReminders();
    setMsg(res.message);
    await refresh();
  };

  const handleQuickStatus = async (tenant, newStatus, extendDays = 0) => {
    await api.adminUpdateSubscription(tenant.id, {
      status: newStatus,
      ...(extendDays ? { extendDays } : {}),
    });
    setMsg(`Suscripción de "${tenant.tradeName}" actualizada a ${newStatus}.`);
    await refresh();
  };

  const openManageModal = (t) => {
    setEditTenant(t);
    setSubForm({
      planId: t.subscription?.planId || plans[0]?.id,
      status: t.subscription?.status || 'ACTIVE',
      addControlNumbers: 0,
      extendDays: 0,
    });
  };

  const handleSaveSubscription = async (e) => {
    e.preventDefault();
    await api.adminUpdateSubscription(editTenant.id, {
      planId: subForm.planId,
      status: subForm.status,
      addControlNumbers: Number(subForm.addControlNumbers || 0),
      extendDays: Number(subForm.extendDays || 0),
    });
    setEditTenant(null);
    setMsg('Plan y cupos actualizados correctamente.');
    await refresh();
  };

  const handleResetClientPass = async (t) => {
    const np = window.prompt(
      `Nueva contraseña para ${t.loginEmail} (${t.tradeName}):`,
      '123456'
    );
    if (!np) return;
    await api.adminResetPassword(t.id, np);
    setMsg(`Contraseña de ${t.loginEmail} actualizada.`);
  };

  const handleCreateClient = async (e) => {
    e.preventDefault();
    const res = await api.adminCreateTenant(createForm);
    setShowCreateModal(false);
    setCreateForm({
      name: '',
      rif: '',
      fiscalAddress: '',
      email: '',
      password: '123456',
      businessType: 'SUPERMERCADO',
      taxCondition: 'ORDINARIO',
      planId: 'plan_pyme',
      durationDays: 30,
      initialControlNumbers: 1500,
    });
    setMsg(
      `Cliente "${res.tenant.name}" creado. Login: ${res.user.email} / Clave asignada.`
    );
    await refresh();
  };

  const handleResolvePayment = async (trxId, action) => {
    await api.adminResolveTransaction(trxId, action);
    setMsg(
      action === 'APPROVE'
        ? 'Pago aprobado: suscripción o lote de N° de Control acreditado automáticamente.'
        : 'Pago rechazado.'
    );
    await refresh();
  };

  const handleSavePlan = async (e) => {
    e.preventDefault();
    await api.adminSavePlan(planForm);
    setPlanForm({
      id: '',
      name: '',
      priceUsd: '',
      annualPriceUsd: '',
      docsLimit: 1000,
      maxBranches: 2,
      maxUsers: 4,
      includedControlNumbers: 500,
    });
    setMsg('Catálogo de planes actualizado.');
    await refresh();
  };

  const handleSavePackage = async (e) => {
    e.preventDefault();
    await api.adminSaveControlPackage(pkgForm);
    setPkgForm({ id: '', name: '', quantity: 1000, priceUsd: '', costUsd: '' });
    setMsg('Paquete de Números de Control guardado.');
    await refresh();
  };

  const handleSaveSaasConfig = async (e) => {
    e.preventDefault();
    await api.adminUpdateSaasConfig(configEdit);
    setMsg('Configuración SaaS, pasarelas y correos guardada en SQLite.');
    await refresh();
  };

  const handleChangeOwnPassword = async (e) => {
    e.preventDefault();
    try {
      await api.changePassword(passForm.currentPassword, passForm.newPassword);
      setPassForm({ currentPassword: '', newPassword: '' });
      setMsg('Tu contraseña de Super Admin fue actualizada.');
    } catch (err) {
      setMsg(`Error: ${err.message}`);
    }
  };

  const updateGatewayField = (gwKey, field, value) => {
    setConfigEdit((prev) => ({
      ...prev,
      gateways: {
        ...prev.gateways,
        [gwKey]: {
          ...(prev.gateways?.[gwKey] || {}),
          [field]: value,
        },
      },
    }));
  };

  return (
    <div>
      {msg && (
        <div className="alert alert-success">
          <span>{msg}</span>
          <button className="btn btn-outline btn-sm" onClick={() => setMsg('')}>
            OK
          </button>
        </div>
      )}

      {/* Estado de Base de Datos SQLite Transaccional + Acciones Globales */}
      <div className="alert alert-info">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Database size={16} />
          <strong>Motor BD:</strong> {dbEngine?.engine} · Modo{' '}
          <span className="badge badge-green">
            {String(dbEngine?.journalMode || 'WAL').toUpperCase()} ACID
          </span>{' '}
          ({dbEngine?.tablesCount} tablas SQL · {dbEngine?.sizeKb} KB)
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            className="btn btn-outline btn-sm"
            onClick={handleSendExpiryReminders}
          >
            <Bell size={13} /> Enviar Alertas Vencimiento
          </button>
          <button className="btn btn-primary btn-sm" onClick={handleDownloadBackup}>
            <Download size={13} /> Backup Completo BD
          </button>
        </div>
      </div>

      {/* KPIs Financieros */}
      <div className="grid-4" style={{ marginBottom: 18 }}>
        <div className="card">
          <div className="kpi-label">MRR (Ingreso Mensual Recurrente)</div>
          <div className="kpi-value" style={{ color: '#2563eb' }}>
            {fmtUsd(metrics.mrrUsd)}
          </div>
          <div className="kpi-sub">
            {fmtBs(metrics.mrrUsd * bcvRate)} · ARR: {fmtUsd(metrics.arrUsd)}/año
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Comercios Suscritos</div>
          <div className="kpi-value">
            {metrics.activeTenants}{' '}
            <span style={{ fontSize: 14, color: '#64748b', fontWeight: 600 }}>
              activos / {metrics.totalTenants} total
            </span>
          </div>
          <div className="kpi-sub">
            Por vencer: {metrics.pastDueTenants} · Suspendidos:{' '}
            {metrics.suspendedTenants}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Ganancia Lotes N° de Control</div>
          <div className="kpi-value" style={{ color: '#059669' }}>
            {fmtUsd(metrics.controlPkgNetProfitUsd)}
          </div>
          <div className="kpi-sub">
            Total recaudado global: {fmtUsd(metrics.totalRevenueUsd)}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Pagos por Aprobar</div>
          <div
            className="kpi-value"
            style={{
              color: metrics.pendingApprovalsCount > 0 ? '#d97706' : '#0f172a',
            }}
          >
            {metrics.pendingApprovalsCount}
          </div>
          <div className="kpi-sub">
            Stripe/PayPal/Binance se activan automáticamente
          </div>
        </div>
      </div>

      {/* Sub-Navegación */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div className="tabs">
          <button
            className={`tab-btn ${subTab === 'clients' ? 'active' : ''}`}
            onClick={() => setSubTab('clients')}
          >
            <Users size={13} /> Clientes ({tenants.length})
          </button>
          <button
            className={`tab-btn ${subTab === 'payments' ? 'active' : ''}`}
            onClick={() => setSubTab('payments')}
          >
            <DollarSign size={13} /> Cobros ({metrics.pendingApprovalsCount} pend.)
          </button>
          <button
            className={`tab-btn ${subTab === 'plans' ? 'active' : ''}`}
            onClick={() => setSubTab('plans')}
          >
            <Layers size={13} /> Planes y Lotes N° Control
          </button>
          <button
            className={`tab-btn ${subTab === 'gateways' ? 'active' : ''}`}
            onClick={() => setSubTab('gateways')}
          >
            <Zap size={13} /> Pasarelas & Webhooks
          </button>
          <button
            className={`tab-btn ${subTab === 'emails' ? 'active' : ''}`}
            onClick={() => setSubTab('emails')}
          >
            <Mail size={13} /> Correos & Outbox ({emailOutbox?.length || 0})
          </button>
          <button
            className={`tab-btn ${subTab === 'billing_config' ? 'active' : ''}`}
            onClick={() => setSubTab('billing_config')}
          >
            <Settings size={13} /> Pago Móvil / Zelle & Clave
          </button>
        </div>

        <button
          className="btn btn-emerald btn-sm"
          onClick={() => setShowCreateModal(true)}
        >
          <Plus size={14} /> Dar de Alta Nuevo Cliente
        </button>
      </div>

      {/* TAB 1: CLIENTES */}
      {subTab === 'clients' && (
        <div className="card">
          <div className="card-title">
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Crown size={18} color="#2563eb" /> Control de Comercios Suscritos
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Comercio / RIF</th>
                  <th>Usuario Gerente & Equipo</th>
                  <th>Plan & Mensualidad</th>
                  <th>Estado / Vence</th>
                  <th>Uso Mes / N° Control</th>
                  <th>Acciones Dueño SaaS</th>
                </tr>
              </thead>
              <tbody>
                {tenants.map((t) => {
                  const sub = t.subscription || {};
                  const [stLabel, stCls] = STATUS_BADGE[sub.status] || [
                    sub.status,
                    'badge-slate',
                  ];
                  return (
                    <tr key={t.id}>
                      <td>
                        <strong>{t.name}</strong>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>
                          {t.rif} · {t.businessType} · /?tienda={t.slug}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontSize: 12, fontWeight: 600 }}>
                          {t.loginEmail}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>
                          Usuarios: {t.usersCount || 1} / {sub.maxUsers || 2}
                        </div>
                        <button
                          className="btn btn-outline btn-sm"
                          style={{ marginTop: 4, padding: '2px 7px', fontSize: 11 }}
                          onClick={() => handleResetClientPass(t)}
                        >
                          <KeyRound size={11} /> Cambiar Clave
                        </button>
                      </td>
                      <td>
                        <strong>{sub.planName}</strong>
                        <div
                          style={{ fontSize: 11.5, color: '#2563eb', fontWeight: 700 }}
                        >
                          {fmtUsd(sub.priceUsd)}/mes
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${stCls}`}>{stLabel}</span>
                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>
                          Vence:{' '}
                          {sub.currentPeriodEnd
                            ? new Date(sub.currentPeriodEnd).toLocaleDateString('es-VE')
                            : 'N/A'}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontSize: 12 }}>
                          Docs: <strong>{sub.docsUsedThisPeriod || 0}</strong> /{' '}
                          {sub.docsLimit}
                        </div>
                        <div
                          style={{ fontSize: 11.5, color: '#059669', fontWeight: 700 }}
                        >
                          Saldo Ctrl: {sub.controlNumbersBalance || 0}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => openManageModal(t)}
                          >
                            Plan / Cupos
                          </button>
                          {sub.status !== 'SUSPENDED' ? (
                            <button
                              className="btn btn-rose btn-sm"
                              onClick={() => handleQuickStatus(t, 'SUSPENDED')}
                            >
                              <PauseCircle size={13} /> Suspender
                            </button>
                          ) : (
                            <button
                              className="btn btn-emerald btn-sm"
                              onClick={() => handleQuickStatus(t, 'ACTIVE', 30)}
                            >
                              <PlayCircle size={13} /> Activar +30d
                            </button>
                          )}
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => onInspectTenantWorkspace(t.id)}
                          >
                            <ExternalLink size={13} /> Abrir POS
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: COBROS */}
      {subTab === 'payments' && (
        <div className="card">
          <div className="card-title">
            <span>Bandeja de Cobros (Pasarelas Automáticas + Reportes Manuales)</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Comercio Cliente</th>
                  <th>Concepto</th>
                  <th>Canal & Referencia</th>
                  <th>Monto / Margen</th>
                  <th>Estado / Acción</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((trx) => {
                  const net = Number(trx.amountUsd || 0) - Number(trx.costUsd || 0);
                  return (
                    <tr key={trx.id}>
                      <td>{new Date(trx.createdAt).toLocaleDateString('es-VE')}</td>
                      <td>
                        <strong>{trx.tenantName}</strong>
                      </td>
                      <td>{trx.description}</td>
                      <td>
                        <span className="badge badge-slate">{trx.paymentMethod}</span>{' '}
                        <span style={{ fontSize: 11.5 }}>{trx.reference}</span>
                      </td>
                      <td>
                        <strong>{fmtUsd(trx.amountUsd)}</strong>
                        {trx.costUsd > 0 && (
                          <div style={{ fontSize: 11, color: '#059669' }}>
                            Margen neto: {fmtUsd(net)}
                          </div>
                        )}
                      </td>
                      <td>
                        {trx.status === 'PENDING' || trx.status === 'PENDING_GATEWAY' ? (
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              className="btn btn-emerald btn-sm"
                              onClick={() => handleResolvePayment(trx.id, 'APPROVE')}
                            >
                              <CheckCircle2 size={13} /> Aprobar y Activar
                            </button>
                            <button
                              className="btn btn-rose btn-sm"
                              onClick={() => handleResolvePayment(trx.id, 'REJECT')}
                            >
                              <XCircle size={13} /> Rechazar
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`badge ${
                              trx.status === 'APPROVED' ? 'badge-green' : 'badge-rose'
                            }`}
                          >
                            {trx.status === 'APPROVED'
                              ? trx.autoActivated || trx.webhookConfirmedBy
                                ? 'Auto-Activado ⚡'
                                : 'Aprobado Manual'
                              : 'Rechazado'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PLANES Y LOTES */}
      {subTab === 'plans' && (
        <div className="grid-2">
          <div className="card">
            <div className="card-title">Planes de Suscripción ({plans.length})</div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                marginBottom: 14,
              }}
            >
              {plans.map((p) => (
                <div
                  key={p.id}
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: 8,
                    padding: 10,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <div>
                    <strong>{p.name}</strong> ·{' '}
                    <span style={{ color: '#2563eb', fontWeight: 700 }}>
                      {fmtUsd(p.priceUsd)}/mes
                    </span>
                    <div style={{ fontSize: 11.5, color: '#64748b' }}>
                      {p.docsLimit} docs/mes · {p.maxBranches} cajas ·{' '}
                      <strong>{p.maxUsers || 2} usuarios/cajeros</strong>
                    </div>
                  </div>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() =>
                      setPlanForm({
                        id: p.id,
                        name: p.name,
                        priceUsd: p.priceUsd,
                        annualPriceUsd: p.annualPriceUsd,
                        docsLimit: p.docsLimit,
                        maxBranches: p.maxBranches,
                        maxUsers: p.maxUsers || 2,
                        includedControlNumbers: p.includedControlNumbers,
                      })
                    }
                  >
                    Editar
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={handleSavePlan}>
              <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>
                {planForm.id ? 'Editar Plan Seleccionado' : 'Crear Nuevo Plan'}
              </strong>
              <div className="grid-2">
                <div className="field">
                  <label>Nombre del Plan</label>
                  <input
                    className="input"
                    required
                    value={planForm.name}
                    onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Precio Mensual (USD)</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    required
                    value={planForm.priceUsd}
                    onChange={(e) =>
                      setPlanForm({ ...planForm, priceUsd: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid-4">
                <div className="field">
                  <label>Docs/Mes</label>
                  <input
                    className="input"
                    type="number"
                    value={planForm.docsLimit}
                    onChange={(e) =>
                      setPlanForm({ ...planForm, docsLimit: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Máx. Cajas</label>
                  <input
                    className="input"
                    type="number"
                    value={planForm.maxBranches}
                    onChange={(e) =>
                      setPlanForm({ ...planForm, maxBranches: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Máx. Cajeros</label>
                  <input
                    className="input"
                    type="number"
                    value={planForm.maxUsers}
                    onChange={(e) =>
                      setPlanForm({ ...planForm, maxUsers: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>N° Ctrl Incl.</label>
                  <input
                    className="input"
                    type="number"
                    value={planForm.includedControlNumbers}
                    onChange={(e) =>
                      setPlanForm({
                        ...planForm,
                        includedControlNumbers: e.target.value,
                      })
                    }
                  />
                </div>
              </div>
              <button className="btn btn-primary btn-sm">
                {planForm.id ? 'Guardar Cambios del Plan' : '+ Agregar Plan'}
              </button>
            </form>
          </div>

          <div className="card">
            <div className="card-title">
              Paquetes de Números de Control (Comisión Imprenta)
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                marginBottom: 14,
              }}
            >
              {controlPackages.map((pkg) => (
                <div
                  key={pkg.id}
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: 8,
                    padding: 10,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <div>
                    <strong>{pkg.name}</strong>
                    <div style={{ fontSize: 11.5, color: '#64748b' }}>
                      Venta: <strong>{fmtUsd(pkg.priceUsd)}</strong> · Costo:{' '}
                      {fmtUsd(pkg.costUsd)} ·{' '}
                      <span style={{ color: '#059669', fontWeight: 700 }}>
                        Ganancia: {fmtUsd(pkg.priceUsd - pkg.costUsd)}
                      </span>
                    </div>
                  </div>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => setPkgForm(pkg)}
                  >
                    Editar
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={handleSavePackage}>
              <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>
                {pkgForm.id ? 'Editar Lote' : 'Crear Nuevo Lote'}
              </strong>
              <div className="grid-2">
                <div className="field">
                  <label>Nombre del Lote</label>
                  <input
                    className="input"
                    required
                    value={pkgForm.name}
                    onChange={(e) => setPkgForm({ ...pkgForm, name: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Cantidad N° Control</label>
                  <input
                    className="input"
                    type="number"
                    required
                    value={pkgForm.quantity}
                    onChange={(e) =>
                      setPkgForm({ ...pkgForm, quantity: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Precio Venta (USD)</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    required
                    value={pkgForm.priceUsd}
                    onChange={(e) =>
                      setPkgForm({ ...pkgForm, priceUsd: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Costo Imprenta (USD)</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    required
                    value={pkgForm.costUsd}
                    onChange={(e) =>
                      setPkgForm({ ...pkgForm, costUsd: e.target.value })
                    }
                  />
                </div>
              </div>
              <button className="btn btn-emerald btn-sm">
                {pkgForm.id ? 'Actualizar Lote' : '+ Crear Lote'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 4: PASARELAS AUTOMÁTICAS */}
      {subTab === 'gateways' && configEdit && (
        <form onSubmit={handleSaveSaasConfig}>
          <div className="grid-3" style={{ marginBottom: 16 }}>
            <div className="card">
              <div className="card-title">
                <span>Stripe Checkout</span>
                <input
                  type="checkbox"
                  checked={configEdit.gateways?.stripe?.enabled !== false}
                  onChange={(e) =>
                    updateGatewayField('stripe', 'enabled', e.target.checked)
                  }
                />
              </div>
              <div className="field">
                <label>Modo</label>
                <select
                  className="select"
                  value={configEdit.gateways?.stripe?.mode || 'sandbox'}
                  onChange={(e) => updateGatewayField('stripe', 'mode', e.target.value)}
                >
                  <option value="sandbox">Sandbox (Simulador Instantáneo)</option>
                  <option value="live">Live (API Real Stripe)</option>
                </select>
              </div>
              <div className="field">
                <label>Stripe Secret Key</label>
                <input
                  className="input"
                  type="password"
                  placeholder="sk_live_..."
                  value={configEdit.gateways?.stripe?.secretKey || ''}
                  onChange={(e) =>
                    updateGatewayField('stripe', 'secretKey', e.target.value)
                  }
                />
              </div>
              <div className="field">
                <label>Webhook Secret (whsec_...)</label>
                <input
                  className="input"
                  type="password"
                  placeholder="whsec_..."
                  value={configEdit.gateways?.stripe?.webhookSecret || ''}
                  onChange={(e) =>
                    updateGatewayField('stripe', 'webhookSecret', e.target.value)
                  }
                />
              </div>
              <div style={{ fontSize: 11, color: '#64748b' }}>
                Webhook: <code>{webhookBase}/stripe</code>
              </div>
            </div>

            <div className="card">
              <div className="card-title">
                <span>PayPal Orders v2</span>
                <input
                  type="checkbox"
                  checked={configEdit.gateways?.paypal?.enabled !== false}
                  onChange={(e) =>
                    updateGatewayField('paypal', 'enabled', e.target.checked)
                  }
                />
              </div>
              <div className="field">
                <label>Modo</label>
                <select
                  className="select"
                  value={configEdit.gateways?.paypal?.mode || 'sandbox'}
                  onChange={(e) => updateGatewayField('paypal', 'mode', e.target.value)}
                >
                  <option value="sandbox">Sandbox (Simulador Instantáneo)</option>
                  <option value="live">Live (API Real PayPal)</option>
                </select>
              </div>
              <div className="field">
                <label>PayPal Client ID</label>
                <input
                  className="input"
                  value={configEdit.gateways?.paypal?.clientId || ''}
                  onChange={(e) =>
                    updateGatewayField('paypal', 'clientId', e.target.value)
                  }
                />
              </div>
              <div className="field">
                <label>PayPal Client Secret</label>
                <input
                  className="input"
                  type="password"
                  value={configEdit.gateways?.paypal?.clientSecret || ''}
                  onChange={(e) =>
                    updateGatewayField('paypal', 'clientSecret', e.target.value)
                  }
                />
              </div>
              <div style={{ fontSize: 11, color: '#64748b' }}>
                Webhook: <code>{webhookBase}/paypal</code>
              </div>
            </div>

            <div className="card">
              <div className="card-title">
                <span>Binance Pay Merchant</span>
                <input
                  type="checkbox"
                  checked={configEdit.gateways?.binancePay?.enabled !== false}
                  onChange={(e) =>
                    updateGatewayField('binancePay', 'enabled', e.target.checked)
                  }
                />
              </div>
              <div className="field">
                <label>Modo</label>
                <select
                  className="select"
                  value={configEdit.gateways?.binancePay?.mode || 'sandbox'}
                  onChange={(e) =>
                    updateGatewayField('binancePay', 'mode', e.target.value)
                  }
                >
                  <option value="sandbox">Sandbox (Simulador Instantáneo)</option>
                  <option value="live">Live (Binance Merchant API)</option>
                </select>
              </div>
              <div className="field">
                <label>Binance Certificate SN / API Key</label>
                <input
                  className="input"
                  value={configEdit.gateways?.binancePay?.apiKey || ''}
                  onChange={(e) =>
                    updateGatewayField('binancePay', 'apiKey', e.target.value)
                  }
                />
              </div>
              <div className="field">
                <label>Binance Secret Key</label>
                <input
                  className="input"
                  type="password"
                  value={configEdit.gateways?.binancePay?.secretKey || ''}
                  onChange={(e) =>
                    updateGatewayField('binancePay', 'secretKey', e.target.value)
                  }
                />
              </div>
              <div style={{ fontSize: 11, color: '#64748b' }}>
                Webhook: <code>{webhookBase}/binance</code>
              </div>
            </div>
          </div>

          <button className="btn btn-primary">Guardar Pasarelas Automáticas</button>
        </form>
      )}

      {/* TAB 5: CORREOS TRANSACCIONALES & BANDEJA OUTBOX */}
      {subTab === 'emails' && configEdit && (
        <div className="grid-2">
          <form className="card" onSubmit={handleSaveSaasConfig}>
            <div className="card-title">Motor de Correos Transaccionales (Facturas & Claves)</div>
            <div className="field">
              <label>Proveedor de Envío</label>
              <select
                className="select"
                value={configEdit.emailConfig?.provider || 'sandbox_outbox'}
                onChange={(e) =>
                  setConfigEdit({
                    ...configEdit,
                    emailConfig: {
                      ...configEdit.emailConfig,
                      provider: e.target.value,
                    },
                  })
                }
              >
                <option value="sandbox_outbox">
                  Bandeja Interna Auditable (Sandbox Local)
                </option>
                <option value="resend">Resend API Oficial (Producción Live)</option>
                <option value="webhook">Webhook SMTP Personalizado (n8n / Zapier)</option>
              </select>
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Nombre Remitente</label>
                <input
                  className="input"
                  value={configEdit.emailConfig?.fromName || ''}
                  onChange={(e) =>
                    setConfigEdit({
                      ...configEdit,
                      emailConfig: {
                        ...configEdit.emailConfig,
                        fromName: e.target.value,
                      },
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Correo Remitente</label>
                <input
                  className="input"
                  value={configEdit.emailConfig?.fromEmail || ''}
                  onChange={(e) =>
                    setConfigEdit({
                      ...configEdit,
                      emailConfig: {
                        ...configEdit.emailConfig,
                        fromEmail: e.target.value,
                      },
                    })
                  }
                />
              </div>
            </div>
            {configEdit.emailConfig?.provider === 'resend' && (
              <div className="field">
                <label>Resend API Key (re_...)</label>
                <input
                  className="input"
                  type="password"
                  placeholder="re_123456..."
                  value={configEdit.emailConfig?.resendApiKey || ''}
                  onChange={(e) =>
                    setConfigEdit({
                      ...configEdit,
                      emailConfig: {
                        ...configEdit.emailConfig,
                        resendApiKey: e.target.value,
                      },
                    })
                  }
                />
              </div>
            )}
            {configEdit.emailConfig?.provider === 'webhook' && (
              <div className="field">
                <label>URL Webhook de Correo</label>
                <input
                  className="input"
                  placeholder="https://..."
                  value={configEdit.emailConfig?.webhookUrl || ''}
                  onChange={(e) =>
                    setConfigEdit({
                      ...configEdit,
                      emailConfig: {
                        ...configEdit.emailConfig,
                        webhookUrl: e.target.value,
                      },
                    })
                  }
                />
              </div>
            )}
            <button className="btn btn-primary">Guardar Configuración de Correo</button>
          </form>

          <div className="card">
            <div className="card-title">
              Bandeja de Correos Despachados ({emailOutbox?.length || 0})
            </div>
            {!emailOutbox || emailOutbox.length === 0 ? (
              <p style={{ fontSize: 13, color: '#64748b' }}>
                Aún no se han enviado correos transaccionales.
              </p>
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  maxHeight: 360,
                  overflowY: 'auto',
                }}
              >
                {emailOutbox.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      border: '1px solid #e2e8f0',
                      borderRadius: 8,
                      padding: 10,
                      fontSize: 12,
                      background: '#f8fafc',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <strong>Para: {m.to}</strong>
                      <span className="badge badge-blue">{m.category}</span>
                    </div>
                    <div style={{ fontWeight: 600, marginTop: 3 }}>{m.subject}</div>
                    <div
                      style={{
                        fontSize: 11,
                        color: '#475569',
                        whiteSpace: 'pre-wrap',
                        marginTop: 4,
                      }}
                    >
                      {m.text}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: PAGO MÓVIL / ZELLE & CLAVE */}
      {subTab === 'billing_config' && configEdit && (
        <div className="grid-2">
          <form className="card" onSubmit={handleSaveSaasConfig}>
            <div className="card-title">Marca SaaS y Tus Cuentas Nacionales / Zelle</div>
            <div className="field">
              <label>Nombre Comercial de tu Plataforma SaaS</label>
              <input
                className="input"
                value={configEdit.platformName || ''}
                onChange={(e) =>
                  setConfigEdit({ ...configEdit, platformName: e.target.value })
                }
              />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>WhatsApp de Soporte</label>
                <input
                  className="input"
                  value={configEdit.supportWhatsApp || ''}
                  onChange={(e) =>
                    setConfigEdit({ ...configEdit, supportWhatsApp: e.target.value })
                  }
                />
              </div>
              <div className="field">
                <label>Correo de Soporte</label>
                <input
                  className="input"
                  value={configEdit.supportEmail || ''}
                  onChange={(e) =>
                    setConfigEdit({ ...configEdit, supportEmail: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="field">
              <label>Pago Móvil</label>
              <input
                className="input"
                value={configEdit.paymentInstructions?.pagoMovil || ''}
                onChange={(e) =>
                  setConfigEdit({
                    ...configEdit,
                    paymentInstructions: {
                      ...configEdit.paymentInstructions,
                      pagoMovil: e.target.value,
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label>Zelle</label>
              <input
                className="input"
                value={configEdit.paymentInstructions?.zelle || ''}
                onChange={(e) =>
                  setConfigEdit({
                    ...configEdit,
                    paymentInstructions: {
                      ...configEdit.paymentInstructions,
                      zelle: e.target.value,
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label>Transferencia Bancaria Bs</label>
              <input
                className="input"
                value={configEdit.paymentInstructions?.transferenciaBs || ''}
                onChange={(e) =>
                  setConfigEdit({
                    ...configEdit,
                    paymentInstructions: {
                      ...configEdit.paymentInstructions,
                      transferenciaBs: e.target.value,
                    },
                  })
                }
              />
            </div>
            <button className="btn btn-primary">Guardar Datos Manuales</button>
          </form>

          <form className="card" onSubmit={handleChangeOwnPassword}>
            <div className="card-title">Seguridad de tu Cuenta Super Admin</div>
            <div className="field">
              <label>Contraseña Actual</label>
              <input
                className="input"
                type="password"
                required
                value={passForm.currentPassword}
                onChange={(e) =>
                  setPassForm({ ...passForm, currentPassword: e.target.value })
                }
              />
            </div>
            <div className="field">
              <label>Nueva Contraseña</label>
              <input
                className="input"
                type="password"
                required
                value={passForm.newPassword}
                onChange={(e) =>
                  setPassForm({ ...passForm, newPassword: e.target.value })
                }
              />
            </div>
            <button className="btn btn-emerald">Actualizar Contraseña Admin</button>
          </form>
        </div>
      )}

      {/* Modal Gestionar Suscripción Cliente */}
      {editTenant && (
        <div className="modal-backdrop" onClick={() => setEditTenant(null)}>
          <div
            className="modal-box"
            style={{ maxWidth: 500 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>Gestionar Suscripción — {editTenant.tradeName}</strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setEditTenant(null)}
              >
                <X size={14} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleSaveSubscription}>
              <div className="field">
                <label>Plan Asignado</label>
                <select
                  className="select"
                  value={subForm.planId}
                  onChange={(e) => setSubForm({ ...subForm, planId: e.target.value })}
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({fmtUsd(p.priceUsd)}/mes — {p.maxUsers || 2} usuarios)
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Estado</label>
                <select
                  className="select"
                  value={subForm.status}
                  onChange={(e) => setSubForm({ ...subForm, status: e.target.value })}
                >
                  <option value="ACTIVE">ACTIVA</option>
                  <option value="TRIAL">TRIAL</option>
                  <option value="PAST_DUE">POR VENCER</option>
                  <option value="SUSPENDED">SUSPENDIDA</option>
                </select>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Extender Vigencia (+ días)</label>
                  <input
                    className="input"
                    type="number"
                    value={subForm.extendDays}
                    onChange={(e) =>
                      setSubForm({ ...subForm, extendDays: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Acreditar N° Control (+)</label>
                  <input
                    className="input"
                    type="number"
                    value={subForm.addControlNumbers}
                    onChange={(e) =>
                      setSubForm({ ...subForm, addControlNumbers: e.target.value })
                    }
                  />
                </div>
              </div>
              <button className="btn btn-primary" style={{ width: '100%' }}>
                Aplicar Cambios
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Crear Cliente */}
      {showCreateModal && (
        <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
          <div
            className="modal-box"
            style={{ maxWidth: 580 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>Dar de Alta Nuevo Comercio Cliente</strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setShowCreateModal(false)}
              >
                <X size={14} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleCreateClient}>
              <div className="grid-2">
                <div className="field">
                  <label>Razón Social</label>
                  <input
                    className="input"
                    required
                    value={createForm.name}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, name: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>RIF</label>
                  <input
                    className="input"
                    required
                    placeholder="J-50123456-7"
                    value={createForm.rif}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, rif: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="field">
                <label>Domicilio Fiscal</label>
                <input
                  className="input"
                  required
                  value={createForm.fiscalAddress}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, fiscalAddress: e.target.value })
                  }
                />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Correo Gerente (Login)</label>
                  <input
                    className="input"
                    type="email"
                    required
                    value={createForm.email}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, email: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Contraseña Inicial</label>
                  <input
                    className="input"
                    required
                    value={createForm.password}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, password: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid-3">
                <div className="field">
                  <label>Plan Inicial</label>
                  <select
                    className="select"
                    value={createForm.planId}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, planId: e.target.value })
                    }
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({fmtUsd(p.priceUsd)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Días Activos</label>
                  <input
                    className="input"
                    type="number"
                    value={createForm.durationDays}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, durationDays: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>N° Control Iniciales</label>
                  <input
                    className="input"
                    type="number"
                    value={createForm.initialControlNumbers}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        initialControlNumbers: e.target.value,
                      })
                    }
                  />
                </div>
              </div>
              <button className="btn btn-emerald" style={{ width: '100%' }}>
                Crear Cuenta y Activar Suscripción
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
