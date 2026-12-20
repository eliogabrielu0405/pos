import React, { useState } from 'react';
import { Package, Users, Plus, Trash2, Edit3, PackagePlus, X } from 'lucide-react';
import { api, fmtUsd, fmtBs } from '../api.js';

export default function CatalogCustomersView({
  tenant,
  currentUser,
  products,
  customers,
  bcvRate,
  onChanged,
}) {
  const isManager = currentUser?.role !== 'CASHIER';

  const [prodForm, setProdForm] = useState({
    code: '',
    name: '',
    category: 'General',
    unit: 'UND',
    priceUsd: '',
    ivaRate: 16,
    stock: 50,
    channel: 'BOTH',
  });
  const [editProd, setEditProd] = useState(null);

  const [custForm, setCustForm] = useState({
    docType: 'RIF',
    docNumber: '',
    name: '',
    address: '',
    phone: '',
    email: '',
  });
  const [editCust, setEditCust] = useState(null);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const handleAddProduct = async (e) => {
    e.preventDefault();
    setMsg('');
    setErrMsg('');
    try {
      await api.createProduct(tenant.id, prodForm);
      setProdForm({
        code: '',
        name: '',
        category: 'General',
        unit: 'UND',
        priceUsd: '',
        ivaRate: 16,
        stock: 50,
        channel: 'BOTH',
      });
      setMsg('Producto agregado al catálogo.');
      onChanged();
    } catch (err) {
      setErrMsg(err.message);
    }
  };

  const handleSaveEditProduct = async (e) => {
    e.preventDefault();
    setMsg('');
    setErrMsg('');
    try {
      await api.updateProduct(tenant.id, editProd.id, editProd);
      setEditProd(null);
      setMsg('Producto e inventario actualizados.');
      onChanged();
    } catch (err) {
      setErrMsg(err.message);
    }
  };

  const handleQuickRestock = async (prod, addQty) => {
    setErrMsg('');
    try {
      await api.updateProduct(tenant.id, prod.id, { addStock: addQty });
      setMsg(`Se sumaron +${addQty} ${prod.unit} a "${prod.name}".`);
      onChanged();
    } catch (err) {
      setErrMsg(err.message);
    }
  };

  const handleDeleteProduct = async (id) => {
    await api.deleteProduct(tenant.id, id);
    onChanged();
  };

  const handleAddCustomer = async (e) => {
    e.preventDefault();
    setMsg('');
    setErrMsg('');
    try {
      await api.createCustomer(tenant.id, custForm);
      setCustForm({
        docType: 'RIF',
        docNumber: '',
        name: '',
        address: '',
        phone: '',
        email: '',
      });
      setMsg('Cliente registrado.');
      onChanged();
    } catch (err) {
      setErrMsg(err.message);
    }
  };

  const handleSaveEditCustomer = async (e) => {
    e.preventDefault();
    setMsg('');
    setErrMsg('');
    try {
      await api.updateCustomer(tenant.id, editCust.id, editCust);
      setEditCust(null);
      setMsg('Datos del cliente actualizados.');
      onChanged();
    } catch (err) {
      setErrMsg(err.message);
    }
  };

  const handleDeleteCustomer = async (id) => {
    await api.deleteCustomer(tenant.id, id);
    onChanged();
  };

  return (
    <div>
      {msg && <div className="alert alert-success">{msg}</div>}
      {errMsg && <div className="alert alert-error">{errMsg}</div>}

      <div className="grid-2">
        {/* Productos */}
        <div className="card">
          <div className="card-title">
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Package size={18} /> Catálogo e Inventario ({products.length})
            </span>
          </div>

          {isManager ? (
            <form onSubmit={handleAddProduct} style={{ marginBottom: 14 }}>
              <div className="grid-2">
                <div className="field">
                  <label>Código Barras / SKU</label>
                  <input
                    className="input"
                    placeholder="759100999..."
                    value={prodForm.code}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, code: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Nombre Producto / Servicio</label>
                  <input
                    className="input"
                    required
                    value={prodForm.name}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, name: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid-4">
                <div className="field">
                  <label>Precio USD</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={prodForm.priceUsd}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, priceUsd: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Stock Inicial</label>
                  <input
                    className="input"
                    type="number"
                    min="0"
                    value={prodForm.stock}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, stock: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>IVA</label>
                  <select
                    className="select"
                    value={prodForm.ivaRate}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, ivaRate: Number(e.target.value) })
                    }
                  >
                    <option value={16}>16%</option>
                    <option value={8}>8%</option>
                    <option value={0}>Exento (E)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Unidad</label>
                  <select
                    className="select"
                    value={prodForm.unit}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, unit: e.target.value })
                    }
                  >
                    <option value="UND">UND</option>
                    <option value="KG">KG</option>
                    <option value="BLT">BLT</option>
                    <option value="CJA">CJA</option>
                    <option value="SRV">SRV</option>
                  </select>
                </div>
              </div>
              <button className="btn btn-primary btn-sm">
                <Plus size={14} /> Agregar Producto
              </button>
            </form>
          ) : (
            <div className="alert alert-info" style={{ fontSize: 12 }}>
              Modo Cajero: Consulta de precios e inventario habilitada (edición de
              precios y stock reservada a Gerencia).
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Cód. / Producto</th>
                  <th>Stock</th>
                  <th>Precio</th>
                  {isManager && <th>Acciones</th>}
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>
                      <div style={{ fontSize: 11, color: '#64748b' }}>
                        {p.code} ·{' '}
                        {p.ivaRate === 0 ? 'Exento (E)' : `IVA ${p.ivaRate}%`}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          Number(p.stock) <= 0
                            ? 'badge-rose'
                            : Number(p.stock) < 15
                            ? 'badge-amber'
                            : 'badge-green'
                        }`}
                      >
                        {p.stock} {p.unit}
                      </span>
                    </td>
                    <td>
                      <strong>{fmtUsd(p.priceUsd)}</strong>
                      <div style={{ fontSize: 11, color: '#059669' }}>
                        {fmtBs(p.priceUsd * bcvRate)}
                      </div>
                    </td>
                    {isManager && (
                      <td>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            className="btn btn-outline btn-sm"
                            title="Reponer +10 al stock"
                            onClick={() => handleQuickRestock(p, 10)}
                          >
                            <PackagePlus size={12} color="#059669" /> +10
                          </button>
                          <button
                            className="btn btn-outline btn-sm"
                            title="Editar precio, código o stock"
                            onClick={() => setEditProd({ ...p })}
                          >
                            <Edit3 size={12} />
                          </button>
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => handleDeleteProduct(p.id)}
                          >
                            <Trash2 size={12} color="#e11d48" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Clientes */}
        <div className="card">
          <div className="card-title">
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} /> Clientes Fiscales ({customers.length})
            </span>
          </div>
          <form onSubmit={handleAddCustomer} style={{ marginBottom: 14 }}>
            <div className="grid-2">
              <div className="field">
                <label>Tipo ID</label>
                <select
                  className="select"
                  value={custForm.docType}
                  onChange={(e) =>
                    setCustForm({ ...custForm, docType: e.target.value })
                  }
                >
                  <option value="RIF">RIF</option>
                  <option value="CEDULA">Cédula</option>
                  <option value="PASAPORTE">Pasaporte</option>
                </select>
              </div>
              <div className="field">
                <label>Número RIF / Cédula</label>
                <input
                  className="input"
                  required
                  placeholder="J-12345678-9"
                  value={custForm.docNumber}
                  onChange={(e) =>
                    setCustForm({ ...custForm, docNumber: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="field">
              <label>Nombre / Razón Social</label>
              <input
                className="input"
                required
                value={custForm.name}
                onChange={(e) => setCustForm({ ...custForm, name: e.target.value })}
              />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>WhatsApp</label>
                <input
                  className="input"
                  placeholder="58412..."
                  value={custForm.phone}
                  onChange={(e) =>
                    setCustForm({ ...custForm, phone: e.target.value })
                  }
                />
              </div>
              <div className="field">
                <label>Correo</label>
                <input
                  className="input"
                  type="email"
                  value={custForm.email}
                  onChange={(e) =>
                    setCustForm({ ...custForm, email: e.target.value })
                  }
                />
              </div>
            </div>
            <button className="btn btn-emerald btn-sm">
              <Plus size={14} /> Guardar Cliente
            </button>
          </form>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>ID Fiscal</th>
                  <th>Contacto</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.name}</strong>
                      <div style={{ fontSize: 11, color: '#64748b' }}>{c.address}</div>
                    </td>
                    <td>
                      {c.docType}: <strong>{c.docNumber}</strong>
                    </td>
                    <td style={{ fontSize: 11.5 }}>
                      <div>{c.phone}</div>
                      <div style={{ color: '#64748b' }}>{c.email}</div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => setEditCust({ ...c })}
                        >
                          <Edit3 size={12} />
                        </button>
                        {isManager && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => handleDeleteCustomer(c.id)}
                          >
                            <Trash2 size={12} color="#e11d48" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Modal Editar Producto */}
      {editProd && (
        <div className="modal-backdrop" onClick={() => setEditProd(null)}>
          <div
            className="modal-box"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>Editar Producto e Inventario</strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setEditProd(null)}
              >
                <X size={14} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleSaveEditProduct}>
              <div className="grid-2">
                <div className="field">
                  <label>Código Barras / SKU</label>
                  <input
                    className="input"
                    required
                    value={editProd.code}
                    onChange={(e) =>
                      setEditProd({ ...editProd, code: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Categoría</label>
                  <input
                    className="input"
                    value={editProd.category}
                    onChange={(e) =>
                      setEditProd({ ...editProd, category: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="field">
                <label>Nombre del Producto</label>
                <input
                  className="input"
                  required
                  value={editProd.name}
                  onChange={(e) =>
                    setEditProd({ ...editProd, name: e.target.value })
                  }
                />
              </div>
              <div className="grid-3">
                <div className="field">
                  <label>Precio USD</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={editProd.priceUsd}
                    onChange={(e) =>
                      setEditProd({ ...editProd, priceUsd: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Stock Disponible</label>
                  <input
                    className="input"
                    type="number"
                    step="0.1"
                    min="0"
                    required
                    value={editProd.stock}
                    onChange={(e) =>
                      setEditProd({ ...editProd, stock: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Alícuota IVA</label>
                  <select
                    className="select"
                    value={editProd.ivaRate}
                    onChange={(e) =>
                      setEditProd({ ...editProd, ivaRate: Number(e.target.value) })
                    }
                  >
                    <option value={16}>16%</option>
                    <option value={8}>8%</option>
                    <option value={0}>Exento (E)</option>
                  </select>
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Unidad</label>
                  <select
                    className="select"
                    value={editProd.unit}
                    onChange={(e) =>
                      setEditProd({ ...editProd, unit: e.target.value })
                    }
                  >
                    <option value="UND">UND</option>
                    <option value="KG">KG</option>
                    <option value="BLT">BLT</option>
                    <option value="CJA">CJA</option>
                    <option value="SRV">SRV</option>
                  </select>
                </div>
                <div className="field">
                  <label>Canal de Venta</label>
                  <select
                    className="select"
                    value={editProd.channel || 'BOTH'}
                    onChange={(e) =>
                      setEditProd({ ...editProd, channel: e.target.value })
                    }
                  >
                    <option value="BOTH">Caja POS + Tienda Online</option>
                    <option value="POS">Solo Caja POS</option>
                    <option value="ONLINE">Solo Tienda Online</option>
                  </select>
                </div>
              </div>
              <button className="btn btn-primary" style={{ width: '100%' }}>
                Guardar Cambios
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Editar Cliente */}
      {editCust && (
        <div className="modal-backdrop" onClick={() => setEditCust(null)}>
          <div
            className="modal-box"
            style={{ maxWidth: 480 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>Editar Cliente Fiscal</strong>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setEditCust(null)}
              >
                <X size={14} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleSaveEditCustomer}>
              <div className="grid-2">
                <div className="field">
                  <label>Tipo ID</label>
                  <select
                    className="select"
                    value={editCust.docType}
                    onChange={(e) =>
                      setEditCust({ ...editCust, docType: e.target.value })
                    }
                  >
                    <option value="RIF">RIF</option>
                    <option value="CEDULA">Cédula</option>
                    <option value="PASAPORTE">Pasaporte</option>
                  </select>
                </div>
                <div className="field">
                  <label>N° RIF / Cédula</label>
                  <input
                    className="input"
                    required
                    value={editCust.docNumber}
                    onChange={(e) =>
                      setEditCust({ ...editCust, docNumber: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="field">
                <label>Nombre / Razón Social</label>
                <input
                  className="input"
                  required
                  value={editCust.name}
                  onChange={(e) =>
                    setEditCust({ ...editCust, name: e.target.value })
                  }
                />
              </div>
              <div className="field">
                <label>Dirección</label>
                <input
                  className="input"
                  value={editCust.address || ''}
                  onChange={(e) =>
                    setEditCust({ ...editCust, address: e.target.value })
                  }
                />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Teléfono / WhatsApp</label>
                  <input
                    className="input"
                    value={editCust.phone || ''}
                    onChange={(e) =>
                      setEditCust({ ...editCust, phone: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label>Correo</label>
                  <input
                    className="input"
                    value={editCust.email || ''}
                    onChange={(e) =>
                      setEditCust({ ...editCust, email: e.target.value })
                    }
                  />
                </div>
              </div>
              <button className="btn btn-primary" style={{ width: '100%' }}>
                Actualizar Cliente
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
