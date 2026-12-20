import React, { useState, useEffect } from 'react';
import { Building2, Plug, CheckCircle2, Save, Lock } from 'lucide-react';
import { api } from '../api.js';

export default function SettingsMultiTenantView({
  tenant,
  printerProviders,
  onTenantUpdated,
}) {
  const [edit, setEdit] = useState(tenant);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [testResult, setTestResult] = useState(null);
  const [passForm, setPassForm] = useState({ currentPassword: '', newPassword: '' });

  useEffect(() => {
    setEdit(tenant);
    setTestResult(null);
  }, [tenant]);

  const maxBranches = tenant.subscription?.maxBranches || 1;

  const handleSaveTenant = async (e) => {
    e.preventDefault();
    setStatusMsg('');
    setErrorMsg('');
    try {
      const updated = await api.updateTenant(tenant.id, edit);
      setStatusMsg('Configuración fiscal e Imprenta Digital guardada correctamente.');
      onTenantUpdated(updated);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleTestPrinter = async () => {
    setTestResult(null);
    const res = await api.testPrinter(tenant.id);
    setTestResult(res);
  };

  const addBranch = () => {
    if ((edit.branches?.length || 0) >= maxBranches) {
      setErrorMsg(
        `Tu ${tenant.subscription?.planName} incluye hasta ${maxBranches} sucursal(es)/serie(s). Ve a "Mi Suscripción" para ampliar tu plan.`
      );
      return;
    }
    const nextLetter = String.fromCharCode(65 + (edit.branches?.length || 0));
    setEdit({
      ...edit,
      branches: [
        ...(edit.branches || []),
        {
          id: `br_${Date.now()}`,
          name: `Caja / Sucursal ${nextLetter}`,
          series: `Serie ${nextLetter}`,
          nextDocSeq: 1,
        },
      ],
    });
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setStatusMsg('');
    setErrorMsg('');
    try {
      await api.changePassword(passForm.currentPassword, passForm.newPassword);
      setPassForm({ currentPassword: '', newPassword: '' });
      setStatusMsg('Contraseña de tu cuenta actualizada correctamente.');
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  return (
    <div>
      {statusMsg && <div className="alert alert-success">{statusMsg}</div>}
      {errorMsg && <div className="alert alert-error">{errorMsg}</div>}

      <div className="grid-2">
        {/* Configuración Fiscal + Imprenta Digital del comercio */}
        <form className="card" onSubmit={handleSaveTenant}>
          <div className="card-title">
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Building2 size={18} /> Configuración Fiscal ({tenant.tradeName})
            </span>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Razón Social</label>
              <input
                className="input"
                value={edit.name || ''}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>RIF del Emisor</label>
              <input
                className="input"
                value={edit.rif || ''}
                onChange={(e) => setEdit({ ...edit, rif: e.target.value })}
              />
            </div>
          </div>

          <div className="field">
            <label>Domicilio Fiscal</label>
            <input
              className="input"
              value={edit.fiscalAddress || ''}
              onChange={(e) => setEdit({ ...edit, fiscalAddress: e.target.value })}
            />
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Condición Tributaria (SENIAT)</label>
              <select
                className="select"
                value={edit.taxCondition || 'ORDINARIO'}
                onChange={(e) => setEdit({ ...edit, taxCondition: e.target.value })}
              >
                <option value="ORDINARIO">Contribuyente Ordinario</option>
                <option value="ESPECIAL">Contribuyente Especial</option>
                <option value="FORMAL">
                  Contribuyente Formal (imprime leyenda obligatoria)
                </option>
              </select>
            </div>
            <div className="field">
              <label>Tipo de Negocio</label>
              <select
                className="select"
                value={edit.businessType || 'RETAIL'}
                onChange={(e) => setEdit({ ...edit, businessType: e.target.value })}
              >
                <option value="SUPERMERCADO">Supermercado / Abasto (POS Caja)</option>
                <option value="ECOMMERCE">Tienda Online / E-commerce</option>
                <option value="RETAIL">Comercio / Retail</option>
                <option value="DISTRIBUIDORA">Distribuidora / Mayorista</option>
                <option value="SERVICIOS">Servicios / Restaurante / Café</option>
              </select>
            </div>
          </div>

          <div style={{ margin: '12px 0' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 6,
              }}
            >
              <strong style={{ fontSize: 12.5 }}>
                Sucursales y Series ({edit.branches?.length || 0} / {maxBranches}{' '}
                incluidas en tu plan)
              </strong>
              <button type="button" className="btn btn-outline btn-sm" onClick={addBranch}>
                + Agregar Serie
              </button>
            </div>
            {(edit.branches || []).map((br, idx) => (
              <div
                key={br.id || idx}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1.3fr 1fr 80px',
                  gap: 6,
                  marginBottom: 6,
                }}
              >
                <input
                  className="input"
                  value={br.name}
                  onChange={(e) => {
                    const copy = [...edit.branches];
                    copy[idx] = { ...br, name: e.target.value };
                    setEdit({ ...edit, branches: copy });
                  }}
                />
                <input
                  className="input"
                  value={br.series}
                  onChange={(e) => {
                    const copy = [...edit.branches];
                    copy[idx] = { ...br, series: e.target.value };
                    setEdit({ ...edit, branches: copy });
                  }}
                />
                <input
                  className="input"
                  type="number"
                  value={br.nextDocSeq}
                  onChange={(e) => {
                    const copy = [...edit.branches];
                    copy[idx] = { ...br, nextDocSeq: Number(e.target.value) };
                    setEdit({ ...edit, branches: copy });
                  }}
                />
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" className="btn btn-primary">
              <Save size={14} /> Guardar Datos Fiscales
            </button>
          </div>
        </form>

        {/* Derecha: Conector Imprenta Digital + Seguridad de cuenta */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <form className="card" onSubmit={handleSaveTenant}>
            <div className="card-title">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Plug size={17} /> Conector de Imprenta Digital Autorizada (API)
              </span>
            </div>

            <div className="alert alert-info" style={{ fontSize: 12 }}>
              Pega aquí tu <strong>API Key / Token</strong> provisto por tu Imprenta
              Digital Autorizada por el SENIAT, o usa el{' '}
              <strong>Sandbox Integrado</strong> para pruebas.
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Proveedor de Imprenta Digital</label>
                <select
                  className="select"
                  value={edit.printerConfig?.provider || 'sandbox'}
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      printerConfig: { ...edit.printerConfig, provider: e.target.value },
                    })
                  }
                >
                  {(printerProviders || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Entorno</label>
                <select
                  className="select"
                  value={edit.printerConfig?.environment || 'sandbox'}
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      printerConfig: {
                        ...edit.printerConfig,
                        environment: e.target.value,
                      },
                    })
                  }
                >
                  <option value="sandbox">Sandbox (Pruebas)</option>
                  <option value="production">Producción (Timbrado Real)</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label>API Key / Token de la Imprenta Digital</label>
              <input
                className="input"
                type="password"
                placeholder="Token provisto por The Factory HKA / Unidigital / Stela..."
                value={edit.printerConfig?.apiKey || ''}
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    printerConfig: { ...edit.printerConfig, apiKey: e.target.value },
                  })
                }
              />
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Rango Control Desde</label>
                <input
                  className="input"
                  value={edit.printerConfig?.controlRangeFrom || ''}
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      printerConfig: {
                        ...edit.printerConfig,
                        controlRangeFrom: e.target.value,
                      },
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Rango Control Hasta</label>
                <input
                  className="input"
                  value={edit.printerConfig?.controlRangeTo || ''}
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      printerConfig: {
                        ...edit.printerConfig,
                        controlRangeTo: e.target.value,
                      },
                    })
                  }
                />
              </div>
            </div>

            {testResult && (
              <div className={`alert ${testResult.ok ? 'alert-success' : 'alert-warn'}`}>
                <div>
                  <strong>{testResult.provider}:</strong> {testResult.message}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="btn btn-primary">
                <Save size={14} /> Guardar Credenciales
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={handleTestPrinter}
              >
                <CheckCircle2 size={14} /> Probar Conexión
              </button>
            </div>
          </form>

          <form className="card" onSubmit={handleChangePassword}>
            <div className="card-title">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Lock size={17} /> Cambiar Contraseña de Acceso
              </span>
            </div>
            <div className="grid-2">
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
            </div>
            <button className="btn btn-outline btn-sm">Actualizar Contraseña</button>
          </form>
        </div>
      </div>
    </div>
  );
}
