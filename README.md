# FacturaVE Cloud SaaS — POS, E-commerce y Facturación Digital (PA SNAT/2026/00093)

Plataforma SaaS Multi-Tenant lista para operar en Venezuela bajo la **Providencia Administrativa SNAT/2026/00093** (vigencia plena: 19 de abril de 2027).

## Características Principales
- **Arquitectura SaaS Multi-Tenant con Suscripciones:** Consola de Super Admin (dueño del SaaS) con métricas MRR/ARR, control de planes, paquetes de Números de Control, suspensión/activación y backup de base de datos.
- **Base de Datos Transaccional SQLite 3 (`node:sqlite` WAL ACID):** Persistencia transaccional nativa en `server/data/facturave.sqlite`.
- **Pasarelas de Cobro Automático + Webhooks:** Stripe Checkout, PayPal Orders v2 y Binance Pay Merchant (USDT), más canal manual para Pago Móvil / Zelle.
- **Caja Rápida Supermercado (POS) + Balanzas EAN-13:** Escáner de código de barras, decodificación automática de etiquetas de balanza (`20PPPPPWWWWWC`), pagos mixtos bimoneda, cálculo de IVA (16%, 8%, Exento `E`), IGTF (3%), calculadora de vuelto y tickets térmicos 80mm/58mm con QR fiscal.
- **Tienda Online Pública Bimoneda:** Enlace público por comercio (`/?tienda=<slug>`) para pedidos multi-producto sin requerir inicio de sesión.
- **Libros Contables SENIAT:** Libro de Ventas y Libro de Compras mensuales exportables a Excel/CSV con conciliación automática de Débito vs. Crédito Fiscal y emisión en 1 clic de Comprobantes de Retención de IVA (`AAAAMMSSSSSSSS`).
- **Roles Internos y Arqueo X/Z Diario:** Separación estricta entre Gerente (`TENANT_ADMIN`) y Cajero POS (`CASHIER` asignado por caja/serie) + Corte X/Z por fecha.
- **PWA Instalable + Caché Offline + Módulo de Contingencia (Art. 7).**

## Requisitos
- **Node.js v24+** (utiliza el motor `node:sqlite` integrado).

## Ejecución Local
```powershell
npm.cmd install
npm.cmd run build
npm.cmd start
```
Abre **http://localhost:4000**

- **Credenciales Dueño SaaS (Super Admin):** `admin@facturave.com` / `admin123`

## Despliegue en la Nube (Docker / Railway / Render / Fly.io)
El proyecto incluye `Dockerfile` basado en `node:24-alpine`. Monta un volumen persistente en `/app/server/data` para conservar la base de datos SQLite y define la variable de entorno `FACTURAVE_SECRET`.
