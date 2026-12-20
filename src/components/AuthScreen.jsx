import React, { useState, useEffect } from 'react';
import {
  Receipt,
  Crown,
  Store,
  CheckCircle2,
  LogIn,
  UserPlus,
  ShieldCheck,
  KeyRound,
} from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';

export default function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register' | 'forgot'
  const [catalog, setCatalog] = useState(null);
  const [email, setEmail] = useState('admin@facturave.com');
  const [password, setPassword] = useState('admin123');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Recuperación de contraseña
  const [resetStep, setResetStep] = useState(1); // 1: pedir código, 2: ingresar código + nueva clave
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPass, setResetNewPass] = useState('');

  const [regForm, setRegForm] = useState({
    name: '',
    rif: '',
    fiscalAddress: '',
    businessType: 'SUPERMERCADO',
    taxCondition: 'ORDINARIO',
    email: '',
    password: '',
    planId: 'plan_trial',
    paymentMethod: 'PAGO_MOVIL',
    paymentReference: '',
  });

  useEffect(() => {
    api
      .getPublicCatalog()
      .then((data) => {
        setCatalog(data);
        if (data.plans?.length) {
          setRegForm((f) => ({ ...f, planId: data.plans[0].id }));
        }
      })
      .catch(() => {});
  }, []);

  const handleLogin = async (e, customEmail, customPass) => {
    if (e) e.preventDefault();
    setError('');
    setInfoMsg('');
    setBusy(true);
    try {
      const res = await api.login(
        customEmail !== undefined ? customEmail : email,
        customPass !== undefined ? customPass : password
      );
      onAuthenticated(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestResetCode = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setBusy(true);
    try {
      const res = await api.forgotPassword(resetEmail);
      setInfoMsg(res.message);
      if (res.sandboxCode) {
        setResetCode(res.sandboxCode);
      }
      setResetStep(2);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api.resetPassword(resetEmail, resetCode, resetNewPass);
      setInfoMsg(res.message);
      setEmail(resetEmail);
      setPassword(resetNewPass);
      setMode('login');
      setResetStep(1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api.registerTenant(regForm);
      onAuthenticated(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const selectedPlan = (catalog?.plans || []).find((p) => p.id === regForm.planId);
  const bcvRate = catalog?.bcv?.rate || 52.45;

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
        padding: '28px 18px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          color: 'white',
          marginBottom: 20,
        }}
      >
        <div className="brand-icon" style={{ width: 44, height: 44 }}>
          <Receipt size={24} />
        </div>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>
            {catalog?.saasConfig?.platformName || 'FacturaVE Cloud SaaS'}
          </h1>
          <span style={{ fontSize: 12.5, color: '#94a3b8' }}>
            POS Supermercado · Tienda Online · Facturación Digital PA SNAT/2026/00093
          </span>
        </div>
      </div>

      {/* Selector Login / Suscribirse */}
      <div
        style={{
          display: 'flex',
          gap: 8,
          background: 'rgba(255,255,255,0.08)',
          padding: 6,
          borderRadius: 12,
          marginBottom: 20,
        }}
      >
        <button
          className={`btn ${mode === 'login' ? 'btn-primary' : ''}`}
          style={
            mode !== 'login'
              ? { background: 'transparent', color: '#cbd5e1' }
              : undefined
          }
          onClick={() => {
            setError('');
            setInfoMsg('');
            setMode('login');
          }}
        >
          <LogIn size={15} /> Iniciar Sesión
        </button>
        <button
          className={`btn ${mode === 'register' ? 'btn-emerald' : ''}`}
          style={
            mode !== 'register'
              ? { background: 'transparent', color: '#cbd5e1' }
              : undefined
          }
          onClick={() => {
            setError('');
            setInfoMsg('');
            setMode('register');
          }}
        >
          <UserPlus size={15} /> Suscribir Nuevo Comercio
        </button>
      </div>

      {mode === 'forgot' ? (
        <div className="card" style={{ maxWidth: 460, width: '100%', padding: 24 }}>
          <h3 style={{ margin: '0 0 6px', fontSize: 18 }}>
            <KeyRound size={18} style={{ verticalAlign: 'middle' }} /> Recuperar
            Contraseña
          </h3>
          <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 0 }}>
            Te enviaremos un código temporal de 6 dígitos a tu correo registrado.
          </p>

          {error && <div className="alert alert-error">{error}</div>}
          {infoMsg && <div className="alert alert-success">{infoMsg}</div>}

          {resetStep === 1 ? (
            <form onSubmit={handleRequestResetCode}>
              <div className="field">
                <label>Correo Electrónico de tu Cuenta</label>
                <input
                  className="input"
                  type="email"
                  required
                  placeholder="admin@micomercio.com"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                />
              </div>
              <button
                className="btn btn-primary"
                disabled={busy}
                style={{ width: '100%', marginBottom: 8 }}
              >
                {busy ? 'Enviando código...' : 'Enviar Código de Recuperación'}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                style={{ width: '100%' }}
                onClick={() => setMode('login')}
              >
                Volver al Login
              </button>
            </form>
          ) : (
            <form onSubmit={handleConfirmReset}>
              <div className="field">
                <label>Código de 6 dígitos recibido</label>
                <input
                  className="input"
                  required
                  placeholder="123456"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Nueva Contraseña</label>
                <input
                  className="input"
                  type="password"
                  required
                  placeholder="Mínimo 4 caracteres"
                  value={resetNewPass}
                  onChange={(e) => setResetNewPass(e.target.value)}
                />
              </div>
              <button
                className="btn btn-emerald"
                disabled={busy}
                style={{ width: '100%', marginBottom: 8 }}
              >
                {busy ? 'Actualizando...' : 'Guardar Nueva Contraseña'}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                style={{ width: '100%' }}
                onClick={() => {
                  setResetStep(1);
                  setMode('login');
                }}
              >
                Cancelar
              </button>
            </form>
          )}
        </div>
      ) : mode === 'login' ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: 18,
            maxWidth: 880,
            width: '100%',
          }}
        >
          {/* Login Form */}
          <div className="card" style={{ padding: 24 }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 18 }}>Acceso a Plataforma</h3>
            <p style={{ margin: '0 0 16px', fontSize: 12.5, color: '#64748b' }}>
              Ingresa como <strong>Dueño del SaaS (Super Admin)</strong>,{' '}
              <strong>Gerente de Comercio</strong> o <strong>Cajero POS</strong>.
            </p>

            {error && <div className="alert alert-error">{error}</div>}
            {infoMsg && <div className="alert alert-success">{infoMsg}</div>}

            <form onSubmit={handleLogin}>
              <div className="field">
                <label>Correo Electrónico</label>
                <input
                  className="input"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <label>Contraseña</label>
                  <button
                    type="button"
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#2563eb',
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                    onClick={() => {
                      setResetEmail(email);
                      setError('');
                      setInfoMsg('');
                      setMode('forgot');
                    }}
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>
                <input
                  className="input"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button
                className="btn btn-primary"
                disabled={busy}
                style={{ width: '100%', padding: '10px 14px', marginTop: 6 }}
              >
                <LogIn size={16} /> {busy ? 'Ingresando...' : 'Entrar a mi Cuenta'}
              </button>
            </form>
          </div>

          {/* Accesos rápidos */}
          <div className="card" style={{ padding: 24, background: '#f8fafc' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>
              Accesos Rápidos (1 Clic para Probar)
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 12, color: '#64748b' }}>
              Haz clic en cualquiera de estos perfiles para entrar inmediatamente:
            </p>

            <button
              type="button"
              disabled={busy}
              onClick={() => handleLogin(null, 'admin@facturave.com', 'admin123')}
              style={{
                width: '100%',
                textAlign: 'left',
                padding: 12,
                borderRadius: 10,
                border: '2px solid #2563eb',
                background: '#eff6ff',
                cursor: 'pointer',
                marginBottom: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 8,
                  background: '#2563eb',
                  color: 'white',
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                }}
              >
                <Crown size={18} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800, fontSize: 13.5, color: '#1e3a8a' }}>
                  Panel Dueño del SaaS (Super Admin)
                </div>
                <div style={{ fontSize: 11.5, color: '#3b82f6' }}>
                  admin@facturave.com · Controla planes, cobros, SQLite y cupos
                </div>
              </div>
            </button>

            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                textTransform: 'uppercase',
                color: '#64748b',
                marginBottom: 8,
              }}
            >
              O entra como un Comercio o Cajero POS:
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(catalog?.demoAccounts || [])
                .filter((a) => a.role !== 'SUPER_ADMIN')
                .map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    disabled={busy}
                    onClick={() => handleLogin(null, acc.email, '123456')}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '9px 12px',
                      borderRadius: 9,
                      border: '1px solid #cbd5e1',
                      background: 'white',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Store size={15} color="#059669" />
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 12.5 }}>
                          {acc.label}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>
                          {acc.email} · {acc.planName}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`badge ${
                        acc.status === 'ACTIVE' ? 'badge-green' : 'badge-amber'
                      }`}
                    >
                      {acc.status}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      ) : (
        /* Registro Público */
        <div style={{ maxWidth: 980, width: '100%' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 12,
              marginBottom: 18,
            }}
          >
            {(catalog?.plans || []).map((plan) => {
              const selected = regForm.planId === plan.id;
              return (
                <div
                  key={plan.id}
                  onClick={() => setRegForm({ ...regForm, planId: plan.id })}
                  className="card"
                  style={{
                    cursor: 'pointer',
                    border: selected ? '2px solid #10b981' : '1px solid #cbd5e1',
                    background: selected ? '#ecfdf5' : 'white',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span className="badge badge-blue">{plan.badge || 'Plan'}</span>
                    {selected && <CheckCircle2 size={16} color="#059669" />}
                  </div>
                  <h4 style={{ margin: '8px 0 4px', fontSize: 15 }}>{plan.name}</h4>
                  <div style={{ fontSize: 22, fontWeight: 800, color: '#0f172a' }}>
                    {plan.priceUsd === 0 ? 'Gratis' : `${fmtUsd(plan.priceUsd)}/mes`}
                  </div>
                  {plan.priceUsd > 0 && (
                    <div style={{ fontSize: 11, color: '#059669', fontWeight: 600 }}>
                      {fmtBs(plan.priceUsd * bcvRate)} (BCV)
                    </div>
                  )}
                  <ul
                    style={{
                      paddingLeft: 16,
                      margin: '8px 0 0',
                      fontSize: 11.5,
                      color: '#475569',
                      lineHeight: 1.5,
                    }}
                  >
                    {(plan.features || []).map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>

          <form className="card" style={{ padding: 22 }} onSubmit={handleRegister}>
            <h3 style={{ margin: '0 0 12px', fontSize: 17 }}>
              Datos del Comercio a Suscribir ({selectedPlan?.name})
            </h3>
            {error && <div className="alert alert-error">{error}</div>}

            <div className="grid-3">
              <div className="field">
                <label>Razón Social</label>
                <input
                  className="input"
                  required
                  placeholder="Ej. Abasto Mi Pueblo, C.A."
                  value={regForm.name}
                  onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                />
              </div>
              <div className="field">
                <label>RIF del Comercio</label>
                <input
                  className="input"
                  required
                  placeholder="J-50112233-4"
                  value={regForm.rif}
                  onChange={(e) => setRegForm({ ...regForm, rif: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Rubro / Tipo de Negocio</label>
                <select
                  className="select"
                  value={regForm.businessType}
                  onChange={(e) =>
                    setRegForm({ ...regForm, businessType: e.target.value })
                  }
                >
                  <option value="SUPERMERCADO">Supermercado / Abasto (POS)</option>
                  <option value="ECOMMERCE">Tienda Online / E-commerce</option>
                  <option value="RETAIL">Tienda Física / Retail</option>
                  <option value="DISTRIBUIDORA">Distribuidora / Mayorista</option>
                  <option value="SERVICIOS">Restaurante / Servicios</option>
                </select>
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Domicilio Fiscal</label>
                <input
                  className="input"
                  required
                  placeholder="Av. Principal, Local 1, Ciudad"
                  value={regForm.fiscalAddress}
                  onChange={(e) =>
                    setRegForm({ ...regForm, fiscalAddress: e.target.value })
                  }
                />
              </div>
              <div className="field">
                <label>Condición Tributaria SENIAT</label>
                <select
                  className="select"
                  value={regForm.taxCondition}
                  onChange={(e) =>
                    setRegForm({ ...regForm, taxCondition: e.target.value })
                  }
                >
                  <option value="ORDINARIO">Contribuyente Ordinario</option>
                  <option value="ESPECIAL">Contribuyente Especial</option>
                  <option value="FORMAL">Contribuyente Formal</option>
                </select>
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Correo de Administrador (Login)</label>
                <input
                  className="input"
                  type="email"
                  required
                  placeholder="gerencia@micomercio.com"
                  value={regForm.email}
                  onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Contraseña de Acceso</label>
                <input
                  className="input"
                  type="password"
                  required
                  placeholder="Mínimo 4 caracteres"
                  value={regForm.password}
                  onChange={(e) =>
                    setRegForm({ ...regForm, password: e.target.value })
                  }
                />
              </div>
            </div>

            {selectedPlan && selectedPlan.priceUsd > 0 && (
              <div
                style={{
                  background: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  borderRadius: 10,
                  padding: 12,
                  marginBottom: 12,
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>
                  <ShieldCheck size={15} style={{ verticalAlign: 'middle' }} /> Datos
                  para Pago de Suscripción ({fmtUsd(selectedPlan.priceUsd)} /{' '}
                  {fmtBs(selectedPlan.priceUsd * bcvRate)}):
                </div>
                <div style={{ fontSize: 12, color: '#1e3a8a', marginBottom: 8 }}>
                  <div>
                    <strong>Pago Móvil:</strong>{' '}
                    {catalog?.saasConfig?.paymentInstructions?.pagoMovil}
                  </div>
                  <div>
                    <strong>Zelle:</strong>{' '}
                    {catalog?.saasConfig?.paymentInstructions?.zelle}
                  </div>
                </div>
                <div className="grid-2">
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Método utilizado</label>
                    <select
                      className="select"
                      value={regForm.paymentMethod}
                      onChange={(e) =>
                        setRegForm({ ...regForm, paymentMethod: e.target.value })
                      }
                    >
                      <option value="PAGO_MOVIL">Pago Móvil (Bs)</option>
                      <option value="ZELLE">Zelle (USD)</option>
                      <option value="BINANCE_USDT">Binance Pay / USDT</option>
                      <option value="TRANSFERENCIA_BS">Transferencia Bancaria</option>
                    </select>
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>N° Referencia (Opcional)</label>
                    <input
                      className="input"
                      placeholder="Ej. 9948271"
                      value={regForm.paymentReference}
                      onChange={(e) =>
                        setRegForm({ ...regForm, paymentReference: e.target.value })
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            <button
              className="btn btn-emerald"
              disabled={busy}
              style={{ width: '100%', padding: '11px 16px', fontSize: 14 }}
            >
              {busy
                ? 'Creando cuenta...'
                : `Crear Cuenta y Activar ${selectedPlan?.name || 'Suscripción'}`}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
