import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  UserPlus,
  Shield,
  KeyRound,
  Trash2,
  Printer,
  BarChart3,
  Wallet,
} from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';

export default function TeamCashiersView({ tenant, currentUser, bcvRate }) {
  const [teamData, setTeamData] = useState(null);
  const [dateScope, setDateScope] = useState('today'); // 'today' | 'all' | 'custom'
  const [customDate, setCustomDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'CASHIER',
    assignedBranchId: tenant.branches?.[0]?.id || '',
    canIssueCreditNotes: false,
  });

  const effectiveDateParam =
    dateScope === 'all'
      ? ''
      : dateScope === 'custom'
      ? customDate
      : new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });

  const loadTeam = useCallback(async () => {
    try {
      const res = await api.getTeam(tenant.id, effectiveDateParam);
      setTeamData(res);
    } catch (err) {
      setError(err.message);
    }
  }, [tenant.id, effectiveDateParam]);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  const handleEditOpeningFund = async (cut) => {
    const val = window.prompt(
      `Fondo inicial de apertura en gaveta (USD) para ${cut.branchName}:`,
      String(cut.openingFundUsd ?? 50)
    );
    if (val === null) return;
    setError('');
    try {
      await api.updateBranchFund(tenant.id, cut.branchId, Number(val));
      setMsg(`Fondo de caja actualizado para ${cut.branchName}.`);
      await loadTeam();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setError('');
    setMsg('');
    setBusy(true);
    try {
      await api.createTeamMember(tenant.id, form);
      setForm({
        name: '',
        email: '',
        password: '',
        role: 'CASHIER',
        assignedBranchId: tenant.branches?.[0]?.id || '',
        canIssueCreditNotes: false,
      });
      setMsg('Sub-usuario / Cajero creado correctamente. Ya puede iniciar sesión.');
      await loadTeam();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (member) => {
    setError('');
    try {
      await api.updateTeamMember(tenant.id, member.id, {
        active: member.active === false,
      });
      await loadTeam();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleToggleCreditNotes = async (member) => {
    setError('');
    try {
      await api.updateTeamMember(tenant.id, member.id, {
        canIssueCreditNotes: !member.canIssueCreditNotes,
      });
      await loadTeam();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleResetPassword = async (member) => {
    const np = window.prompt(
      `Nueva contraseña / PIN para ${member.name} (${member.email}):`,
      '123456'
    );
    if (!np) return;
    setError('');
    try {
      await api.updateTeamMember(tenant.id, member.id, { newPassword: np });
      setMsg(`Contraseña de ${member.name} actualizada.`);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (member) => {
    if (!window.confirm(`¿Eliminar el acceso de ${member.name}?`)) return;
    setError('');
    try {
      await api.deleteTeamMember(tenant.id, member.id);
      await loadTeam();
    } catch (err) {
      setError(err.message);
    }
  };

  if (!teamData) {
    return <div className="card">Cargando equipo y corte de cajas...</div>;
  }

  return (
    <div>
      {msg && <div className="alert alert-success no-print">{msg}</div>}
      {error && <div className="alert alert-error no-print">{error}</div>}

      {/* Arqueo y Corte X / Z Diario por Caja / Serie */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-title" style={{ flexWrap: 'wrap' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart3 size={18} color="#2563eb" /> Arqueo y Corte X / Z —{' '}
            {tenant.name} (
            {effectiveDateParam ? `Fecha: ${effectiveDateParam}` : 'Acumulado Total'})
          </span>

          <div
            className="no-print"
            style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}
          >
            <button
              className={`tab-btn ${dateScope === 'today' ? 'active' : ''}`}
              onClick={() => setDateScope('today')}
            >
              Turno de Hoy
            </button>
            <button
              className={`tab-btn ${dateScope === 'custom' ? 'active' : ''}`}
              onClick={() => setDateScope('custom')}
            >
              Elegir Día
            </button>
            {dateScope === 'custom' && (
              <input
                type="date"
                className="input"
                style={{ width: 'auto', padding: '4px 8px' }}
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
              />
            )}
            <button
              className={`tab-btn ${dateScope === 'all' ? 'active' : ''}`}
              onClick={() => setDateScope('all')}
            >
              Histórico Total
            </button>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => window.print()}
            >
              <Printer size={13} /> Imprimir Cierre X/Z
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
            gap: 12,
          }}
        >
          {teamData.branchCuts.map((cut) => (
            <div
              key={cut.branchId}
              style={{
                border: '1px solid #e2e8f0',
                borderRadius: 10,
                padding: 14,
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
                <strong>{cut.branchName}</strong>
                <span className="badge badge-blue">{cut.series}</span>
              </div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 800,
                  color: '#0f172a',
                  margin: '8px 0 2px',
                }}
              >
                {fmtUsd(cut.netUsd)}{' '}
                <span style={{ fontSize: 11.5, fontWeight: 600, color: '#64748b' }}>
                  ventas netas
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: '#059669', fontWeight: 700 }}>
                {fmtBs(cut.netUsd * bcvRate)} (BCV)
              </div>

              <div
                style={{
                  marginTop: 8,
                  paddingTop: 8,
                  borderTop: '1px dashed #cbd5e1',
                  fontSize: 11.5,
                  color: '#334155',
                  display: 'grid',
                  gap: 3,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Fondo Inicial Apertura:</span>
                  <span>
                    <strong>{fmtUsd(cut.openingFundUsd)}</strong>{' '}
                    <button
                      type="button"
                      className="btn btn-outline btn-sm no-print"
                      style={{ padding: '0 5px', fontSize: 10 }}
                      onClick={() => handleEditOpeningFund(cut)}
                    >
                      <Wallet size={10} /> Editar
                    </button>
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Facturas ({cut.invoicesCount}):</span>
                  <span>+{fmtUsd(cut.grossUsd)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Devoluciones NC ({cut.creditNotesCount}):</span>
                  <span style={{ color: '#be123c' }}>-{fmtUsd(cut.returnsUsd)}</span>
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontWeight: 800,
                    color: '#1e3a8a',
                    marginTop: 2,
                  }}
                >
                  <span>Total Arqueo Esperado:</span>
                  <span>{fmtUsd(cut.expectedDrawerUsd)}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid-2">
        {/* Lista de Cajeros y Gerentes */}
        <div className="card">
          <div className="card-title">
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} /> Personal y Ventas por Operador (
              {teamData.members.length} / {teamData.maxUsers} del plan)
            </span>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Usuario / Caja Asignada</th>
                  <th>Rol & Permisos</th>
                  <th>Ventas ({effectiveDateParam ? 'Día' : 'Total'})</th>
                  <th className="no-print">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {teamData.members.map((m) => {
                  const isSelf = m.id === currentUser?.id;
                  return (
                    <tr key={m.id} style={{ opacity: m.active === false ? 0.55 : 1 }}>
                      <td>
                        <strong>{m.name}</strong>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>{m.email}</div>
                        <div
                          style={{
                            fontSize: 11,
                            color: '#2563eb',
                            fontWeight: 600,
                          }}
                        >
                          {m.assignedBranchName}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            m.role === 'TENANT_ADMIN' ? 'badge-blue' : 'badge-green'
                          }`}
                        >
                          {m.role === 'TENANT_ADMIN' ? 'Gerente' : 'Cajero POS'}
                        </span>
                        {m.role === 'CASHIER' && (
                          <div style={{ marginTop: 4 }} className="no-print">
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              style={{ padding: '2px 7px', fontSize: 10.5 }}
                              onClick={() => handleToggleCreditNotes(m)}
                            >
                              <Shield size={10} />{' '}
                              {m.canIssueCreditNotes
                                ? 'Puede Anular (NC)'
                                : 'Sin Anulaciones'}
                            </button>
                          </div>
                        )}
                      </td>
                      <td>
                        <strong>{fmtUsd(m.stats.totalUsd)}</strong>
                        <div style={{ fontSize: 11, color: '#64748b' }}>
                          {m.stats.invoicesCount} fact.
                          {m.stats.creditNotesCount > 0
                            ? ` / ${m.stats.creditNotesCount} NC`
                            : ''}
                        </div>
                      </td>
                      <td className="no-print">
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <button
                            className="btn btn-outline btn-sm"
                            title="Cambiar clave"
                            onClick={() => handleResetPassword(m)}
                          >
                            <KeyRound size={12} />
                          </button>
                          {!isSelf && (
                            <>
                              <button
                                className={`btn btn-sm ${
                                  m.active === false ? 'btn-emerald' : 'btn-amber'
                                }`}
                                onClick={() => handleToggleActive(m)}
                              >
                                {m.active === false ? 'Activar' : 'Pausar'}
                              </button>
                              <button
                                className="btn btn-outline btn-sm"
                                onClick={() => handleDelete(m)}
                              >
                                <Trash2 size={12} color="#e11d48" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Crear Nuevo Cajero */}
        <form className="card no-print" onSubmit={handleCreate}>
          <div className="card-title">
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <UserPlus size={18} /> Crear Cuenta de Cajero o Gerente
            </span>
          </div>
          <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 0 }}>
            Los usuarios con rol <strong>Cajero POS</strong> solo pueden facturar en su
            caja asignada y despachar pedidos; no pueden cambiar precios, llaves de
            Imprenta Digital ni suscripciones.
          </p>

          <div className="field">
            <label>Nombre y Apellido del Operador</label>
            <input
              className="input"
              required
              placeholder="Ej. Pedro Castillo (Caja 2 Tarde)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Correo de Inicio de Sesión</label>
              <input
                className="input"
                type="email"
                required
                placeholder="caja2@micomercio.com"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Contraseña / PIN Inicial</label>
              <input
                className="input"
                required
                placeholder="Mínimo 4 caracteres"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Rol dentro de la Tienda</label>
              <select
                className="select"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              >
                <option value="CASHIER">Cajero POS / Despacho</option>
                <option value="TENANT_ADMIN">Gerente / Administrador de Tienda</option>
              </select>
            </div>

            {form.role === 'CASHIER' && (
              <div className="field">
                <label>Asignar a Caja / Serie Fija</label>
                <select
                  className="select"
                  value={form.assignedBranchId}
                  onChange={(e) =>
                    setForm({ ...form, assignedBranchId: e.target.value })
                  }
                >
                  <option value="">Permitir elegir cualquier Caja</option>
                  {(tenant.branches || []).map((br) => (
                    <option key={br.id} value={br.id}>
                      {br.name} ({br.series})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {form.role === 'CASHIER' && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12.5,
                marginBottom: 14,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={form.canIssueCreditNotes}
                onChange={(e) =>
                  setForm({ ...form, canIssueCreditNotes: e.target.checked })
                }
              />
              Autorizar a este cajero para emitir Notas de Crédito (Anulaciones)
            </label>
          )}

          <button
            className="btn btn-primary"
            disabled={busy}
            style={{ width: '100%' }}
          >
            <UserPlus size={15} /> {busy ? 'Creando...' : 'Agregar Usuario al Equipo'}
          </button>
        </form>
      </div>
    </div>
  );
}
