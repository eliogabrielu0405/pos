import React, { useState, useEffect, useCallback } from 'react';
import {
  CreditCard,
  Hash,
  Clock,
  AlertTriangle,
  Send,
  Zap,
  Lock,
  X,
} from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';

const STATUS_BADGE = {
  ACTIVE: ['Activa', 'badge-green'],
  TRIAL: ['Prueba Gratis', 'badge-blue'],
  PAST_DUE: ['Por Vencer / Pago Pendiente', 'badge-amber'],
  SUSPENDED: ['Suspendida', 'badge-rose'],
};

export default function TenantBillingView({ tenant, bcvRate, onTenantRefresh }) {
  const [data, setData] = useState(null);
  const [payModal, setPayModal] = useState(null); // null | { type, plan, pkg }
  const [payTab, setPayTab] = useState('gateway'); // 'gateway' | 'manual'
  const [gatewayProvider, setGatewayProvider] = useState('STRIPE'); // 'STRIPE' | 'PAYPAL' | 'BINANCE_PAY'
  const [checkoutSession, setCheckoutSession] = useState(null);
  const [cardForm, setCardForm] = useState({
    holder: tenant.name || '',
    number: '4242 4242 4242 4242',
    expiry: '12/29',
    cvc: '884',
  });

  const [billingCycle, setBillingCycle] = useState('MONTHLY');
  const [paymentMethod, setPaymentMethod] = useState('PAGO_MOVIL');
  const [reference, setReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const loadBilling = useCallback(async () => {
    const res = await api.getTenantBilling(tenant.id);
    setData(res);
  }, [tenant.id]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  if (!data) {
    return <div className="card">Cargando estado de suscripción...</div>;
  }

  const sub = data.subscription || {};
  const gateways = data.saasConfig?.gateways || {};
  const [statusLabel, statusClass] = STATUS_BADGE[sub.status] || [
    sub.status,
    'badge-slate',
  ];
  const usagePct = Math.min(
    100,
    Math.round(
      ((sub.docsUsedThisPeriod || 0) / Math.max(1, sub.docsLimit || 1)) * 100
    )
  );

  const openPaymentModal = (payload) => {
    setError('');
    setCheckoutSession(null);
    setPayTab('gateway');
    setPayModal(payload);
  };

  // Paso 1 Pasarela Automática: Iniciar sesión Stripe / PayPal / Binance Pay
  const handleStartGatewayCheckout = async () => {
    setError('');
    setSubmitting(true);
    try {
      const res = await api.startGatewayCheckout(tenant.id, {
        provider: gatewayProvider,
        type: payModal.type,
        planId: payModal.plan?.id,
        packageId: payModal.pkg?.id,
        billingCycle,
      });

      // Si la pasarela está en modo LIVE con URL oficial (Stripe / PayPal / Binance), redirige
      if (res.session?.mode === 'live' && res.session?.checkoutUrl) {
        window.location.href = res.session.checkoutUrl;
        return;
      }

      // En modo Sandbox integrado, muestra el widget de confirmación instantánea
      setCheckoutSession(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Paso 2 Pasarela Automática (Sandbox / Instantáneo): Procesar cobro y activar en 0 segundos
  const handleConfirmInstantPayment = async (e) => {
    if (e) e.preventDefault();
    if (!checkoutSession) return;
    setError('');
    setSubmitting(true);
    try {
      const last4 = cardForm.number.replace(/\s+/g, '').slice(-4) || '4242';
      await api.confirmGatewayCheckout(tenant.id, checkoutSession.transaction.id, {
        cardLast4: gatewayProvider === 'STRIPE' ? last4 : undefined,
      });
      setCheckoutSession(null);
      setPayModal(null);
      setMsg(
        `¡Pago procesado automáticamente vía ${gatewayProvider}! Tu plan o paquete de Números de Control ya está ACTIVO.`
      );
      await loadBilling();
      if (onTenantRefresh) await onTenantRefresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Pago Manual (Pago Móvil / Zelle / Transferencia)
  const handleSubmitManualPayment = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await api.reportPayment(tenant.id, {
        type: payModal.type,
        planId: payModal.plan?.id,
        packageId: payModal.pkg?.id,
        billingCycle,
        paymentMethod,
        reference,
      });
      setPayModal(null);
      setReference('');
      setMsg(
        '¡Comprobante enviado! El administrador verificará la referencia bancaria para activar tu cupo.'
      );
      await loadBilling();
      if (onTenantRefresh) await onTenantRefresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const modalAmountUsd =
    payModal?.type === 'CONTROL_PACKAGE'
      ? payModal.pkg?.priceUsd || 0
      : billingCycle === 'ANNUAL'
      ? payModal?.plan?.annualPriceUsd || 0
      : payModal?.plan?.priceUsd || 0;

  return (
    <div>
      {msg && <div className="alert alert-success">{msg}</div>}

      {sub.status === 'SUSPENDED' && (
        <div className="alert alert-error">
          <div>
            <AlertTriangle size={16} style={{ verticalAlign: 'middle' }} />{' '}
            <strong>Suscripción Suspendida:</strong> La emisión de nuevas facturas está
            pausada. Puedes reactivarla al instante con tarjeta, PayPal o Binance Pay.
          </div>
        </div>
      )}

      {/* Resumen de Plan Activo y Cupos */}
      <div className="grid-3" style={{ marginBottom: 18 }}>
        <div className="card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span className="kpi-label">Plan Contratado</span>
            <span className={`badge ${statusClass}`}>{statusLabel}</span>
          </div>
          <div className="kpi-value" style={{ fontSize: 20 }}>
            {sub.planName}
          </div>
          <div className="kpi-sub">
            {fmtUsd(sub.priceUsd)}/mes · Vence:{' '}
            <strong>
              {sub.currentPeriodEnd
                ? new Date(sub.currentPeriodEnd).toLocaleDateString('es-VE')
                : 'N/A'}
            </strong>
          </div>
          <div style={{ marginTop: 10 }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                const currentPlan =
                  data.plans.find((p) => p.id === sub.planId) || data.plans[1];
                openPaymentModal({
                  type: 'SUBSCRIPTION_RENEWAL',
                  plan: currentPlan,
                });
              }}
            >
              <Zap size={13} /> Pagar / Renovar Ahora
            </button>
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Documentos Emitidos este Mes</div>
          <div className="kpi-value">
            {sub.docsUsedThisPeriod || 0}{' '}
            <span style={{ fontSize: 14, color: '#64748b', fontWeight: 600 }}>
              / {sub.docsLimit}
            </span>
          </div>
          <div
            style={{
              height: 8,
              background: '#e2e8f0',
              borderRadius: 999,
              overflow: 'hidden',
              marginTop: 8,
            }}
          >
            <div
              style={{
                width: `${usagePct}%`,
                height: '100%',
                background: usagePct > 85 ? '#e11d48' : '#2563eb',
              }}
            />
          </div>
          <div className="kpi-sub">
            Cajas máx: <strong>{sub.maxBranches}</strong> · Usuarios/Cajeros máx:{' '}
            <strong>{sub.maxUsers || 2}</strong>
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Saldo Números de Control (Imprenta)</div>
          <div
            className="kpi-value"
            style={{
              color: (sub.controlNumbersBalance || 0) < 50 ? '#e11d48' : '#059669',
            }}
          >
            {(sub.controlNumbersBalance || 0).toLocaleString('es-VE')}
          </div>
          <div className="kpi-sub">
            Se descuenta 1 N° de Control por cada documento fiscal timbrado.
          </div>
        </div>
      </div>

      {/* Planes Disponibles */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-title">
          <span>Planes de Suscripción Mensual / Anual</span>
          <div className="tabs">
            <button
              className={`tab-btn ${billingCycle === 'MONTHLY' ? 'active' : ''}`}
              onClick={() => setBillingCycle('MONTHLY')}
            >
              Mensual
            </button>
            <button
              className={`tab-btn ${billingCycle === 'ANNUAL' ? 'active' : ''}`}
              onClick={() => setBillingCycle('ANNUAL')}
            >
              Anual (Ahorra 2 meses)
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 12,
          }}
        >
          {data.plans
            .filter((p) => p.priceUsd > 0)
            .map((plan) => {
              const isCurrent = plan.id === sub.planId;
              const price =
                billingCycle === 'ANNUAL' ? plan.annualPriceUsd : plan.priceUsd;
              return (
                <div
                  key={plan.id}
                  style={{
                    border: isCurrent ? '2px solid #2563eb' : '1px solid #e2e8f0',
                    borderRadius: 10,
                    padding: 14,
                    background: isCurrent ? '#eff6ff' : '#f8fafc',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <strong>{plan.name}</strong>
                    {isCurrent && <span className="badge badge-blue">Plan Actual</span>}
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 800, margin: '6px 0 2px' }}>
                    {fmtUsd(price)}
                    <span style={{ fontSize: 12, fontWeight: 500, color: '#64748b' }}>
                      /{billingCycle === 'ANNUAL' ? 'año' : 'mes'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: '#059669', fontWeight: 700 }}>
                    {fmtBs(price * bcvRate)} (BCV)
                  </div>
                  <ul
                    style={{
                      paddingLeft: 16,
                      margin: '8px 0 12px',
                      fontSize: 12,
                      color: '#334155',
                      lineHeight: 1.5,
                    }}
                  >
                    {(plan.features || []).map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                  <button
                    className={`btn ${isCurrent ? 'btn-outline' : 'btn-primary'} btn-sm`}
                    style={{ width: '100%' }}
                    onClick={() =>
                      openPaymentModal({
                        type: isCurrent ? 'SUBSCRIPTION_RENEWAL' : 'PLAN_UPGRADE',
                        plan,
                      })
                    }
                  >
                    <Zap size={13} />{' '}
                    {isCurrent ? 'Renovar este Plan' : 'Activar este Plan'}
                  </button>
                </div>
              );
            })}
        </div>
      </div>

      {/* Paquetes de Números de Control */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Hash size={18} /> Recargar Paquetes de Números de Control (Activación Instantánea)
          </span>
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: 12,
          }}
        >
          {data.controlPackages.map((pkg) => (
            <div
              key={pkg.id}
              style={{
                border: '1px solid #e2e8f0',
                borderRadius: 10,
                padding: 14,
                background: '#f8fafc',
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 14 }}>{pkg.name}</div>
              <div
                style={{
                  fontSize: 20,
                  fontWeight: 800,
                  color: '#059669',
                  margin: '6px 0 2px',
                }}
              >
                {fmtUsd(pkg.priceUsd)}
              </div>
              <div style={{ fontSize: 11.5, color: '#64748b', marginBottom: 10 }}>
                {fmtBs(pkg.priceUsd * bcvRate)} a tasa BCV
              </div>
              <button
                className="btn btn-emerald btn-sm"
                style={{ width: '100%' }}
                onClick={() => openPaymentModal({ type: 'CONTROL_PACKAGE', pkg })}
              >
                <Zap size={13} /> Comprar +{pkg.quantity.toLocaleString('es-VE')} N° Ctrl
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Historial de Pagos */}
      <div className="card">
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Clock size={17} /> Historial de Pagos y Facturación SaaS (
            {data.transactions.length})
          </span>
        </div>
        {data.transactions.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b' }}>Aún no tienes pagos.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Concepto</th>
                  <th>Pasarela / Referencia</th>
                  <th>Monto</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {data.transactions.map((t) => (
                  <tr key={t.id}>
                    <td>{new Date(t.createdAt).toLocaleDateString('es-VE')}</td>
                    <td>
                      <strong>{t.description}</strong>
                    </td>
                    <td>
                      <span className="badge badge-slate">{t.paymentMethod}</span>{' '}
                      <span style={{ fontSize: 11.5 }}>{t.reference}</span>
                    </td>
                    <td>
                      <strong>{fmtUsd(t.amountUsd)}</strong>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          t.status === 'APPROVED'
                            ? 'badge-green'
                            : t.status === 'REJECTED'
                            ? 'badge-rose'
                            : 'badge-amber'
                        }`}
                      >
                        {t.status === 'APPROVED'
                          ? t.autoActivated
                            ? 'Activado Automático ⚡'
                            : 'Aprobado'
                          : t.status === 'REJECTED'
                          ? 'Rechazado'
                          : 'En Revisión'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal de Checkout Automático + Pago Manual */}
      {payModal && (
        <div className="modal-backdrop" onClick={() => setPayModal(null)}>
          <div
            className="modal-box"
            style={{ maxWidth: 560 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>
                {payModal.type === 'CONTROL_PACKAGE'
                  ? `Adquirir ${payModal.pkg?.name}`
                  : `Suscripción — ${payModal.plan?.name}`}
              </strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setPayModal(null)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="modal-body">
              {error && <div className="alert alert-error">{error}</div>}

              <div
                style={{
                  background: '#0f172a',
                  color: 'white',
                  borderRadius: 10,
                  padding: '12px 16px',
                  marginBottom: 14,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div>
                  <div style={{ fontSize: 11.5, color: '#94a3b8' }}>Total a Pagar</div>
                  <div style={{ fontSize: 22, fontWeight: 800 }}>
                    {fmtUsd(modalAmountUsd)}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                    Equivalente BCV ({bcvRate})
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: '#34d399' }}>
                    {fmtBs(modalAmountUsd * bcvRate)}
                  </div>
                </div>
              </div>

              {/* Selector Pasarela Automática vs Pago Manual */}
              <div className="tabs" style={{ marginBottom: 14 }}>
                <button
                  className={`tab-btn ${payTab === 'gateway' ? 'active' : ''}`}
                  onClick={() => {
                    setPayTab('gateway');
                    setCheckoutSession(null);
                  }}
                >
                  <Zap size={13} /> Pasarela Automática (Activación Inmediata)
                </button>
                <button
                  className={`tab-btn ${payTab === 'manual' ? 'active' : ''}`}
                  onClick={() => setPayTab('manual')}
                >
                  <CreditCard size={13} /> Pago Móvil / Zelle (Verificación Manual)
                </button>
              </div>

              {payTab === 'gateway' ? (
                !checkoutSession ? (
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        marginBottom: 14,
                      }}
                    >
                      {gateways.stripe?.enabled !== false && (
                        <label
                          style={{
                            border:
                              gatewayProvider === 'STRIPE'
                                ? '2px solid #2563eb'
                                : '1px solid #cbd5e1',
                            background:
                              gatewayProvider === 'STRIPE' ? '#eff6ff' : 'white',
                            borderRadius: 10,
                            padding: 12,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <input
                              type="radio"
                              name="gw"
                              checked={gatewayProvider === 'STRIPE'}
                              onChange={() => setGatewayProvider('STRIPE')}
                            />
                            <div>
                              <strong style={{ fontSize: 13.5 }}>
                                Stripe Checkout (Visa / Mastercard)
                              </strong>
                              <div style={{ fontSize: 11.5, color: '#64748b' }}>
                                Cobro en USD y activación instantánea
                              </div>
                            </div>
                          </div>
                          <span className="badge badge-blue">
                            {gateways.stripe?.mode || 'sandbox'}
                          </span>
                        </label>
                      )}

                      {gateways.paypal?.enabled !== false && (
                        <label
                          style={{
                            border:
                              gatewayProvider === 'PAYPAL'
                                ? '2px solid #2563eb'
                                : '1px solid #cbd5e1',
                            background:
                              gatewayProvider === 'PAYPAL' ? '#eff6ff' : 'white',
                            borderRadius: 10,
                            padding: 12,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <input
                              type="radio"
                              name="gw"
                              checked={gatewayProvider === 'PAYPAL'}
                              onChange={() => setGatewayProvider('PAYPAL')}
                            />
                            <div>
                              <strong style={{ fontSize: 13.5 }}>PayPal Express</strong>
                              <div style={{ fontSize: 11.5, color: '#64748b' }}>
                                Paga con saldo PayPal o tarjeta vinculada
                              </div>
                            </div>
                          </div>
                          <span className="badge badge-blue">
                            {gateways.paypal?.mode || 'sandbox'}
                          </span>
                        </label>
                      )}

                      {gateways.binancePay?.enabled !== false && (
                        <label
                          style={{
                            border:
                              gatewayProvider === 'BINANCE_PAY'
                                ? '2px solid #059669'
                                : '1px solid #cbd5e1',
                            background:
                              gatewayProvider === 'BINANCE_PAY' ? '#ecfdf5' : 'white',
                            borderRadius: 10,
                            padding: 12,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <input
                              type="radio"
                              name="gw"
                              checked={gatewayProvider === 'BINANCE_PAY'}
                              onChange={() => setGatewayProvider('BINANCE_PAY')}
                            />
                            <div>
                              <strong style={{ fontSize: 13.5 }}>
                                Binance Pay (USDT Cripto)
                              </strong>
                              <div style={{ fontSize: 11.5, color: '#64748b' }}>
                                Confirmación automática vía webhook Binance
                              </div>
                            </div>
                          </div>
                          <span className="badge badge-green">
                            {gateways.binancePay?.mode || 'sandbox'}
                          </span>
                        </label>
                      )}
                    </div>

                    <button
                      className="btn btn-primary"
                      disabled={submitting}
                      style={{ width: '100%', padding: '11px 16px' }}
                      onClick={handleStartGatewayCheckout}
                    >
                      <Lock size={15} />{' '}
                      {submitting
                        ? 'Conectando con pasarela...'
                        : `Continuar a ${gatewayProvider} (${fmtUsd(modalAmountUsd)})`}
                    </button>
                  </div>
                ) : (
                  /* Widget Checkout Sandbox Integrado */
                  <form onSubmit={handleConfirmInstantPayment}>
                    <div className="alert alert-info" style={{ fontSize: 12 }}>
                      <div>
                        <strong>
                          Sesión Segura {gatewayProvider} (
                          {checkoutSession.session.externalSessionId}):
                        </strong>{' '}
                        Modo Sandbox activo para pruebas inmediatas. Al confirmar, el
                        webhook activará tu suscripción o lote automáticamente.
                      </div>
                    </div>

                    {gatewayProvider === 'STRIPE' && (
                      <>
                        <div className="field">
                          <label>Titular de la Tarjeta</label>
                          <input
                            className="input"
                            required
                            value={cardForm.holder}
                            onChange={(e) =>
                              setCardForm({ ...cardForm, holder: e.target.value })
                            }
                          />
                        </div>
                        <div className="field">
                          <label>Número de Tarjeta (Prueba Stripe)</label>
                          <input
                            className="input"
                            required
                            value={cardForm.number}
                            onChange={(e) =>
                              setCardForm({ ...cardForm, number: e.target.value })
                            }
                          />
                        </div>
                        <div className="grid-2">
                          <div className="field">
                            <label>Vencimiento</label>
                            <input
                              className="input"
                              required
                              value={cardForm.expiry}
                              onChange={(e) =>
                                setCardForm({ ...cardForm, expiry: e.target.value })
                              }
                            />
                          </div>
                          <div className="field">
                            <label>CVC</label>
                            <input
                              className="input"
                              required
                              value={cardForm.cvc}
                              onChange={(e) =>
                                setCardForm({ ...cardForm, cvc: e.target.value })
                              }
                            />
                          </div>
                        </div>
                      </>
                    )}

                    {gatewayProvider === 'PAYPAL' && (
                      <div
                        style={{
                          padding: 16,
                          border: '1px solid #bfdbfe',
                          borderRadius: 10,
                          background: '#eff6ff',
                          marginBottom: 12,
                          textAlign: 'center',
                        }}
                      >
                        <strong>PayPal Express Checkout (Sandbox)</strong>
                        <div style={{ fontSize: 12.5, color: '#1e40af', marginTop: 4 }}>
                          Orden #{checkoutSession.session.externalSessionId} lista para
                          autorizar por {fmtUsd(modalAmountUsd)} USD.
                        </div>
                      </div>
                    )}

                    {gatewayProvider === 'BINANCE_PAY' && (
                      <div
                        style={{
                          padding: 16,
                          border: '1px solid #a7f3d0',
                          borderRadius: 10,
                          background: '#ecfdf5',
                          marginBottom: 12,
                          textAlign: 'center',
                        }}
                      >
                        <strong>Binance Pay Merchant Order (USDT)</strong>
                        <div style={{ fontSize: 12.5, color: '#065f46', marginTop: 4 }}>
                          Prepay ID: {checkoutSession.session.externalSessionId} · Monto:{' '}
                          {modalAmountUsd.toFixed(2)} USDT
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      className="btn btn-emerald"
                      disabled={submitting}
                      style={{ width: '100%', padding: '11px 16px' }}
                    >
                      <Zap size={15} />{' '}
                      {submitting
                        ? 'Confirmando pago...'
                        : `Pagar ${fmtUsd(modalAmountUsd)} y Activar Ahora`}
                    </button>
                  </form>
                )
              ) : (
                /* Formulario de Pago Manual tradicional */
                <form onSubmit={handleSubmitManualPayment}>
                  <div
                    style={{
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: 10,
                      padding: 12,
                      marginBottom: 12,
                      fontSize: 12,
                    }}
                  >
                    <div>
                      <strong>Pago Móvil:</strong>{' '}
                      {data.saasConfig?.paymentInstructions?.pagoMovil}
                    </div>
                    <div>
                      <strong>Zelle:</strong> {data.saasConfig?.paymentInstructions?.zelle}
                    </div>
                    <div>
                      <strong>Transferencia:</strong>{' '}
                      {data.saasConfig?.paymentInstructions?.transferenciaBs}
                    </div>
                  </div>

                  <div className="field">
                    <label>Método Utilizado</label>
                    <select
                      className="select"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                    >
                      <option value="PAGO_MOVIL">Pago Móvil (Bs)</option>
                      <option value="ZELLE">Zelle (USD)</option>
                      <option value="TRANSFERENCIA_BS">Transferencia Bancaria (Bs)</option>
                    </select>
                  </div>

                  <div className="field">
                    <label>Número de Referencia Bancaria</label>
                    <input
                      className="input"
                      required
                      placeholder="Ej. 00948271"
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </div>

                  <button
                    className="btn btn-primary"
                    disabled={submitting}
                    style={{ width: '100%' }}
                  >
                    <Send size={14} />{' '}
                    {submitting
                      ? 'Enviando...'
                      : 'Reportar Referencia para Revisión'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
