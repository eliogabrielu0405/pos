# FacturaVE Cloud SaaS — POS, E-commerce y Facturación Digital (PA SNAT/2026/00093)

Plataforma SaaS Multi-Tenant lista para operar en Venezuela bajo la **Providencia Administrativa SNAT/2026/00093** (vigencia plena: 19 de abril de 2027).

## Características Principales
- **Arquitectura SaaS Multi-Tenant con Suscripciones:** Consola de Super Admin (dueño del SaaS) con métricas MRR/ARR, control de planes, paquetes de Números de Control, suspensión/activación y backup descargable de base de datos.
- **Doble Motor de Base de Datos (Cloud + Local):**
  - **En AWS Amplify (Producción):** **Amazon DynamoDB** (`server/dynamoStore.js`) en arquitectura *Single-Table* particionada (`pk` / `sk`) con sincronización diferencial (*Smart Diff BatchWrite*) diseñada para entrar 100% gratis en la capa **AWS Always Free Tier (25 GB + 5 RCU / 5 WCU)**.
  - **En Desarrollo Local:** **SQLite 3 Transaccional (`node:sqlite` WAL ACID)** en `server/data/facturave.sqlite`.
- **Pasarelas de Cobro Automático + Webhooks:** Stripe Checkout, PayPal Orders v2 y Binance Pay Merchant (USDT), más canal manual para Pago Móvil / Zelle.
- **Caja Rápida Supermercado (POS) + Balanzas EAN-13:** Escáner de código de barras, decodificación automática de etiquetas de balanza (`20PPPPPWWWWWC`), pagos mixtos bimoneda, cálculo de IVA (16%, 8%, Exento `E`), IGTF (3%), calculadora de vuelto y tickets térmicos 80mm/58mm con QR fiscal.
- **Tienda Online Pública Bimoneda:** Enlace público por comercio (`/?tienda=<slug>`) para pedidos multi-producto sin requerir inicio de sesión.
- **Libros Contables SENIAT:** Libro de Ventas y Libro de Compras mensuales exportables a Excel/CSV con conciliación automática de Débito vs. Crédito Fiscal y emisión en 1 clic de Comprobantes de Retención de IVA (`AAAAMMSSSSSSSS`).
- **PWA Instalable + Caché Offline + Módulo de Contingencia (Art. 7).**

## Despliegue en AWS Amplify + Amazon DynamoDB (100% Gratis en AWS)

1. **Conectar GitHub en AWS Amplify:**
   - Entra a **AWS Amplify Console** → **Create new app** → elige **GitHub** → selecciona el repositorio `eliogabrielu0405/pos` y la rama `main`.
   - Amplify detectará automáticamente `amplify.yml` y `deploy-manifest.json`.
2. **Dar permiso a DynamoDB (IAM Compute Role — Recomendado sin llaves):**
   - En AWS IAM crea un rol para **Amplify** (trusted entity `amplify.amazonaws.com` / `lambda.amazonaws.com`) con la política `AmazonDynamoDBFullAccess` y asígnalo en **Amplify → App settings → IAM roles → Compute role** *(o alternativamente pasa `DYNAMODB_ACCESS_KEY_ID` y `DYNAMODB_SECRET_ACCESS_KEY` en variables de entorno)*.
3. **Configurar Variables de Entorno en Amplify Console (`App settings → Environment variables`):**
   - `DYNAMODB_TABLE` = `FacturaVE_SaaS`
   - `DYNAMODB_REGION` = `us-east-1` *(o la región de tu app Amplify)*
   - `FACTURAVE_SECRET` = *(una frase secreta larga para firmar sesiones)*
   - Al arrancar por primera vez, el backend creará automáticamente la tabla `FacturaVE_SaaS` (`pk` String, `sk` String, `PROVISIONED` 5 RCU / 5 WCU gratis) y sembrará la configuración inicial.

## Ejecución Local
```powershell
npm.cmd install
npm.cmd run build
npm.cmd start
```
Abre **http://localhost:4000** (`admin@facturave.com` / `admin123`).
