import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './auth.js';
import { getDefaultGatewaysConfig } from './gateways.js';
import {
  getDynamoConfig,
  readAllFromDynamoDb,
  persistDiffToDynamoDb,
  getDynamoEngineMetrics,
} from './dynamoStore.js';

const require = createRequire(import.meta.url);
let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  DatabaseSync = null;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_AWS_LAMBDA = Boolean(
  process.env.AWS_EXECUTION_ENV || process.env.LAMBDA_TASK_ROOT
);
const DATA_DIR = IS_AWS_LAMBDA
  ? path.join('/tmp', 'facturave-data')
  : path.join(__dirname, 'data');
const LEGACY_JSON_PATH = path.join(DATA_DIR, 'db.json');
const SQLITE_PATH = path.join(DATA_DIR, 'facturave.sqlite');

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

export function slugify(text) {
  return String(text || 'tienda')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function daysFromNow(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

export function getDefaultEmailConfig() {
  return {
    provider: 'sandbox_outbox', // 'sandbox_outbox' | 'resend' | 'webhook'
    fromName: 'FacturaVE Cloud SaaS',
    fromEmail: 'facturacion@facturave.cloud',
    resendApiKey: '',
    webhookUrl: '',
  };
}

export function getDefaultPlans() {
  return [
    {
      id: 'plan_trial',
      name: 'Prueba Gratis (14 Días)',
      priceUsd: 0,
      annualPriceUsd: 0,
      docsLimit: 50,
      maxBranches: 1,
      maxUsers: 2,
      includedControlNumbers: 50,
      badge: 'Trial',
      description: 'Ideal para probar POS y Facturación Digital en Sandbox.',
      features: [
        '1 Caja / Serie · Hasta 2 usuarios',
        'Hasta 50 documentos',
        'POS + Tienda Online en Sandbox',
      ],
      isPublic: true,
    },
    {
      id: 'plan_emprendedor',
      name: 'Plan Emprendedor',
      priceUsd: 19.99,
      annualPriceUsd: 199.0,
      docsLimit: 400,
      maxBranches: 1,
      maxUsers: 2,
      includedControlNumbers: 400,
      badge: 'Inicial',
      description: 'Para pequeños comercios, cafeterías, tiendas online o formales.',
      features: [
        '1 Sucursal / Serie · 2 usuarios (Gerente + Cajero)',
        '400 documentos fiscales / mes',
        'Caja Rápida POS + Tienda Online Pública',
        'Libros de Ventas y Compras SENIAT',
      ],
      isPublic: true,
    },
    {
      id: 'plan_pyme',
      name: 'Plan PyME Comercial',
      priceUsd: 49.0,
      annualPriceUsd: 490.0,
      docsLimit: 2500,
      maxBranches: 3,
      maxUsers: 6,
      includedControlNumbers: 1500,
      badge: 'Más Popular',
      description: 'Para abastos, tiendas retail, e-commerce activo y distribuidoras.',
      features: [
        'Hasta 3 Cajas / Series · 6 usuarios cajeros',
        '2.500 documentos fiscales / mes',
        'Guías + Retenciones + Libros IVA SENIAT',
        'Conector API Imprenta Digital Producción',
      ],
      isPublic: true,
    },
    {
      id: 'plan_corporativo',
      name: 'Plan Supermercado / Corporativo',
      priceUsd: 99.0,
      annualPriceUsd: 990.0,
      docsLimit: 15000,
      maxBranches: 25,
      maxUsers: 30,
      includedControlNumbers: 5000,
      badge: 'Alto Volumen',
      description: 'Para supermercados multicaja, cadenas y mayoristas de alto tráfico.',
      features: [
        'Hasta 25 Cajas / Series · 30 cajeros por turno',
        '15.000 documentos fiscales / mes',
        'Lectura de Balanzas EAN-13 + Todos los módulos PA 00093',
        'Corte X/Z diario por cajero y soporte VIP',
      ],
      isPublic: true,
    },
  ];
}

export function getDefaultControlPackages() {
  return [
    { id: 'pkg_500', name: 'Lote 500 Números de Control', quantity: 500, priceUsd: 8.0, costUsd: 3.5 },
    { id: 'pkg_2000', name: 'Lote 2.000 Números de Control', quantity: 2000, priceUsd: 25.0, costUsd: 11.0 },
    { id: 'pkg_5000', name: 'Lote 5.000 Números de Control', quantity: 5000, priceUsd: 55.0, costUsd: 24.0 },
    { id: 'pkg_10000', name: 'Lote 10.000 Números de Control', quantity: 10000, priceUsd: 95.0, costUsd: 40.0 },
  ];
}

export function getDefaultSaasConfig() {
  return {
    platformName: 'FacturaVE Cloud SaaS',
    ownerName: 'Administración Central SaaS',
    supportWhatsApp: '584120000000',
    supportEmail: 'soporte@facturave.cloud',
    paymentInstructions: {
      pagoMovil: 'Banco de Venezuela (0102) · RIF: J-50123456-0 · Tel: 0412-0000000',
      zelle: 'pagos@facturave.cloud (Titular: FacturaVE Tech LLC)',
      binancePay: 'Binance Pay / USDT TRC20: pagos@facturave.cloud',
      transferenciaBs: 'Banesco Cta. Corriente: 0134-0000-00-0000000000',
    },
    gateways: getDefaultGatewaysConfig(),
    emailConfig: getDefaultEmailConfig(),
  };
}

function buildDefaultSubscriptionForTenant(tenant, index = 0) {
  if (tenant.businessType === 'SUPERMERCADO') {
    return {
      planId: 'plan_corporativo',
      planName: 'Plan Supermercado / Corporativo',
      status: 'ACTIVE',
      billingCycle: 'MONTHLY',
      priceUsd: 99.0,
      currentPeriodStart: daysFromNow(-12),
      currentPeriodEnd: daysFromNow(18),
      docsUsedThisPeriod: 18,
      docsLimit: 15000,
      maxBranches: 25,
      maxUsers: 30,
      controlNumbersBalance: 4820,
    };
  }
  if (tenant.businessType === 'ECOMMERCE') {
    return {
      planId: 'plan_pyme',
      planName: 'Plan PyME Comercial',
      status: 'ACTIVE',
      billingCycle: 'MONTHLY',
      priceUsd: 49.0,
      currentPeriodStart: daysFromNow(-20),
      currentPeriodEnd: daysFromNow(10),
      docsUsedThisPeriod: 42,
      docsLimit: 2500,
      maxBranches: 3,
      maxUsers: 6,
      controlNumbersBalance: 1410,
    };
  }
  if (tenant.businessType === 'DISTRIBUIDORA') {
    return {
      planId: 'plan_pyme',
      planName: 'Plan PyME Comercial',
      status: 'PAST_DUE',
      billingCycle: 'MONTHLY',
      priceUsd: 49.0,
      currentPeriodStart: daysFromNow(-28),
      currentPeriodEnd: daysFromNow(2),
      docsUsedThisPeriod: 115,
      docsLimit: 2500,
      maxBranches: 3,
      maxUsers: 6,
      controlNumbersBalance: 320,
    };
  }
  return {
    planId: index === 3 ? 'plan_emprendedor' : 'plan_trial',
    planName: index === 3 ? 'Plan Emprendedor' : 'Prueba Gratis (14 Días)',
    status: 'ACTIVE',
    billingCycle: 'MONTHLY',
    priceUsd: index === 3 ? 19.99 : 0,
    currentPeriodStart: daysFromNow(-5),
    currentPeriodEnd: daysFromNow(25),
    docsUsedThisPeriod: 7,
    docsLimit: index === 3 ? 400 : 50,
    maxBranches: 1,
    maxUsers: 2,
    controlNumbersBalance: index === 3 ? 385 : 50,
  };
}

function normalizeBranchCounters(br) {
  return {
    ...br,
    nextDocSeq: Number(br.nextDocSeq || 1),
    nextCreditNoteSeq: Number(br.nextCreditNoteSeq || 1),
    nextDebitNoteSeq: Number(br.nextDebitNoteSeq || 1),
    nextGuideSeq: Number(br.nextGuideSeq || 1),
    openingFundUsd: Number(br.openingFundUsd ?? 50),
  };
}

function createSeedData() {
  const superId = 'ten_supermercado';
  const onlineId = 'ten_ecommerce';
  const distId = 'ten_distribuidora';
  const formalId = 'ten_formal';

  const tenants = [
    {
      id: superId,
      slug: 'supermercados-el-llano',
      name: 'Supermercado El Llano, C.A.',
      tradeName: 'Supermercados El Llano',
      rif: 'J-40582910-4',
      fiscalAddress: 'Av. Bolívar Norte, CC El Llano, Local 1-A, Valencia, Edo. Carabobo',
      phone: '+58 412-5551234',
      email: 'admin@superelllano.com.ve',
      taxCondition: 'ESPECIAL',
      businessType: 'SUPERMERCADO',
      defaultMode: 'POS_CAJA',
      igtfEnabled: true,
      storePaymentInfo: 'Pago Móvil BDV 0102 · RIF J-40582910-4 · Tel 0412-5551234 | Zelle: pagos@superelllano.com.ve',
      branches: [
        normalizeBranchCounters({ id: 'br_1', name: 'Caja 1 — Sede Principal', series: 'Serie A', nextDocSeq: 1042 }),
        normalizeBranchCounters({ id: 'br_2', name: 'Caja 2 — Rápida (10 ítems)', series: 'Serie B', nextDocSeq: 305 }),
      ],
      nextControlSeq: 1001,
      nextRetentionSeq: 15,
      printerConfig: {
        provider: 'sandbox',
        environment: 'sandbox',
        apiKey: '',
        endpointUrl: '',
        printerName: 'Imprenta Digital Sandbox Venezuela, C.A.',
        printerRif: 'J-50009320-1',
        controlRangeFrom: '00-00000001',
        controlRangeTo: '00-00050000',
      },
    },
    {
      id: onlineId,
      slug: 'techstore-ve',
      name: 'TechStore VE Online, C.A.',
      tradeName: 'TechStore VE',
      rif: 'J-50192837-6',
      fiscalAddress: 'Av. Francisco de Miranda, Torre Empresarial, Piso 4, Chacao, Caracas',
      phone: '+58 414-8889900',
      email: 'ventas@techstoreve.com',
      taxCondition: 'ORDINARIO',
      businessType: 'ECOMMERCE',
      defaultMode: 'ONLINE',
      igtfEnabled: true,
      storePaymentInfo: 'Zelle: ventas@techstoreve.com | Pago Móvil Banesco 0134 · J-50192837-6 · 0414-8889900',
      branches: [
        normalizeBranchCounters({ id: 'br_web1', name: 'Tienda Online Nacional', series: 'Serie WEB', nextDocSeq: 512 }),
        normalizeBranchCounters({ id: 'br_pick', name: 'Showroom / Pickup Caracas', series: 'Serie CCS', nextDocSeq: 88 }),
      ],
      nextControlSeq: 5001,
      nextRetentionSeq: 1,
      printerConfig: {
        provider: 'sandbox',
        environment: 'sandbox',
        apiKey: '',
        endpointUrl: '',
        printerName: 'Imprenta Digital Sandbox Venezuela, C.A.',
        printerRif: 'J-50009320-1',
        controlRangeFrom: '00-00005000',
        controlRangeTo: '00-00020000',
      },
    },
    {
      id: distId,
      slug: 'distriandes-mayorista',
      name: 'Distribuidora Los Andes, C.A.',
      tradeName: 'DistriAndes Mayorista',
      rif: 'J-30918273-1',
      fiscalAddress: 'Zona Industrial Castillito, Galpón 14, San Diego, Edo. Carabobo',
      phone: '+58 424-3334455',
      email: 'despachos@distriandes.com.ve',
      taxCondition: 'ESPECIAL',
      businessType: 'DISTRIBUIDORA',
      defaultMode: 'POS_CAJA',
      igtfEnabled: true,
      storePaymentInfo: 'Transferencia / Pago Móvil Mercantil 0105 · J-30918273-1 · 0424-3334455',
      branches: [
        normalizeBranchCounters({ id: 'br_d1', name: 'Galpón Principal — Despachos', series: 'Serie DIST', nextDocSeq: 220 }),
      ],
      nextControlSeq: 8001,
      nextRetentionSeq: 42,
      printerConfig: {
        provider: 'sandbox',
        environment: 'sandbox',
        apiKey: '',
        endpointUrl: '',
        printerName: 'Imprenta Digital Sandbox Venezuela, C.A.',
        printerRif: 'J-50009320-1',
        controlRangeFrom: '00-00008000',
        controlRangeTo: '00-00030000',
      },
    },
    {
      id: formalId,
      slug: 'cafe-caracas',
      name: 'Bodegón & Café Caracas, F.P.',
      tradeName: 'Café Caracas',
      rif: 'V-19482716-3',
      fiscalAddress: 'Calle El Recreo, Sabana Grande, Local 4, Caracas',
      phone: '+58 416-7772211',
      email: 'hola@cafecaracas.ve',
      taxCondition: 'FORMAL',
      businessType: 'SERVICIOS',
      defaultMode: 'POS_CAJA',
      igtfEnabled: false,
      storePaymentInfo: 'Pago Móvil Provincial 0108 · V-19482716-3 · 0416-7772211',
      branches: [
        normalizeBranchCounters({ id: 'br_f1', name: 'Barra Principal', series: 'Serie F1', nextDocSeq: 74 }),
      ],
      nextControlSeq: 201,
      nextRetentionSeq: 1,
      printerConfig: {
        provider: 'sandbox',
        environment: 'sandbox',
        apiKey: '',
        endpointUrl: '',
        printerName: 'Imprenta Digital Sandbox Venezuela, C.A.',
        printerRif: 'J-50009320-1',
        controlRangeFrom: '00-00000200',
        controlRangeTo: '00-00005000',
      },
    },
  ].map((t, i) => ({
    ...t,
    createdAt: daysFromNow(-30 + i * 5),
    subscription: buildDefaultSubscriptionForTenant(t, i),
  }));

  return {
    saasConfig: getDefaultSaasConfig(),
    plans: getDefaultPlans(),
    controlPackages: getDefaultControlPackages(),
    users: [
      {
        id: 'usr_superadmin',
        email: 'admin@facturave.com',
        name: 'Dueño SaaS (Super Admin)',
        role: 'SUPER_ADMIN',
        tenantId: null,
        active: true,
        passwordHash: hashPassword('admin123'),
      },
      {
        id: 'usr_super',
        email: 'admin@superelllano.com.ve',
        name: 'Gerente Supermercado El Llano',
        role: 'TENANT_ADMIN',
        tenantId: superId,
        assignedBranchId: null,
        canIssueCreditNotes: true,
        active: true,
        passwordHash: hashPassword('123456'),
      },
      {
        id: 'usr_cajero1',
        email: 'caja1@superelllano.com.ve',
        name: 'Laura Rivas (Cajera Turno Mañana)',
        role: 'CASHIER',
        tenantId: superId,
        assignedBranchId: 'br_1',
        canIssueCreditNotes: false,
        active: true,
        passwordHash: hashPassword('123456'),
      },
      {
        id: 'usr_online',
        email: 'ventas@techstoreve.com',
        name: 'Gerente TechStore VE',
        role: 'TENANT_ADMIN',
        tenantId: onlineId,
        assignedBranchId: null,
        canIssueCreditNotes: true,
        active: true,
        passwordHash: hashPassword('123456'),
      },
      {
        id: 'usr_dist',
        email: 'despachos@distriandes.com.ve',
        name: 'Gerente DistriAndes',
        role: 'TENANT_ADMIN',
        tenantId: distId,
        assignedBranchId: null,
        canIssueCreditNotes: true,
        active: true,
        passwordHash: hashPassword('123456'),
      },
      {
        id: 'usr_formal',
        email: 'hola@cafecaracas.ve',
        name: 'Gerente Café Caracas',
        role: 'TENANT_ADMIN',
        tenantId: formalId,
        assignedBranchId: null,
        canIssueCreditNotes: true,
        active: true,
        passwordHash: hashPassword('123456'),
      },
    ],
    tenants,
    billingTransactions: [
      {
        id: 'trx_seed_1',
        tenantId: superId,
        tenantName: 'Supermercado El Llano, C.A.',
        type: 'SUBSCRIPTION_RENEWAL',
        description: 'Mensualidad Plan Supermercado / Corporativo',
        planId: 'plan_corporativo',
        packageId: null,
        amountUsd: 99.0,
        costUsd: 0,
        paymentMethod: 'ZELLE',
        reference: 'ZEL-9920184',
        status: 'APPROVED',
        createdAt: daysFromNow(-12),
        resolvedAt: daysFromNow(-12),
      },
      {
        id: 'trx_seed_2',
        tenantId: onlineId,
        tenantName: 'TechStore VE Online, C.A.',
        type: 'CONTROL_PACKAGE',
        description: 'Lote 2.000 Números de Control',
        planId: null,
        packageId: 'pkg_2000',
        controlQuantity: 2000,
        amountUsd: 25.0,
        costUsd: 11.0,
        paymentMethod: 'PAGO_MOVIL',
        reference: 'PM-773190',
        status: 'APPROVED',
        createdAt: daysFromNow(-6),
        resolvedAt: daysFromNow(-6),
      },
      {
        id: 'trx_seed_3',
        tenantId: distId,
        tenantName: 'Distribuidora Los Andes, C.A.',
        type: 'SUBSCRIPTION_RENEWAL',
        description: 'Renovación Mensual Plan PyME Comercial',
        planId: 'plan_pyme',
        packageId: null,
        amountUsd: 49.0,
        costUsd: 0,
        paymentMethod: 'ZELLE',
        reference: 'ZEL-5519283',
        status: 'PENDING',
        createdAt: daysFromNow(-1),
        resolvedAt: null,
      },
    ],
    products: [
      { id: 'p_1', tenantId: superId, code: '759100100001', plu: '00001', name: 'Harina de Maíz Precocida 1Kg', category: 'Víveres', unit: 'UND', priceUsd: 1.35, ivaRate: 0, stock: 240, channel: 'BOTH' },
      { id: 'p_2', tenantId: superId, code: '759100100002', plu: '00002', name: 'Arroz Blanco Tipo I 1Kg', category: 'Víveres', unit: 'UND', priceUsd: 1.45, ivaRate: 0, stock: 180, channel: 'BOTH' },
      { id: 'p_3', tenantId: superId, code: '759100100003', plu: '00003', name: 'Aceite Vegetal 1L', category: 'Víveres', unit: 'UND', priceUsd: 2.8, ivaRate: 0, stock: 95, channel: 'BOTH' },
      { id: 'p_4', tenantId: superId, code: '759100200010', plu: '00010', name: 'Refresco Cola 2L', category: 'Bebidas', unit: 'UND', priceUsd: 2.1, ivaRate: 16, stock: 120, channel: 'BOTH' },
      { id: 'p_5', tenantId: superId, code: '759100200011', plu: '00011', name: 'Detergente en Polvo 1Kg', category: 'Limpieza', unit: 'UND', priceUsd: 3.5, ivaRate: 16, stock: 75, channel: 'BOTH' },
      { id: 'p_6', tenantId: superId, code: '759100300020', plu: '00020', name: 'Queso Blanco Duro (por Kg)', category: 'Charcutería', unit: 'KG', priceUsd: 6.4, ivaRate: 0, stock: 42, channel: 'POS' },
      { id: 'p_7', tenantId: superId, code: '759100300021', plu: '00021', name: 'Carne Molida de Primera (por Kg)', category: 'Carnicería', unit: 'KG', priceUsd: 7.9, ivaRate: 8, stock: 38, channel: 'POS' },
      { id: 'p_8', tenantId: superId, code: '759100400030', plu: '00030', name: 'Galletas de Chocolate Pack x6', category: 'Snacks', unit: 'UND', priceUsd: 2.4, ivaRate: 16, stock: 110, channel: 'BOTH' },

      { id: 'p_10', tenantId: onlineId, code: 'TECH-SSD-1TB', name: 'SSD NVMe M.2 1TB Gen4', category: 'Almacenamiento', unit: 'UND', priceUsd: 68.0, ivaRate: 16, stock: 25, channel: 'ONLINE' },
      { id: 'p_11', tenantId: onlineId, code: 'TECH-AUD-BT', name: 'Audífonos Inalámbricos ANC Pro', category: 'Audio', unit: 'UND', priceUsd: 45.0, ivaRate: 16, stock: 40, channel: 'BOTH' },
      { id: 'p_12', tenantId: onlineId, code: 'TECH-IMP-80', name: 'Impresora Térmica 80mm USB/Bluetooth', category: 'POS Hardware', unit: 'UND', priceUsd: 72.0, ivaRate: 16, stock: 18, channel: 'BOTH' },
      { id: 'p_13', tenantId: onlineId, code: 'TECH-SCAN-2D', name: 'Lector Código de Barras 2D USB', category: 'POS Hardware', unit: 'UND', priceUsd: 34.0, ivaRate: 16, stock: 30, channel: 'ONLINE' },
      { id: 'p_14', tenantId: onlineId, code: 'TECH-ENV-NAC', name: 'Envío Express Asegurado Nacional', category: 'Logística', unit: 'SRV', priceUsd: 6.5, ivaRate: 16, stock: 999, channel: 'ONLINE' },

      { id: 'p_20', tenantId: distId, code: 'DIST-BULTO-HAR', name: 'Bulto Harina de Maíz (20 x 1Kg)', category: 'Mayorista', unit: 'BLT', priceUsd: 24.5, ivaRate: 0, stock: 150, channel: 'BOTH' },
      { id: 'p_21', tenantId: distId, code: 'DIST-CAJA-ACE', name: 'Caja Aceite Vegetal (12 x 1L)', category: 'Mayorista', unit: 'CJA', priceUsd: 31.0, ivaRate: 0, stock: 90, channel: 'BOTH' },
      { id: 'p_22', tenantId: distId, code: 'DIST-CAJA-REF', name: 'Caja Refresco Surtido (12 x 2L)', category: 'Bebidas Mayor', unit: 'CJA', priceUsd: 21.0, ivaRate: 16, stock: 80, channel: 'BOTH' },

      { id: 'p_30', tenantId: formalId, code: 'CAF-CAP-01', name: 'Cappuccino Grande', category: 'Cafetería', unit: 'UND', priceUsd: 3.0, ivaRate: 0, stock: 500, channel: 'POS' },
      { id: 'p_31', tenantId: formalId, code: 'CAF-CRO-02', name: 'Croissant de Jamón y Queso', category: 'Panadería', unit: 'UND', priceUsd: 3.5, ivaRate: 0, stock: 100, channel: 'BOTH' },
    ],
    customers: [
      { id: 'c_1', tenantId: superId, docType: 'CEDULA', docNumber: 'V-18456789', name: 'María Fernanda Pérez', address: 'Urb. El Viñedo, Valencia', phone: '584121234567', email: 'maria.perez@gmail.com' },
      { id: 'c_2', tenantId: superId, docType: 'RIF', docNumber: 'J-40112233-5', name: 'Inversiones Valencia 2026, C.A.', address: 'Av. Bolívar, Torre Banaven, Valencia', phone: '584149876543', email: 'compras@invvalencia.com' },
      { id: 'c_3', tenantId: onlineId, docType: 'CEDULA', docNumber: 'V-24891234', name: 'Carlos Eduardo Mendoza', address: 'Los Palos Grandes, Caracas', phone: '584241112233', email: 'carlos.mendoza@outlook.com' },
      { id: 'c_4', tenantId: distId, docType: 'RIF', docNumber: 'J-31556677-8', name: 'Abastos La Esquina, C.A.', address: 'Av. Lara, Barquisimeto', phone: '584125556677', email: 'abastos@laesquina.ve' },
      { id: 'c_5', tenantId: formalId, docType: 'CEDULA', docNumber: 'V-15223344', name: 'Andrea Gómez', address: 'Sabana Grande, Caracas', phone: '584162223344', email: 'andrea@correo.com' },
    ],
    onlineOrders: [
      {
        id: 'ord_101',
        tenantId: onlineId,
        orderNumber: 'WEB-2026-0891',
        createdAt: new Date(Date.now() - 3600 * 1000 * 2).toISOString(),
        status: 'PENDIENTE_FACTURAR',
        deliveryMethod: 'MRW / Zoom Nacional',
        buyer: {
          docType: 'CEDULA',
          docNumber: 'V-24891234',
          name: 'Carlos Eduardo Mendoza',
          address: 'Los Palos Grandes, 3ra Transversal, Caracas',
          phone: '584241112233',
          email: 'carlos.mendoza@outlook.com',
        },
        items: [
          { productId: 'p_12', code: 'TECH-IMP-80', name: 'Impresora Térmica 80mm USB/Bluetooth', unit: 'UND', quantity: 1, unitPriceUsd: 72.0, ivaRate: 16 },
          { productId: 'p_14', code: 'TECH-ENV-NAC', name: 'Envío Express Asegurado Nacional', unit: 'SRV', quantity: 1, unitPriceUsd: 6.5, ivaRate: 16 },
        ],
        paymentMethod: 'ZELLE',
        paymentReference: 'ZEL-8849201',
        invoiceId: null,
      },
      {
        id: 'ord_102',
        tenantId: superId,
        orderNumber: 'DEL-2026-0412',
        createdAt: new Date(Date.now() - 3600 * 1000 * 1).toISOString(),
        status: 'PENDIENTE_FACTURAR',
        deliveryMethod: 'Delivery Express Valencia (30 min)',
        buyer: {
          docType: 'CEDULA',
          docNumber: 'V-18456789',
          name: 'María Fernanda Pérez',
          address: 'Urb. El Viñedo, Res. Los Robles, Apto 4B',
          phone: '584121234567',
          email: 'maria.perez@gmail.com',
        },
        items: [
          { productId: 'p_1', code: '759100100001', name: 'Harina de Maíz Precocida 1Kg', unit: 'UND', quantity: 4, unitPriceUsd: 1.35, ivaRate: 0 },
          { productId: 'p_4', code: '759100200010', name: 'Refresco Cola 2L', unit: 'UND', quantity: 2, unitPriceUsd: 2.1, ivaRate: 16 },
          { productId: 'p_5', code: '759100200011', name: 'Detergente en Polvo 1Kg', unit: 'UND', quantity: 1, unitPriceUsd: 3.5, ivaRate: 16 },
        ],
        paymentMethod: 'PAGO_MOVIL',
        paymentReference: 'PM-092384',
        invoiceId: null,
      },
    ],
    documents: [],
    contingencyRecords: [],
    purchases: [],
    emailOutbox: [],
    passwordResets: [],
  };
}

function ensureSaasSchema(db) {
  let dirty = false;
  if (!db.saasConfig) {
    db.saasConfig = getDefaultSaasConfig();
    dirty = true;
  }
  if (!db.saasConfig.gateways) {
    db.saasConfig.gateways = getDefaultGatewaysConfig();
    dirty = true;
  }
  if (!db.saasConfig.emailConfig) {
    db.saasConfig.emailConfig = getDefaultEmailConfig();
    dirty = true;
  }
  if (!Array.isArray(db.plans) || db.plans.length === 0) {
    db.plans = getDefaultPlans();
    dirty = true;
  }

  const defaultPlans = getDefaultPlans();
  db.plans.forEach((p) => {
    if (!p.maxUsers) {
      const match = defaultPlans.find((dp) => dp.id === p.id);
      p.maxUsers = match?.maxUsers || 3;
      dirty = true;
    }
  });

  if (!Array.isArray(db.controlPackages) || db.controlPackages.length === 0) {
    db.controlPackages = getDefaultControlPackages();
    dirty = true;
  }
  if (!Array.isArray(db.billingTransactions)) {
    db.billingTransactions = createSeedData().billingTransactions;
    dirty = true;
  }
  if (!Array.isArray(db.purchases)) {
    db.purchases = [];
    dirty = true;
  }
  if (!Array.isArray(db.emailOutbox)) {
    db.emailOutbox = [];
    dirty = true;
  }
  if (!Array.isArray(db.passwordResets)) {
    db.passwordResets = [];
    dirty = true;
  }

  // Asegurar código PLU de 5 dígitos en productos pesables por Kg para lector de balanzas EAN-13
  if (Array.isArray(db.products)) {
    db.products.forEach((p) => {
      if (!p.plu && p.code) {
        const digits = String(p.code).replace(/\D/g, '');
        if (digits.length >= 5) {
          p.plu = digits.slice(-5);
          dirty = true;
        }
      }
    });
  }

  const usedSlugs = new Set();
  db.tenants.forEach((t, idx) => {
    if (!t.slug) {
      let baseSlug = slugify(t.tradeName || t.name);
      if (usedSlugs.has(baseSlug)) baseSlug = `${baseSlug}-${idx + 1}`;
      t.slug = baseSlug;
      dirty = true;
    }
    usedSlugs.add(t.slug);

    if (!t.storePaymentInfo) {
      t.storePaymentInfo = `Pago Móvil / Transferencia · RIF ${t.rif} · Tel ${t.phone || 'Consultar'}`;
      dirty = true;
    }

    if (Array.isArray(t.branches)) {
      t.branches = t.branches.map((br) => {
        if (
          br.nextCreditNoteSeq === undefined ||
          br.nextDebitNoteSeq === undefined ||
          br.nextGuideSeq === undefined ||
          br.openingFundUsd === undefined
        ) {
          dirty = true;
        }
        return normalizeBranchCounters(br);
      });
    }

    if (!t.subscription) {
      t.subscription = buildDefaultSubscriptionForTenant(t, idx);
      dirty = true;
    }
    if (!t.subscription.maxUsers) {
      const pl = db.plans.find((p) => p.id === t.subscription.planId);
      t.subscription.maxUsers = pl?.maxUsers || 3;
      dirty = true;
    }
    if (!t.createdAt) {
      t.createdAt = daysFromNow(-15);
      dirty = true;
    }
  });

  if (!Array.isArray(db.users) || db.users.length === 0) {
    db.users = createSeedData().users;
    dirty = true;
  } else {
    db.users.forEach((u) => {
      if (u.active === undefined) {
        u.active = true;
        dirty = true;
      }
      if (u.canIssueCreditNotes === undefined) {
        u.canIssueCreditNotes = u.role !== 'CASHIER';
        dirty = true;
      }
      if (u.assignedBranchId === undefined) {
        u.assignedBranchId = null;
        dirty = true;
      }
    });
  }

  return dirty;
}

// ============================================================================
// MOTOR TRANSACCIONAL SQLITE NATIVO (node:sqlite DatabaseSync con WAL + ACID)
// ============================================================================
let sqliteConn = null;
let dbCache = null;

const COLLECTION_TABLES = [
  { key: 'plans', table: 'plans', hasTenant: false },
  { key: 'controlPackages', table: 'control_packages', hasTenant: false },
  { key: 'tenants', table: 'tenants', hasTenant: false },
  { key: 'users', table: 'users', hasTenant: true },
  { key: 'products', table: 'products', hasTenant: true },
  { key: 'customers', table: 'customers', hasTenant: true },
  { key: 'onlineOrders', table: 'online_orders', hasTenant: true },
  { key: 'documents', table: 'documents', hasTenant: true },
  { key: 'billingTransactions', table: 'billing_transactions', hasTenant: true },
  { key: 'contingencyRecords', table: 'contingency_records', hasTenant: true },
  { key: 'purchases', table: 'purchases', hasTenant: true },
  { key: 'emailOutbox', table: 'email_outbox', hasTenant: true },
  { key: 'passwordResets', table: 'password_resets', hasTenant: false },
];

function getSqlite() {
  if (sqliteConn) return sqliteConn;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  sqliteConn = new DatabaseSync(SQLITE_PATH);
  sqliteConn.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS saas_meta (
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  for (const col of COLLECTION_TABLES) {
    sqliteConn.exec(`
      CREATE TABLE IF NOT EXISTS ${col.table} (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_${col.table}_tenant ON ${col.table}(tenant_id);
    `);
  }

  return sqliteConn;
}

function readAllFromSqlite(sql) {
  const metaRow = sql
    .prepare('SELECT data FROM saas_meta WHERE key = ?')
    .get('saasConfig');
  if (!metaRow) return null;

  const state = {
    saasConfig: JSON.parse(metaRow.data),
  };

  for (const col of COLLECTION_TABLES) {
    const rows = sql
      .prepare(`SELECT data FROM ${col.table} ORDER BY sort_order ASC`)
      .all();
    state[col.key] = rows.map((r) => JSON.parse(r.data));
  }

  return state;
}

function persistStateToSqlite(sql, state) {
  const now = new Date().toISOString();
  sql.exec('BEGIN IMMEDIATE;');
  try {
    sql
      .prepare(
        `INSERT INTO saas_meta (key, data, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
      )
      .run('saasConfig', JSON.stringify(state.saasConfig || {}), now);

    for (const col of COLLECTION_TABLES) {
      const items = Array.isArray(state[col.key]) ? state[col.key] : [];
      sql.exec(`DELETE FROM ${col.table};`);
      const insertStmt = sql.prepare(
        `INSERT INTO ${col.table} (id, tenant_id, sort_order, data) VALUES (?, ?, ?, ?)`
      );
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const rowId = item.id || `${col.table}_${i}`;
        const tenantId = col.hasTenant ? item.tenantId || null : null;
        insertStmt.run(rowId, tenantId, i, JSON.stringify(item));
      }
    }

    sql.exec('COMMIT;');
  } catch (err) {
    try {
      sql.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

let inflightHydration = null;
let lastDynamoHydrateMs = 0;
let dynamoWriteQueue = Promise.resolve();
let activeDynamoWrite = null;

export async function ensureDbReady({ forceRefresh = false } = {}) {
  const ddbCfg = getDynamoConfig();
  if (!ddbCfg.enabled) {
    return loadDb();
  }

  const cacheExpired = Date.now() - lastDynamoHydrateMs > 2500;
  if (dbCache && !forceRefresh && !cacheExpired) {
    return dbCache;
  }

  if (inflightHydration) {
    return inflightHydration;
  }

  inflightHydration = (async () => {
    // Asegurar que cualquier escritura previa en vuelo haya terminado antes de releer
    if (activeDynamoWrite) {
      await activeDynamoWrite.catch(() => {});
    }

    const remoteState = await readAllFromDynamoDb(COLLECTION_TABLES);
    if (!remoteState) {
      dbCache = createSeedData();
      ensureSaasSchema(dbCache);
      await persistDiffToDynamoDb(dbCache, COLLECTION_TABLES, {
        fullOverwrite: true,
      });
    } else {
      dbCache = remoteState;
      if (ensureSaasSchema(dbCache)) {
        await persistDiffToDynamoDb(dbCache, COLLECTION_TABLES);
      }
    }
    lastDynamoHydrateMs = Date.now();
    return dbCache;
  })();

  try {
    return await inflightHydration;
  } finally {
    inflightHydration = null;
  }
}

export async function flushPendingDbWrites() {
  if (!activeDynamoWrite) return;
  const pending = activeDynamoWrite;
  activeDynamoWrite = null;
  await pending;
}

export function loadDb() {
  if (dbCache) return dbCache;

  if (getDynamoConfig().enabled) {
    // Si alguien invoca loadDb() sincrónicamente antes del primer ensureDbReady(), inicializa memoria temporal
    dbCache = createSeedData();
    ensureSaasSchema(dbCache);
    return dbCache;
  }

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!DatabaseSync) {
    if (fs.existsSync(LEGACY_JSON_PATH)) {
      dbCache = JSON.parse(fs.readFileSync(LEGACY_JSON_PATH, 'utf8'));
    } else {
      dbCache = createSeedData();
    }
    ensureSaasSchema(dbCache);
    fs.writeFileSync(LEGACY_JSON_PATH, JSON.stringify(dbCache, null, 2));
    return dbCache;
  }

  const sql = getSqlite();

  const existingSqliteState = readAllFromSqlite(sql);
  if (existingSqliteState) {
    dbCache = existingSqliteState;
    if (ensureSaasSchema(dbCache)) {
      saveDb();
    }
    return dbCache;
  }

  // Migración automática única desde db.json legado hacia SQLite WAL si existe
  if (fs.existsSync(LEGACY_JSON_PATH)) {
    const raw = fs.readFileSync(LEGACY_JSON_PATH, 'utf8');
    dbCache = JSON.parse(raw);
    ensureSaasSchema(dbCache);
    persistStateToSqlite(sql, dbCache);
    return dbCache;
  }

  // Arranque limpio desde semilla
  dbCache = createSeedData();
  ensureSaasSchema(dbCache);
  persistStateToSqlite(sql, dbCache);
  return dbCache;
}

export function saveDb() {
  if (!dbCache) return;

  if (getDynamoConfig().enabled) {
    const writePromise = dynamoWriteQueue.then(() =>
      persistDiffToDynamoDb(dbCache, COLLECTION_TABLES)
    );
    activeDynamoWrite = writePromise;
    // Mantener viva la cola aunque falle una operación puntual, pero dejando que activeDynamoWrite rechace
    dynamoWriteQueue = writePromise.catch(() => {});
    lastDynamoHydrateMs = Date.now();
    return;
  }

  if (!DatabaseSync) {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(LEGACY_JSON_PATH, JSON.stringify(dbCache, null, 2));
    return;
  }
  const sql = getSqlite();
  persistStateToSqlite(sql, dbCache);
}

export function getDatabaseEngineStatus() {
  if (getDynamoConfig().enabled) {
    return {
      ...getDynamoEngineMetrics(),
      tablesCount: COLLECTION_TABLES.length + 1,
    };
  }
  if (!DatabaseSync) {
    const sizeBytes = fs.existsSync(LEGACY_JSON_PATH)
      ? fs.statSync(LEGACY_JSON_PATH).size
      : 0;
    return {
      engine: IS_AWS_LAMBDA
        ? 'AWS Amplify Compute (/tmp Temporal — configura DYNAMODB_TABLE)'
        : 'JSON Local Store',
      journalMode: 'json',
      acidTransactions: false,
      filePath: LEGACY_JSON_PATH,
      sizeKb: Math.round((sizeBytes / 1024) * 10) / 10,
      tablesCount: COLLECTION_TABLES.length + 1,
    };
  }
  const sql = getSqlite();
  const modeRow = sql.prepare('PRAGMA journal_mode;').get();
  const walPath = `${SQLITE_PATH}-wal`;
  const mainBytes = fs.existsSync(SQLITE_PATH) ? fs.statSync(SQLITE_PATH).size : 0;
  const walBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
  const sizeBytes = mainBytes + walBytes;
  return {
    engine: 'SQLite 3 Native (node:sqlite DatabaseSync)',
    journalMode: modeRow?.journal_mode || 'wal',
    acidTransactions: true,
    filePath: SQLITE_PATH,
    sizeKb: Math.round((sizeBytes / 1024) * 10) / 10,
    tablesCount: COLLECTION_TABLES.length + 1,
  };
}
