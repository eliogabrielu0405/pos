import './loadEnv.js';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadDb,
  saveDb,
  ensureDbReady,
  flushPendingDbWrites,
  uid,
  slugify,
  getDatabaseEngineStatus,
} from './db.js';
import {
  hashPassword,
  verifyPassword,
  signToken,
  requireAuth,
  requireSuperAdmin,
  requireTenantAccess,
  requireTenantManager,
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailures,
} from './auth.js';
import {
  createGatewayCheckoutSession,
  verifyLiveGatewayPayment,
  verifyWebhookSignature,
} from './gateways.js';
import { sendTransactionalEmail } from './mailer.js';
import {
  calculateFiscalTotals,
  generateRetentionNumber,
  getVenezuelaTimestamp,
  validateBuyerId,
  PAYMENT_METHOD_LABELS,
  round2,
} from './fiscal/pa00093.js';
import {
  getCurrentBcvRate,
  setManualBcvRate,
  syncLiveBcvRate,
} from './fiscal/bcvService.js';
import {
  PRINTER_PROVIDERS,
  stampWithDigitalPrinter,
  testPrinterConnection,
} from './fiscal/printerMiddleware.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const IS_SERVERLESS = Boolean(
  process.env.AWS_EXECUTION_ENV || process.env.LAMBDA_TASK_ROOT
);
const PORT = process.env.PORT || (IS_SERVERLESS ? 3000 : 4000);

app.use(cors());
app.use(
  express.json({
    limit: '4mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);

// Inicializar base de datos (Amazon DynamoDB en Cloud o SQLite WAL en Local) y tasa BCV
ensureDbReady().catch((err) => {
  console.error('[DB Startup Warning]', err.message);
});
syncLiveBcvRate().catch(() => {});

// Middleware de sincronización transaccional (garantiza lectura fresca y flush completo en AWS Lambda / DynamoDB)
app.use('/api', async (req, res, next) => {
  try {
    const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    await ensureDbReady({ forceRefresh: isMutation });

    const origJson = res.json.bind(res);
    res.json = (body) => {
      flushPendingDbWrites()
        .then(() => origJson(body))
        .catch((err) => {
          console.error('[DB Flush Error]', err);
          if (!res.headersSent) {
            res.status(500);
            origJson({
              error: `Error guardando en base de datos (${err.name || 'DB'}): ${err.message}`,
            });
          }
        });
      return res;
    };

    next();
  } catch (err) {
    console.error('[DB Hydration Error]', err);
    res.status(500).json({
      error: `Error conectando con la base de datos (${err.name || 'DB'}): ${err.message}`,
    });
  }
});

function formatControlNumber(seq) {
  return `00-${String(seq).padStart(8, '0')}`;
}

const DOC_PREFIX = {
  FACTURA: '',
  NOTA_CREDITO: 'NC-',
  NOTA_DEBITO: 'ND-',
  GUIA_DESPACHO: 'GD-',
};

function formatDocumentNumber(docType, series, seq) {
  const cleanSeries = String(series || 'Serie A').trim();
  const num = String(seq).padStart(8, '0');
  const prefix = DOC_PREFIX[docType] ?? '';
  return `${prefix}${cleanSeries}-${num}`;
}

function getBranchSequenceForType(branch, docType) {
  if (docType === 'NOTA_CREDITO') return Number(branch.nextCreditNoteSeq || 1);
  if (docType === 'NOTA_DEBITO') return Number(branch.nextDebitNoteSeq || 1);
  if (docType === 'GUIA_DESPACHO') return Number(branch.nextGuideSeq || 1);
  return Number(branch.nextDocSeq || 1);
}

function incrementBranchSequenceForType(branch, docType) {
  if (docType === 'NOTA_CREDITO') {
    branch.nextCreditNoteSeq = Number(branch.nextCreditNoteSeq || 1) + 1;
  } else if (docType === 'NOTA_DEBITO') {
    branch.nextDebitNoteSeq = Number(branch.nextDebitNoteSeq || 1) + 1;
  } else if (docType === 'GUIA_DESPACHO') {
    branch.nextGuideSeq = Number(branch.nextGuideSeq || 1) + 1;
  } else {
    branch.nextDocSeq = Number(branch.nextDocSeq || 1) + 1;
  }
}

function addDaysIso(fromDateOrNow, days) {
  const base =
    fromDateOrNow && new Date(fromDateOrNow) > new Date()
      ? new Date(fromDateOrNow)
      : new Date();
  base.setDate(base.getDate() + days);
  return base.toISOString();
}

function sanitizeUser(u) {
  if (!u) return null;
  const { passwordHash, ...safe } = u;
  return safe;
}

function sanitizePublicSaasConfig(saasConfig) {
  const g = saasConfig?.gateways || {};
  return {
    platformName: saasConfig?.platformName,
    ownerName: saasConfig?.ownerName,
    supportWhatsApp: saasConfig?.supportWhatsApp,
    supportEmail: saasConfig?.supportEmail,
    paymentInstructions: saasConfig?.paymentInstructions,
    gateways: {
      stripe: {
        enabled: g.stripe?.enabled !== false,
        mode: g.stripe?.mode || 'sandbox',
        label: g.stripe?.label || 'Tarjeta Visa / Mastercard (Stripe)',
      },
      paypal: {
        enabled: g.paypal?.enabled !== false,
        mode: g.paypal?.mode || 'sandbox',
        label: g.paypal?.label || 'PayPal Checkout',
      },
      binancePay: {
        enabled: g.binancePay?.enabled !== false,
        mode: g.binancePay?.mode || 'sandbox',
        label: g.binancePay?.label || 'Binance Pay (USDT)',
      },
    },
  };
}

function getTenantOr404(req, res) {
  const db = loadDb();
  const tenantId = req.params.tenantId || req.query.tenantId || req.body?.tenantId;
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant) {
    res.status(404).json({ error: 'Comercio (tenant) no encontrado.' });
    return null;
  }
  return { db, tenant };
}

function applyApprovedTransaction(db, trx) {
  if (!trx || trx.status === 'APPROVED') return null;
  trx.status = 'APPROVED';
  trx.resolvedAt = new Date().toISOString();

  const tenant = db.tenants.find((t) => t.id === trx.tenantId);
  if (tenant) {
    if (trx.type === 'CONTROL_PACKAGE') {
      const pkg = db.controlPackages.find((p) => p.id === trx.packageId);
      const qty = Number(trx.controlQuantity || pkg?.quantity || 0);
      tenant.subscription.controlNumbersBalance =
        Number(tenant.subscription.controlNumbersBalance || 0) + qty;
    } else {
      const plan = db.plans.find((p) => p.id === trx.planId);
      if (plan) {
        tenant.subscription.planId = plan.id;
        tenant.subscription.planName = plan.name;
        tenant.subscription.priceUsd = plan.priceUsd;
        tenant.subscription.docsLimit = plan.docsLimit;
        tenant.subscription.maxBranches = plan.maxBranches;
        tenant.subscription.maxUsers = plan.maxUsers || 3;
        if (Number(tenant.subscription.controlNumbersBalance || 0) < 50) {
          tenant.subscription.controlNumbersBalance =
            Number(tenant.subscription.controlNumbersBalance || 0) +
            Number(plan.includedControlNumbers || 0);
        }
      }
      const days = trx.billingCycle === 'ANNUAL' ? 365 : 30;
      tenant.subscription.status = 'ACTIVE';
      tenant.subscription.docsUsedThisPeriod = 0;
      tenant.subscription.currentPeriodStart = new Date().toISOString();
      tenant.subscription.currentPeriodEnd = addDaysIso(
        tenant.subscription.currentPeriodEnd,
        days
      );
    }
  }
  return tenant;
}

function checkSubscriptionAllowance(tenant) {
  const sub = tenant.subscription;
  if (!sub) return { allowed: true };

  if (sub.status === 'SUSPENDED') {
    return {
      allowed: false,
      code: 'SUBSCRIPTION_SUSPENDED',
      error:
        'La suscripción del comercio se encuentra SUSPENDIDA. El gerente debe renovar el plan en "Mi Suscripción".',
    };
  }

  if (sub.currentPeriodEnd && new Date(sub.currentPeriodEnd) < new Date()) {
    return {
      allowed: false,
      code: 'SUBSCRIPTION_EXPIRED',
      error:
        'El período de suscripción ha vencido. Renueva el plan en "Mi Suscripción" para continuar emitiendo.',
    };
  }

  if (
    Number.isFinite(sub.docsLimit) &&
    Number(sub.docsUsedThisPeriod || 0) >= Number(sub.docsLimit)
  ) {
    return {
      allowed: false,
      code: 'PLAN_DOCS_LIMIT_REACHED',
      error: `Se alcanzó el límite de ${sub.docsLimit} documentos mensuales del ${sub.planName}.`,
    };
  }

  if (Number(sub.controlNumbersBalance ?? 0) <= 0) {
    return {
      allowed: false,
      code: 'CONTROL_NUMBERS_DEPLETED',
      error:
        'Se agotó el saldo de Números de Control asignados. Adquiere un nuevo paquete en "Mi Suscripción".',
    };
  }

  return { allowed: true };
}

// ============================================================================
// ENDPOINTS PÚBLICOS: CATÁLOGO SAAS, TIENDA ONLINE PÚBLICA Y VERIFICADOR QR
// ============================================================================
app.get('/api/public/catalog', (_req, res) => {
  const db = loadDb();

  const tenantAdmins = db.users
    .filter((u) => u.role === 'TENANT_ADMIN' && u.active !== false)
    .slice(0, 3)
    .map((u) => {
      const t = db.tenants.find((x) => x.id === u.tenantId);
      return {
        label: `Gerente: ${t?.tradeName || u.name}`,
        email: u.email,
        role: 'TENANT_ADMIN',
        planName: t?.subscription?.planName,
        status: t?.subscription?.status,
      };
    });

  const demoCashier = db.users.find(
    (u) => u.role === 'CASHIER' && u.active !== false
  );
  const cashierAccounts = demoCashier
    ? [
        {
          label: `Cajero POS: ${demoCashier.name}`,
          email: demoCashier.email,
          role: 'CASHIER',
          planName: 'Rol Cajero (Solo Caja 1 / Sin Anulaciones)',
          status: 'CAJERO',
        },
      ]
    : [];

  res.json({
    saasConfig: sanitizePublicSaasConfig(db.saasConfig),
    plans: db.plans.filter((p) => p.isPublic !== false),
    controlPackages: db.controlPackages,
    bcv: getCurrentBcvRate(),
    publicStores: db.tenants.slice(0, 4).map((t) => ({
      slug: t.slug,
      name: t.tradeName || t.name,
      businessType: t.businessType,
    })),
    demoAccounts: [
      {
        label: 'Dueño del SaaS (Super Admin)',
        email: 'admin@facturave.com',
        role: 'SUPER_ADMIN',
      },
      ...tenantAdmins,
      ...cashierAccounts,
    ],
  });
});

app.get('/api/public/verify', (req, res) => {
  const db = loadDb();
  const control = String(req.query.control || '').trim();
  const rif = String(req.query.rif || '').trim().toUpperCase();

  if (!control) {
    return res.status(400).json({ error: 'Número de control requerido.' });
  }

  const doc = db.documents.find((d) => {
    const t = db.tenants.find((x) => x.id === d.tenantId);
    const rifOk = !rif || t?.rif?.toUpperCase() === rif;
    return d.controlNumber === control && rifOk;
  });

  if (!doc) {
    return res.status(404).json({
      verified: false,
      error: 'No se encontró ningún documento timbrado con ese Número de Control y RIF.',
    });
  }

  const tenant = db.tenants.find((x) => x.id === doc.tenantId);
  res.json({
    verified: true,
    normativa: 'SNAT/2026/00093',
    document: {
      type: doc.type,
      documentNumber: doc.documentNumber,
      controlNumber: doc.controlNumber,
      fiscalStatus: doc.fiscalStatus || 'VIGENTE',
      fechaDDMMAAAA: doc.timestamp.fechaDDMMAAAA,
      horaExacta: doc.timestamp.horaExacta,
      emisorName: tenant?.name,
      emisorRif: tenant?.rif,
      buyerName: doc.buyer?.name,
      buyerId: `${doc.buyer?.docType}: ${doc.buyer?.docNumber}`,
      bcvRate: doc.fiscal?.bcvRate || null,
      grandTotalUsd: doc.fiscal?.totalsUsd?.grandTotal ?? doc.retentionInfo?.retainedUsd ?? 0,
      grandTotalBs: doc.fiscal?.totalsBs?.grandTotal ?? doc.retentionInfo?.retainedBs ?? 0,
      printerName: doc.printerInfo?.printerName,
      printerRif: doc.printerInfo?.printerRif,
      fiscalSignature: doc.printerInfo?.fiscalSignature || 'TIMBRADO_VERIFICADO',
    },
  });
});

app.get('/api/public/store/:slug', (req, res) => {
  const db = loadDb();
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const tenant = db.tenants.find(
    (t) => t.slug?.toLowerCase() === slug || t.id === slug
  );
  if (!tenant) {
    return res.status(404).json({ error: 'Tienda online no encontrada.' });
  }

  const products = db.products.filter(
    (p) =>
      p.tenantId === tenant.id &&
      p.channel !== 'POS' &&
      Number(p.stock || 0) > 0
  );

  res.json({
    store: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      tradeName: tenant.tradeName || tenant.name,
      rif: tenant.rif,
      address: tenant.fiscalAddress,
      phone: tenant.phone,
      taxCondition: tenant.taxCondition,
      igtfEnabled: tenant.igtfEnabled,
      storePaymentInfo: tenant.storePaymentInfo,
    },
    bcv: getCurrentBcvRate(),
    paymentMethods: PAYMENT_METHOD_LABELS,
    products,
  });
});

app.post('/api/public/store/:slug/orders', (req, res) => {
  const db = loadDb();
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const tenant = db.tenants.find(
    (t) => t.slug?.toLowerCase() === slug || t.id === slug
  );
  if (!tenant) {
    return res.status(404).json({ error: 'Tienda online no encontrada.' });
  }

  const b = req.body || {};
  const idCheck = validateBuyerId(b.buyer?.docType || 'CEDULA', b.buyer?.docNumber);
  if (!idCheck.valid) {
    return res.status(400).json({ error: idCheck.error });
  }
  if (!b.buyer?.name || !Array.isArray(b.items) || b.items.length === 0) {
    return res
      .status(400)
      .json({ error: 'Datos del comprador y al menos un producto son requeridos.' });
  }

  const validatedItems = [];
  for (const item of b.items) {
    const prod = db.products.find(
      (p) => p.id === item.productId && p.tenantId === tenant.id
    );
    if (!prod) {
      return res.status(400).json({ error: 'Producto inválido en el carrito.' });
    }
    const qty = Number(item.quantity || 1);
    if (!Number.isFinite(qty) || qty <= 0) {
      return res.status(400).json({ error: `Cantidad inválida para ${prod.name}.` });
    }
    if (qty > Number(prod.stock || 0)) {
      return res.status(400).json({
        error: `Stock insuficiente para "${prod.name}" (disponible: ${prod.stock}).`,
      });
    }
    validatedItems.push({
      productId: prod.id,
      code: prod.code,
      name: prod.name,
      unit: prod.unit,
      quantity: qty,
      unitPriceUsd: prod.priceUsd,
      ivaRate: prod.ivaRate,
    });
  }

  const order = {
    id: uid('ord'),
    tenantId: tenant.id,
    orderNumber: `WEB-${new Date().getFullYear()}-${String(
      Math.floor(1000 + Math.random() * 9000)
    )}`,
    createdAt: new Date().toISOString(),
    status: 'PENDIENTE_FACTURAR',
    deliveryMethod: b.deliveryMethod || 'Delivery / Envío Nacional',
    buyer: {
      docType: b.buyer.docType || 'CEDULA',
      docNumber: idCheck.normalized,
      name: b.buyer.name.trim(),
      address: b.buyer.address || '',
      phone: b.buyer.phone || '',
      email: b.buyer.email || '',
    },
    items: validatedItems,
    paymentMethod: b.paymentMethod || 'PAGO_MOVIL',
    paymentReference: String(b.paymentReference || '').trim(),
    invoiceId: null,
  };

  db.onlineOrders.unshift(order);
  saveDb();
  res.status(201).json(order);
});

// ============================================================================
// AUTENTICACIÓN + RECUPERACIÓN DE CONTRASEÑA POR CORREO
// ============================================================================
app.post('/api/auth/login', (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || 'local';
  const rateCheck = checkLoginRateLimit(ip);
  if (!rateCheck.allowed) {
    return res.status(429).json({ error: rateCheck.error });
  }

  const db = loadDb();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  const user = db.users.find((u) => u.email.toLowerCase() === email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    recordLoginFailure(ip);
    return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
  }
  if (user.active === false) {
    return res.status(403).json({
      error: 'Tu usuario ha sido desactivado por el gerente de la tienda.',
    });
  }

  clearLoginFailures(ip);

  if (!user.passwordHash.startsWith('scrypt:')) {
    user.passwordHash = hashPassword(password);
    saveDb();
  }

  const token = signToken({
    userId: user.id,
    email: user.email,
    role: user.role,
    tenantId: user.tenantId || null,
  });

  const tenant = user.tenantId
    ? db.tenants.find((t) => t.id === user.tenantId) || null
    : null;

  res.json({
    token,
    user: sanitizeUser(user),
    tenant,
  });
});

app.post('/api/auth/forgot-password', async (req, res) => {
  const db = loadDb();
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ error: 'Ingresa tu correo electrónico.' });
  }

  const user = db.users.find((u) => u.email.toLowerCase() === email);
  if (!user) {
    return res
      .status(404)
      .json({ error: 'No encontramos ninguna cuenta registrada con ese correo.' });
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = Date.now() + 15 * 60 * 1000;

  db.passwordResets = (db.passwordResets || []).filter(
    (r) => r.email !== email && r.expiresAt > Date.now()
  );
  db.passwordResets.unshift({
    id: uid('rst'),
    email,
    code,
    expiresAt,
    createdAt: new Date().toISOString(),
  });

  const mailEntry = await sendTransactionalEmail(db, {
    to: email,
    tenantId: user.tenantId,
    category: 'PASSWORD_RESET',
    subject: `Código de recuperación de contraseña — ${
      db.saasConfig?.platformName || 'FacturaVE'
    }`,
    text: `Hola ${user.name},\n\nTu código de recuperación de 6 dígitos es: ${code}\nVence en 15 minutos.\n`,
    html: `<p>Hola <strong>${user.name}</strong>,</p><p>Tu código para restablecer tu contraseña es:</p><h2 style="letter-spacing:4px">${code}</h2><p>Válido por 15 minutos.</p>`,
  });

  saveDb();

  const isSandboxMail =
    (db.saasConfig?.emailConfig?.provider || 'sandbox_outbox') ===
    'sandbox_outbox';

  res.json({
    ok: true,
    deliveryStatus: mailEntry.status,
    message: isSandboxMail
      ? `Modo Sandbox Local: Código enviado a bandeja interna (${code}).`
      : `Hemos enviado un código de 6 dígitos a ${email}.`,
    sandboxCode: isSandboxMail ? code : undefined,
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  const db = loadDb();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').trim();
  const newPassword = String(req.body?.newPassword || '');

  if (!email || !code || newPassword.length < 4) {
    return res.status(400).json({
      error: 'Correo, código de 6 dígitos y nueva contraseña (mín. 4 caracteres) requeridos.',
    });
  }

  const resetRecord = (db.passwordResets || []).find(
    (r) => r.email === email && r.code === code && r.expiresAt > Date.now()
  );
  if (!resetRecord) {
    return res
      .status(400)
      .json({ error: 'El código de recuperación es inválido o ha expirado.' });
  }

  const user = db.users.find((u) => u.email.toLowerCase() === email);
  if (!user) {
    return res.status(404).json({ error: 'Usuario no encontrado.' });
  }

  user.passwordHash = hashPassword(newPassword);
  db.passwordResets = (db.passwordResets || []).filter((r) => r.email !== email);
  clearLoginFailures(req.ip || req.socket?.remoteAddress || 'local');
  saveDb();

  res.json({
    ok: true,
    message: 'Contraseña restablecida con éxito. Ya puedes iniciar sesión.',
  });
});

app.post('/api/auth/register-tenant', (req, res) => {
  const db = loadDb();
  const b = req.body || {};

  const email = String(b.email || '').trim().toLowerCase();
  const password = String(b.password || '');
  if (!email || password.length < 4) {
    return res
      .status(400)
      .json({ error: 'Correo válido y contraseña (mín. 4 caracteres) son requeridos.' });
  }
  if (db.users.some((u) => u.email.toLowerCase() === email)) {
    return res
      .status(409)
      .json({ error: 'Ya existe una cuenta registrada con ese correo electrónico.' });
  }
  if (!b.name || !b.rif || !b.fiscalAddress) {
    return res
      .status(400)
      .json({ error: 'Razón social, RIF y domicilio fiscal son obligatorios.' });
  }
  const rifCheck = validateBuyerId('RIF', b.rif);
  if (!rifCheck.valid) {
    return res.status(400).json({ error: rifCheck.error });
  }

  const chosenPlan =
    db.plans.find((p) => p.id === b.planId) ||
    db.plans.find((p) => p.id === 'plan_trial') ||
    db.plans[0];

  const isTrial = chosenPlan.priceUsd === 0 || chosenPlan.id === 'plan_trial';
  const periodDays = isTrial ? 14 : 30;

  const newTenantId = uid('ten');
  let baseSlug = slugify(b.tradeName || b.name);
  if (db.tenants.some((t) => t.slug === baseSlug)) {
    baseSlug = `${baseSlug}-${Math.floor(100 + Math.random() * 900)}`;
  }

  const newTenant = {
    id: newTenantId,
    slug: baseSlug,
    createdAt: new Date().toISOString(),
    name: b.name.trim(),
    tradeName: (b.tradeName || b.name).trim(),
    rif: rifCheck.normalized,
    fiscalAddress: b.fiscalAddress.trim(),
    phone: b.phone || '',
    email,
    taxCondition: b.taxCondition || 'ORDINARIO',
    businessType: b.businessType || 'RETAIL',
    defaultMode: b.businessType === 'ECOMMERCE' ? 'ONLINE' : 'POS_CAJA',
    igtfEnabled: (b.taxCondition || 'ORDINARIO') !== 'FORMAL',
    storePaymentInfo: `Pago Móvil / Transferencia · RIF ${rifCheck.normalized}`,
    branches: [
      {
        id: uid('br'),
        name: 'Caja / Sucursal Principal',
        series: 'Serie A',
        nextDocSeq: 1,
        nextCreditNoteSeq: 1,
        nextDebitNoteSeq: 1,
        nextGuideSeq: 1,
        openingFundUsd: 50,
      },
    ],
    nextControlSeq: 1,
    nextRetentionSeq: 1,
    printerConfig: {
      provider: 'sandbox',
      environment: 'sandbox',
      apiKey: '',
      endpointUrl: '',
      printerName: 'Imprenta Digital Sandbox Venezuela, C.A.',
      printerRif: 'J-50009320-1',
      controlRangeFrom: '00-00000001',
      controlRangeTo: '00-00010000',
    },
    subscription: {
      planId: chosenPlan.id,
      planName: chosenPlan.name,
      status: isTrial ? 'TRIAL' : b.paymentReference ? 'PAST_DUE' : 'TRIAL',
      billingCycle: 'MONTHLY',
      priceUsd: chosenPlan.priceUsd,
      currentPeriodStart: new Date().toISOString(),
      currentPeriodEnd: addDaysIso(null, isTrial ? periodDays : 3),
      docsUsedThisPeriod: 0,
      docsLimit: chosenPlan.docsLimit,
      maxBranches: chosenPlan.maxBranches,
      maxUsers: chosenPlan.maxUsers || 2,
      controlNumbersBalance: isTrial ? chosenPlan.includedControlNumbers || 50 : 25,
    },
  };

  const newUser = {
    id: uid('usr'),
    email,
    name: b.contactName || `Gerente ${newTenant.tradeName}`,
    role: 'TENANT_ADMIN',
    tenantId: newTenantId,
    assignedBranchId: null,
    canIssueCreditNotes: true,
    active: true,
    passwordHash: hashPassword(password),
  };

  db.tenants.unshift(newTenant);
  db.users.push(newUser);

  if (!isTrial && b.paymentReference) {
    db.billingTransactions.unshift({
      id: uid('trx'),
      tenantId: newTenantId,
      tenantName: newTenant.name,
      type: 'SUBSCRIPTION_RENEWAL',
      description: `Activación inicial — ${chosenPlan.name}`,
      planId: chosenPlan.id,
      packageId: null,
      amountUsd: chosenPlan.priceUsd,
      costUsd: 0,
      paymentMethod: b.paymentMethod || 'PAGO_MOVIL',
      reference: String(b.paymentReference).trim(),
      status: 'PENDING',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    });
  }

  saveDb();

  const token = signToken({
    userId: newUser.id,
    email: newUser.email,
    role: newUser.role,
    tenantId: newTenantId,
  });

  res.status(201).json({
    token,
    user: sanitizeUser(newUser),
    tenant: newTenant,
  });
});

app.post('/api/webhooks/:provider', (req, res) => {
  const db = loadDb();
  const provider = String(req.params.provider || '').toUpperCase();

  const sigCheck = verifyWebhookSignature(provider, req, db.saasConfig?.gateways);
  if (!sigCheck.valid) {
    return res.status(401).json({ error: sigCheck.error });
  }

  const body = req.body || {};
  const trxRef =
    body.transactionId ||
    body?.data?.object?.client_reference_id ||
    body?.resource?.purchase_units?.[0]?.reference_id ||
    body?.data?.merchantTradeNo ||
    null;

  const externalId =
    body.externalSessionId ||
    body?.data?.object?.id ||
    body?.resource?.id ||
    body?.data?.prepayId ||
    null;

  const trx = db.billingTransactions.find(
    (x) =>
      (trxRef && (x.id === trxRef || x.id.replace(/[^a-zA-Z0-9]/g, '') === trxRef)) ||
      (externalId && x.externalSessionId === externalId)
  );

  if (!trx) {
    return res
      .status(404)
      .json({ received: true, matched: false, provider, error: 'Transacción no hallada.' });
  }

  const tenant = applyApprovedTransaction(db, trx);
  trx.webhookConfirmedBy = provider;
  saveDb();

  res.json({
    received: true,
    matched: true,
    provider,
    transactionId: trx.id,
    newSubscriptionStatus: tenant?.subscription?.status,
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.user.userId);
  if (!user || user.active === false) {
    return res.status(401).json({ error: 'Usuario inválido o desactivado.' });
  }
  const tenant = user.tenantId
    ? db.tenants.find((t) => t.id === user.tenantId) || null
    : null;
  res.json({
    user: sanitizeUser(user),
    tenant,
  });
});

app.post('/api/auth/change-password', requireAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.user.userId);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado.' });
  const { currentPassword, newPassword } = req.body || {};
  if (!verifyPassword(currentPassword, user.passwordHash)) {
    return res.status(400).json({ error: 'La contraseña actual no es correcta.' });
  }
  if (!newPassword || String(newPassword).length < 4) {
    return res
      .status(400)
      .json({ error: 'La nueva contraseña debe tener al menos 4 caracteres.' });
  }
  user.passwordHash = hashPassword(newPassword);
  saveDb();
  res.json({ ok: true });
});

// ============================================================================
// META & BCV
// ============================================================================
app.get('/api/meta', requireAuth, (req, res) => {
  const db = loadDb();
  res.json({
    normativa: 'Providencia Administrativa SNAT/2026/00093',
    effectiveDate: '19 de abril de 2027',
    bcv: getCurrentBcvRate(),
    printerProviders: PRINTER_PROVIDERS,
    paymentMethods: PAYMENT_METHOD_LABELS,
    saasConfig:
      req.user.role === 'SUPER_ADMIN'
        ? db.saasConfig
        : sanitizePublicSaasConfig(db.saasConfig),
    plans: db.plans,
    controlPackages: db.controlPackages,
  });
});

app.get('/api/bcv', (_req, res) => {
  res.json(getCurrentBcvRate());
});

app.post('/api/bcv/sync', requireAuth, async (_req, res) => {
  const result = await syncLiveBcvRate();
  res.json(result);
});

app.post('/api/bcv/manual', requireAuth, requireTenantManager, (req, res) => {
  try {
    const updated = setManualBcvRate(req.body?.rate, req.body?.note);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// SUPER ADMIN SAAS PANEL + BACKUP SQLITE + RECORDATORIOS DE VENCIMIENTO
// ============================================================================
app.get('/api/admin/overview', requireAuth, requireSuperAdmin, (_req, res) => {
  const db = loadDb();
  const activeSubs = db.tenants.filter((t) => t.subscription?.status === 'ACTIVE');
  const mrrUsd = activeSubs.reduce(
    (sum, t) => sum + Number(t.subscription?.priceUsd || 0),
    0
  );

  const approvedTrx = db.billingTransactions.filter((x) => x.status === 'APPROVED');
  const totalRevenueUsd = approvedTrx.reduce(
    (sum, x) => sum + Number(x.amountUsd || 0),
    0
  );
  const controlPkgNetProfitUsd = approvedTrx
    .filter((x) => x.type === 'CONTROL_PACKAGE')
    .reduce((sum, x) => sum + (Number(x.amountUsd || 0) - Number(x.costUsd || 0)), 0);

  const pendingPayments = db.billingTransactions.filter(
    (x) => x.status === 'PENDING' || x.status === 'PENDING_GATEWAY'
  );

  const tenantsWithStats = db.tenants.map((t) => {
    const docsCount = db.documents.filter((d) => d.tenantId === t.id).length;
    const teamUsers = db.users.filter((u) => u.tenantId === t.id);
    const adminUser = teamUsers.find((u) => u.role === 'TENANT_ADMIN');
    return {
      ...t,
      totalHistoricalDocs: docsCount,
      usersCount: teamUsers.length,
      loginEmail: adminUser?.email || t.email,
    };
  });

  res.json({
    dbEngine: getDatabaseEngineStatus(),
    metrics: {
      totalTenants: db.tenants.length,
      activeTenants: activeSubs.length,
      suspendedTenants: db.tenants.filter(
        (t) => t.subscription?.status === 'SUSPENDED'
      ).length,
      pastDueTenants: db.tenants.filter(
        (t) => t.subscription?.status === 'PAST_DUE'
      ).length,
      mrrUsd: round2(mrrUsd),
      arrUsd: round2(mrrUsd * 12),
      totalRevenueUsd: round2(totalRevenueUsd),
      controlPkgNetProfitUsd: round2(controlPkgNetProfitUsd),
      pendingApprovalsCount: pendingPayments.length,
      totalPlatformDocuments: db.documents.length,
    },
    tenants: tenantsWithStats,
    plans: db.plans,
    controlPackages: db.controlPackages,
    transactions: db.billingTransactions,
    emailOutbox: (db.emailOutbox || []).slice(0, 50),
    saasConfig: db.saasConfig,
  });
});

app.get('/api/admin/backup', requireAuth, requireSuperAdmin, (_req, res) => {
  const db = loadDb();
  res.json({
    exportedAt: new Date().toISOString(),
    dbEngine: getDatabaseEngineStatus(),
    snapshot: db,
  });
});

app.post(
  '/api/admin/send-expiry-reminders',
  requireAuth,
  requireSuperAdmin,
  async (_req, res) => {
    const db = loadDb();
    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 3600 * 1000;
    let sentCount = 0;

    for (const t of db.tenants) {
      const sub = t.subscription;
      if (!sub) continue;
      const endMs = sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).getTime() : 0;
      const expiringSoon =
        sub.status === 'PAST_DUE' ||
        sub.status === 'SUSPENDED' ||
        (endMs > 0 && endMs - now <= sevenDaysMs);

      if (expiringSoon) {
        const adminUser = db.users.find(
          (u) => u.tenantId === t.id && u.role === 'TENANT_ADMIN'
        );
        const targetEmail = adminUser?.email || t.email;
        if (targetEmail) {
          await sendTransactionalEmail(db, {
            to: targetEmail,
            tenantId: t.id,
            category: 'SUBSCRIPTION_ALERT',
            subject: `Recordatorio de Renovación — ${t.tradeName} (${
              db.saasConfig?.platformName || 'FacturaVE'
            })`,
            text: `Estimado cliente ${t.name} (${t.rif}),\n\nSu ${
              sub.planName
            } presenta estado ${sub.status} con fecha de corte ${
              sub.currentPeriodEnd
                ? new Date(sub.currentPeriodEnd).toLocaleDateString('es-VE')
                : 'próxima'
            }.\nSaldo N° Control: ${
              sub.controlNumbersBalance
            }.\nPuede renovar al instante desde la sección "Mi Suscripción & Cupos".`,
          });
          sentCount += 1;
        }
      }
    }

    saveDb();
    res.json({
      ok: true,
      sentCount,
      message: `Se enviaron ${sentCount} alertas de renovación/vencimiento a comercios próximos a vencer o en mora.`,
    });
  }
);

app.post('/api/admin/tenants', requireAuth, requireSuperAdmin, (req, res) => {
  const db = loadDb();
  const b = req.body || {};
  if (!b.name || !b.rif || !b.fiscalAddress) {
    return res
      .status(400)
      .json({ error: 'Razón social, RIF y domicilio fiscal son obligatorios.' });
  }
  const rifCheck = validateBuyerId('RIF', b.rif);
  if (!rifCheck.valid) {
    return res.status(400).json({ error: rifCheck.error });
  }

  const email = String(
    b.email || `admin@${b.rif.toLowerCase().replace(/[^a-z0-9]/g, '')}.ve`
  )
    .trim()
    .toLowerCase();

  if (db.users.some((u) => u.email.toLowerCase() === email)) {
    return res
      .status(409)
      .json({ error: 'Ese correo de acceso ya está asignado a otro usuario.' });
  }

  const plan =
    db.plans.find((p) => p.id === b.planId) ||
    db.plans.find((p) => p.id === 'plan_pyme') ||
    db.plans[0];

  const tenantId = uid('ten');
  let baseSlug = slugify(b.tradeName || b.name);
  if (db.tenants.some((t) => t.slug === baseSlug)) {
    baseSlug = `${baseSlug}-${Math.floor(100 + Math.random() * 900)}`;
  }

  const newTenant = {
    id: tenantId,
    slug: baseSlug,
    createdAt: new Date().toISOString(),
    name: b.name.trim(),
    tradeName: (b.tradeName || b.name).trim(),
    rif: rifCheck.normalized,
    fiscalAddress: b.fiscalAddress.trim(),
    phone: b.phone || '',
    email,
    taxCondition: b.taxCondition || 'ORDINARIO',
    businessType: b.businessType || 'SUPERMERCADO',
    defaultMode: b.businessType === 'ECOMMERCE' ? 'ONLINE' : 'POS_CAJA',
    igtfEnabled: (b.taxCondition || 'ORDINARIO') !== 'FORMAL',
    storePaymentInfo: `Pago Móvil / Transferencia · RIF ${rifCheck.normalized}`,
    branches: [
      {
        id: uid('br'),
        name: 'Sucursal Principal',
        series: b.initialSeries || 'Serie A',
        nextDocSeq: 1,
        nextCreditNoteSeq: 1,
        nextDebitNoteSeq: 1,
        nextGuideSeq: 1,
        openingFundUsd: 50,
      },
    ],
    nextControlSeq: 1,
    nextRetentionSeq: 1,
    printerConfig: {
      provider: 'sandbox',
      environment: 'sandbox',
      apiKey: '',
      endpointUrl: '',
      printerName: 'Imprenta Digital Sandbox Venezuela, C.A.',
      printerRif: 'J-50009320-1',
      controlRangeFrom: '00-00000001',
      controlRangeTo: '00-00010000',
    },
    subscription: {
      planId: plan.id,
      planName: plan.name,
      status: b.status || 'ACTIVE',
      billingCycle: 'MONTHLY',
      priceUsd: plan.priceUsd,
      currentPeriodStart: new Date().toISOString(),
      currentPeriodEnd: addDaysIso(null, Number(b.durationDays || 30)),
      docsUsedThisPeriod: 0,
      docsLimit: plan.docsLimit,
      maxBranches: plan.maxBranches,
      maxUsers: plan.maxUsers || 3,
      controlNumbersBalance: Number(
        b.initialControlNumbers ?? plan.includedControlNumbers ?? 500
      ),
    },
  };

  const newUser = {
    id: uid('usr'),
    email,
    name: `Gerente ${newTenant.tradeName}`,
    role: 'TENANT_ADMIN',
    tenantId,
    assignedBranchId: null,
    canIssueCreditNotes: true,
    active: true,
    passwordHash: hashPassword(b.password || '123456'),
  };

  db.tenants.unshift(newTenant);
  db.users.push(newUser);
  saveDb();

  res.status(201).json({ tenant: newTenant, user: sanitizeUser(newUser) });
});

app.put(
  '/api/admin/tenants/:tenantId/subscription',
  requireAuth,
  requireSuperAdmin,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const b = req.body || {};

    if (!tenant.subscription) tenant.subscription = {};

    if (b.planId) {
      const plan = db.plans.find((p) => p.id === b.planId);
      if (plan) {
        tenant.subscription.planId = plan.id;
        tenant.subscription.planName = plan.name;
        tenant.subscription.priceUsd =
          b.priceUsd !== undefined ? Number(b.priceUsd) : plan.priceUsd;
        tenant.subscription.docsLimit =
          b.docsLimit !== undefined ? Number(b.docsLimit) : plan.docsLimit;
        tenant.subscription.maxBranches =
          b.maxBranches !== undefined ? Number(b.maxBranches) : plan.maxBranches;
        tenant.subscription.maxUsers =
          b.maxUsers !== undefined ? Number(b.maxUsers) : plan.maxUsers || 3;
      }
    }

    if (b.status) tenant.subscription.status = b.status;
    if (b.priceUsd !== undefined) tenant.subscription.priceUsd = Number(b.priceUsd);
    if (b.docsLimit !== undefined) tenant.subscription.docsLimit = Number(b.docsLimit);
    if (b.maxBranches !== undefined)
      tenant.subscription.maxBranches = Number(b.maxBranches);
    if (b.maxUsers !== undefined) tenant.subscription.maxUsers = Number(b.maxUsers);
    if (b.controlNumbersBalance !== undefined) {
      tenant.subscription.controlNumbersBalance = Number(b.controlNumbersBalance);
    }
    if (b.addControlNumbers) {
      tenant.subscription.controlNumbersBalance =
        Number(tenant.subscription.controlNumbersBalance || 0) +
        Number(b.addControlNumbers);
    }
    if (b.extendDays) {
      tenant.subscription.currentPeriodEnd = addDaysIso(
        tenant.subscription.currentPeriodEnd,
        Number(b.extendDays)
      );
      if (tenant.subscription.status === 'PAST_DUE') {
        tenant.subscription.status = 'ACTIVE';
      }
    }
    if (b.resetMonthlyCounter) {
      tenant.subscription.docsUsedThisPeriod = 0;
    }

    saveDb();
    res.json(tenant);
  }
);

app.post(
  '/api/admin/tenants/:tenantId/reset-password',
  requireAuth,
  requireSuperAdmin,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const newPass = String(req.body?.newPassword || '123456');
    const user = found.db.users.find(
      (u) => u.tenantId === found.tenant.id && u.role === 'TENANT_ADMIN'
    );
    if (!user) {
      return res.status(404).json({ error: 'Usuario del comercio no encontrado.' });
    }
    user.passwordHash = hashPassword(newPass);
    saveDb();
    res.json({ ok: true, email: user.email });
  }
);

app.post(
  '/api/admin/transactions/:trxId/resolve',
  requireAuth,
  requireSuperAdmin,
  (req, res) => {
    const db = loadDb();
    const trx = db.billingTransactions.find((x) => x.id === req.params.trxId);
    if (!trx) return res.status(404).json({ error: 'Transacción no encontrada.' });
    if (trx.status === 'APPROVED' || trx.status === 'REJECTED') {
      return res.status(400).json({ error: 'Esta transacción ya fue procesada.' });
    }

    const action = req.body?.action;
    if (action === 'REJECT') {
      trx.status = 'REJECTED';
      trx.resolvedAt = new Date().toISOString();
      saveDb();
      const tenant = db.tenants.find((t) => t.id === trx.tenantId);
      return res.json({ transaction: trx, tenant });
    }

    const tenant = applyApprovedTransaction(db, trx);
    saveDb();
    res.json({ transaction: trx, tenant });
  }
);

app.post('/api/admin/plans', requireAuth, requireSuperAdmin, (req, res) => {
  const db = loadDb();
  const b = req.body || {};
  if (!b.name || b.priceUsd === undefined) {
    return res.status(400).json({ error: 'Nombre y precio mensual son obligatorios.' });
  }
  if (b.id) {
    const existing = db.plans.find((p) => p.id === b.id);
    if (existing) {
      existing.name = b.name.trim();
      existing.priceUsd = Number(b.priceUsd);
      existing.annualPriceUsd = Number(b.annualPriceUsd ?? Number(b.priceUsd) * 10);
      existing.docsLimit = Number(b.docsLimit || 1000);
      existing.maxBranches = Number(b.maxBranches || 1);
      existing.maxUsers = Number(b.maxUsers || 3);
      existing.includedControlNumbers = Number(b.includedControlNumbers || 500);
      existing.description = b.description || existing.description;
      if (Array.isArray(b.features)) existing.features = b.features;
      saveDb();
      return res.json(existing);
    }
  }
  const created = {
    id: uid('plan'),
    name: b.name.trim(),
    priceUsd: Number(b.priceUsd),
    annualPriceUsd: Number(b.annualPriceUsd ?? Number(b.priceUsd) * 10),
    docsLimit: Number(b.docsLimit || 1000),
    maxBranches: Number(b.maxBranches || 1),
    maxUsers: Number(b.maxUsers || 3),
    includedControlNumbers: Number(b.includedControlNumbers || 500),
    badge: b.badge || 'Personalizado',
    description: b.description || 'Plan comercial FacturaVE',
    features: Array.isArray(b.features)
      ? b.features
      : [
          `Hasta ${b.maxBranches || 1} Cajas · ${b.maxUsers || 3} usuarios`,
          `${b.docsLimit || 1000} documentos / mes`,
          'POS + Facturación Online PA 00093',
        ],
    isPublic: true,
  };
  db.plans.push(created);
  saveDb();
  res.status(201).json(created);
});

app.post('/api/admin/control-packages', requireAuth, requireSuperAdmin, (req, res) => {
  const db = loadDb();
  const b = req.body || {};
  if (!b.name || !b.quantity || b.priceUsd === undefined) {
    return res
      .status(400)
      .json({ error: 'Nombre, cantidad y precio del lote son requeridos.' });
  }
  if (b.id) {
    const existing = db.controlPackages.find((p) => p.id === b.id);
    if (existing) {
      existing.name = b.name.trim();
      existing.quantity = Number(b.quantity);
      existing.priceUsd = Number(b.priceUsd);
      existing.costUsd = Number(b.costUsd || 0);
      saveDb();
      return res.json(existing);
    }
  }
  const created = {
    id: uid('pkg'),
    name: b.name.trim(),
    quantity: Number(b.quantity),
    priceUsd: Number(b.priceUsd),
    costUsd: Number(b.costUsd || 0),
  };
  db.controlPackages.push(created);
  saveDb();
  res.status(201).json(created);
});

app.put('/api/admin/saas-config', requireAuth, requireSuperAdmin, (req, res) => {
  const db = loadDb();
  const incomingGateways = req.body?.gateways || {};
  db.saasConfig = {
    ...db.saasConfig,
    ...req.body,
    paymentInstructions: {
      ...db.saasConfig.paymentInstructions,
      ...(req.body?.paymentInstructions || {}),
    },
    emailConfig: {
      ...db.saasConfig.emailConfig,
      ...(req.body?.emailConfig || {}),
    },
    gateways: {
      ...db.saasConfig.gateways,
      stripe: {
        ...db.saasConfig.gateways?.stripe,
        ...(incomingGateways.stripe || {}),
      },
      paypal: {
        ...db.saasConfig.gateways?.paypal,
        ...(incomingGateways.paypal || {}),
      },
      binancePay: {
        ...db.saasConfig.gateways?.binancePay,
        ...(incomingGateways.binancePay || {}),
      },
    },
  };
  saveDb();
  res.json(db.saasConfig);
});

// ============================================================================
// SUB-USUARIOS INTERNOS Y CORTE X / Z DIARIO POR FECHA Y CAJA
// ============================================================================
app.get(
  '/api/tenants/:tenantId/team',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;

    const filterDate = req.query.date || '';
    const todayVE = getVenezuelaTimestamp().fechaISO;

    const tenantDocs = db.documents.filter((d) => {
      if (d.tenantId !== tenant.id) return false;
      if (!filterDate) return true;
      const docDate =
        d.timestamp?.fechaISO ||
        getVenezuelaTimestamp(new Date(d.createdAt)).fechaISO;
      return docDate === filterDate;
    });

    const members = db.users
      .filter((u) => u.tenantId === tenant.id)
      .map((u) => {
        const userInvoices = tenantDocs.filter(
          (d) => d.issuedBy?.userId === u.id && d.type === 'FACTURA'
        );
        const userNc = tenantDocs.filter(
          (d) => d.issuedBy?.userId === u.id && d.type === 'NOTA_CREDITO'
        );
        const salesUsd = userInvoices.reduce(
          (s, d) => s + Number(d.fiscal?.totalsUsd?.grandTotal || 0),
          0
        );
        const ncUsd = userNc.reduce(
          (s, d) => s + Number(d.fiscal?.totalsUsd?.grandTotal || 0),
          0
        );
        const assignedBranch = tenant.branches.find(
          (br) => br.id === u.assignedBranchId
        );
        return {
          ...sanitizeUser(u),
          assignedBranchName: assignedBranch
            ? `${assignedBranch.name} (${assignedBranch.series})`
            : 'Todas las Cajas / Series',
          stats: {
            invoicesCount: userInvoices.length,
            creditNotesCount: userNc.length,
            totalUsd: round2(salesUsd - ncUsd),
            lastIssuedAt: userInvoices[0]?.createdAt || null,
          },
        };
      });

    const branchCuts = (tenant.branches || []).map((br) => {
      const brInvoices = tenantDocs.filter(
        (d) => d.branchId === br.id && d.type === 'FACTURA'
      );
      const brCreditNotes = tenantDocs.filter(
        (d) => d.branchId === br.id && d.type === 'NOTA_CREDITO'
      );
      const brDebitNotes = tenantDocs.filter(
        (d) => d.branchId === br.id && d.type === 'NOTA_DEBITO'
      );

      const salesUsd = brInvoices.reduce(
        (s, d) => s + Number(d.fiscal?.totalsUsd?.grandTotal || 0),
        0
      );
      const debitUsd = brDebitNotes.reduce(
        (s, d) => s + Number(d.fiscal?.totalsUsd?.grandTotal || 0),
        0
      );
      const returnsUsd = brCreditNotes.reduce(
        (s, d) => s + Number(d.fiscal?.totalsUsd?.grandTotal || 0),
        0
      );
      const igtfUsd = brInvoices.reduce(
        (s, d) => s + Number(d.fiscal?.totalsUsd?.igtf || 0),
        0
      );
      const openingFundUsd = Number(br.openingFundUsd || 0);
      const netUsd = round2(salesUsd + debitUsd - returnsUsd);

      return {
        branchId: br.id,
        branchName: br.name,
        series: br.series,
        openingFundUsd,
        invoicesCount: brInvoices.length,
        creditNotesCount: brCreditNotes.length,
        grossUsd: round2(salesUsd + debitUsd),
        returnsUsd: round2(returnsUsd),
        igtfUsd: round2(igtfUsd),
        netUsd,
        expectedDrawerUsd: round2(openingFundUsd + netUsd),
      };
    });

    res.json({
      todayVE,
      filterDate: filterDate || null,
      maxUsers: tenant.subscription?.maxUsers || 2,
      members,
      branchCuts,
    });
  }
);

app.put(
  '/api/tenants/:tenantId/branches/:branchId/fund',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const br = (found.tenant.branches || []).find(
      (x) => x.id === req.params.branchId
    );
    if (!br) return res.status(404).json({ error: 'Caja no encontrada.' });
    const val = Number(req.body?.openingFundUsd);
    if (!Number.isFinite(val) || val < 0) {
      return res.status(400).json({ error: 'Fondo inicial inválido.' });
    }
    br.openingFundUsd = round2(val);
    saveDb();
    res.json(br);
  }
);

app.post(
  '/api/tenants/:tenantId/team',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const b = req.body || {};

    const currentUsers = db.users.filter((u) => u.tenantId === tenant.id);
    const maxUsers = tenant.subscription?.maxUsers || 2;
    if (req.user.role !== 'SUPER_ADMIN' && currentUsers.length >= maxUsers) {
      return res.status(402).json({
        error: `Tu ${tenant.subscription?.planName} incluye hasta ${maxUsers} usuarios internos. Mejora tu plan en "Mi Suscripción" para añadir más cajeros.`,
      });
    }

    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');
    if (!b.name || !email || password.length < 4) {
      return res.status(400).json({
        error: 'Nombre, correo y contraseña (mín. 4 caracteres) son obligatorios.',
      });
    }
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      return res
        .status(409)
        .json({ error: 'Ese correo electrónico ya está registrado.' });
    }

    const role = b.role === 'TENANT_ADMIN' ? 'TENANT_ADMIN' : 'CASHIER';
    const created = {
      id: uid('usr'),
      email,
      name: b.name.trim(),
      role,
      tenantId: tenant.id,
      assignedBranchId: role === 'CASHIER' ? b.assignedBranchId || null : null,
      canIssueCreditNotes:
        role === 'TENANT_ADMIN' ? true : Boolean(b.canIssueCreditNotes),
      active: true,
      passwordHash: hashPassword(password),
    };

    db.users.push(created);
    saveDb();
    res.status(201).json(sanitizeUser(created));
  }
);

app.put(
  '/api/tenants/:tenantId/team/:userId',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const target = db.users.find(
      (u) => u.id === req.params.userId && u.tenantId === tenant.id
    );
    if (!target) {
      return res.status(404).json({ error: 'Usuario del equipo no encontrado.' });
    }

    const b = req.body || {};
    if (b.name) target.name = b.name.trim();
    if (b.role && (b.role === 'CASHIER' || b.role === 'TENANT_ADMIN')) {
      if (target.id === req.user.userId && b.role !== 'TENANT_ADMIN') {
        return res
          .status(400)
          .json({ error: 'No puedes quitarte tu propio rol de Gerente.' });
      }
      target.role = b.role;
    }
    if (b.assignedBranchId !== undefined) {
      target.assignedBranchId = b.assignedBranchId || null;
    }
    if (typeof b.canIssueCreditNotes === 'boolean') {
      target.canIssueCreditNotes =
        target.role === 'TENANT_ADMIN' ? true : b.canIssueCreditNotes;
    }
    if (typeof b.active === 'boolean') {
      if (target.id === req.user.userId && !b.active) {
        return res
          .status(400)
          .json({ error: 'No puedes desactivar tu propio usuario activo.' });
      }
      target.active = b.active;
    }
    if (b.newPassword && String(b.newPassword).length >= 4) {
      target.passwordHash = hashPassword(String(b.newPassword));
    }

    saveDb();
    res.json(sanitizeUser(target));
  }
);

app.delete(
  '/api/tenants/:tenantId/team/:userId',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    if (req.params.userId === req.user.userId) {
      return res
        .status(400)
        .json({ error: 'No puedes eliminar tu propio usuario de gerencia.' });
    }
    db.users = db.users.filter(
      (u) => !(u.id === req.params.userId && u.tenantId === tenant.id)
    );
    saveDb();
    res.json({ ok: true });
  }
);

// ============================================================================
// FUNCIÓN AUXILIAR: LIBRO DE VENTAS MENSUAL SENIAT
// ============================================================================
function computeMonthlySalesBook(db, tenant, month) {
  const docs = db.documents
    .filter((d) => {
      if (d.tenantId !== tenant.id) return false;
      if (d.type === 'GUIA_DESPACHO') return false;
      // Excluir retenciones emitidas A proveedores en compras (esas van al Libro de Compras)
      if (
        (d.type === 'RETENCION_IVA' || d.type === 'RETENCION_ISLR') &&
        d.channel === 'COMPRAS_PROVEEDOR'
      ) {
        return false;
      }
      const docMonth =
        d.timestamp?.periodoMes ||
        getVenezuelaTimestamp(new Date(d.createdAt)).periodoMes;
      return docMonth === month;
    })
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  let sumExentoBs = 0;
  let sumBase16Bs = 0;
  let sumIva16Bs = 0;
  let sumBase8Bs = 0;
  let sumIva8Bs = 0;
  let sumIgtfBs = 0;
  let sumTotalBs = 0;
  let sumRetainedIvaBs = 0;

  let sumTotalUsd = 0;
  let sumIvaUsd = 0;
  let sumIgtfUsd = 0;

  const rows = docs.map((d, index) => {
    const sign = d.type === 'NOTA_CREDITO' ? -1 : 1;

    if (d.type === 'RETENCION_IVA' || d.type === 'RETENCION_ISLR') {
      const retBs =
        d.type === 'RETENCION_IVA' ? Number(d.retentionInfo?.retainedBs || 0) : 0;
      sumRetainedIvaBs = round2(sumRetainedIvaBs + retBs);
      return {
        operacionNro: index + 1,
        fecha: d.timestamp.fechaLegible || d.timestamp.fechaDDMMAAAA,
        rifComprador: d.buyer.docNumber,
        nombreComprador: d.buyer.name,
        tipoDoc: d.type,
        numeroFactura: d.retentionInfo?.relatedInvoiceNumber || '-',
        numeroControl: d.controlNumber,
        notaCredito: '',
        notaDebito: '',
        facturaAfectada: d.retentionInfo?.relatedInvoiceNumber || '',
        comprobanteRetencion: d.retentionInfo?.comprobanteNumber || d.documentNumber,
        tasaBcv: d.fiscal?.bcvRate || getCurrentBcvRate().rate,
        totalVentasConIvaBs: 0,
        ventasExentasBs: 0,
        baseImponible16Bs: 0,
        impuestoIva16Bs: 0,
        baseImponible8Bs: 0,
        impuestoIva8Bs: 0,
        igtfPercibidoBs: 0,
        ivaRetenidoPorCompradorBs: round2(retBs),
        totalUsd: 0,
      };
    }

    const tBs = d.fiscal?.totalsBs || {};
    const tUsd = d.fiscal?.totalsUsd || {};

    const exentoBs = round2(sign * Number(tBs.exento || 0));
    const base16Bs = round2(sign * Number(tBs.base16 || 0));
    const iva16Bs = round2(sign * Number(tBs.iva16 || 0));
    const base8Bs = round2(sign * Number(tBs.base8 || 0));
    const iva8Bs = round2(sign * Number(tBs.iva8 || 0));
    const igtfBs = round2(sign * Number(tBs.igtf || 0));
    const totalBs = round2(sign * Number(tBs.grandTotal || 0));
    const totalUsd = round2(sign * Number(tUsd.grandTotal || 0));

    sumExentoBs = round2(sumExentoBs + exentoBs);
    sumBase16Bs = round2(sumBase16Bs + base16Bs);
    sumIva16Bs = round2(sumIva16Bs + iva16Bs);
    sumBase8Bs = round2(sumBase8Bs + base8Bs);
    sumIva8Bs = round2(sumIva8Bs + iva8Bs);
    sumIgtfBs = round2(sumIgtfBs + igtfBs);
    sumTotalBs = round2(sumTotalBs + totalBs);

    sumTotalUsd = round2(sumTotalUsd + totalUsd);
    sumIvaUsd = round2(sumIvaUsd + sign * Number(tUsd.totalIva || 0));
    sumIgtfUsd = round2(sumIgtfUsd + sign * Number(tUsd.igtf || 0));

    return {
      operacionNro: index + 1,
      fecha: d.timestamp.fechaLegible || d.timestamp.fechaDDMMAAAA,
      rifComprador: d.buyer.docNumber,
      nombreComprador: d.buyer.name,
      tipoDoc: d.type,
      numeroFactura: d.type === 'FACTURA' ? d.documentNumber : '',
      numeroControl: d.controlNumber,
      notaCredito: d.type === 'NOTA_CREDITO' ? d.documentNumber : '',
      notaDebito: d.type === 'NOTA_DEBITO' ? d.documentNumber : '',
      facturaAfectada: d.relatedDocument?.documentNumber || '',
      comprobanteRetencion: '',
      tasaBcv: d.fiscal?.bcvRate || 0,
      totalVentasConIvaBs: totalBs,
      ventasExentasBs: exentoBs,
      baseImponible16Bs: base16Bs,
      impuestoIva16Bs: iva16Bs,
      baseImponible8Bs: base8Bs,
      impuestoIva8Bs: iva8Bs,
      igtfPercibidoBs: igtfBs,
      ivaRetenidoPorCompradorBs: 0,
      totalUsd,
    };
  });

  const totalDebitoFiscalBs = round2(sumIva16Bs + sumIva8Bs);
  const ivaNetoPagarBs = round2(Math.max(0, totalDebitoFiscalBs - sumRetainedIvaBs));

  return {
    month,
    tenant: {
      name: tenant.name,
      rif: tenant.rif,
      fiscalAddress: tenant.fiscalAddress,
      taxCondition: tenant.taxCondition,
    },
    summary: {
      documentsCount: rows.length,
      exentoBs: sumExentoBs,
      base16Bs: sumBase16Bs,
      iva16Bs: sumIva16Bs,
      base8Bs: sumBase8Bs,
      iva8Bs: sumIva8Bs,
      totalDebitoFiscalBs,
      retainedIvaBs: sumRetainedIvaBs,
      ivaNetoPagarBs,
      igtfBs: sumIgtfBs,
      grandTotalBs: sumTotalBs,
      grandTotalUsd: sumTotalUsd,
      totalIvaUsd: sumIvaUsd,
      totalIgtfUsd: sumIgtfUsd,
    },
    rows,
  };
}

app.get(
  '/api/tenants/:tenantId/sales-book',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const currentMonth = getVenezuelaTimestamp().periodoMes;
    const month = String(req.query.month || currentMonth).trim();
    res.json(computeMonthlySalesBook(found.db, found.tenant, month));
  }
);

// ============================================================================
// COMPRAS A PROVEEDORES, RECEPCIÓN DE STOCK Y LIBRO DE COMPRAS SENIAT
// ============================================================================
app.get(
  '/api/tenants/:tenantId/purchases',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const list = (found.db.purchases || [])
      .filter((p) => p.tenantId === found.tenant.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(list);
  }
);

app.post(
  '/api/tenants/:tenantId/purchases',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  async (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const b = req.body || {};

    const rifCheck = validateBuyerId('RIF', b.supplierRif);
    if (!rifCheck.valid) {
      return res
        .status(400)
        .json({ error: `RIF del proveedor inválido: ${rifCheck.error}` });
    }
    if (!b.supplierName || !b.invoiceNumber || !b.controlNumber) {
      return res.status(400).json({
        error:
          'Razón social del proveedor, N° de factura y N° de control son obligatorios.',
      });
    }

    const timestamp = getVenezuelaTimestamp();
    const bcvRate = Number(b.bcvRate) > 0 ? Number(b.bcvRate) : getCurrentBcvRate().rate;

    const exentoUsd = round2(Number(b.exentoUsd || 0));
    const base16Usd = round2(Number(b.base16Usd || 0));
    const base8Usd = round2(Number(b.base8Usd || 0));
    const iva16Usd = round2(base16Usd * 0.16);
    const iva8Usd = round2(base8Usd * 0.08);
    const totalCreditoFiscalUsd = round2(iva16Usd + iva8Usd);
    const totalUsd = round2(exentoUsd + base16Usd + base8Usd + totalCreditoFiscalUsd);

    if (totalUsd <= 0) {
      return res
        .status(400)
        .json({ error: 'El total de la factura de compra debe ser mayor a 0.' });
    }

    // Reponer stock automáticamente si la compra incluye productos del inventario
    const restockedSummary = [];
    if (Array.isArray(b.restockItems)) {
      for (const item of b.restockItems) {
        const qty = Number(item.quantity || 0);
        if (!item.productId || qty <= 0) continue;
        const prod = db.products.find(
          (p) => p.id === item.productId && p.tenantId === tenant.id
        );
        if (prod) {
          prod.stock = round2(Number(prod.stock || 0) + qty);
          restockedSummary.push({
            productId: prod.id,
            name: prod.name,
            addedQty: qty,
            newStock: prod.stock,
          });
        }
      }
    }

    // Si el comercio es Contribuyente Especial y marca retener IVA (75% o 100%), emite el Comprobante oficial de 14 dígitos
    let retentionDoc = null;
    let retainedIvaUsd = 0;
    let retainedIvaBs = 0;
    let retentionComprobante = '';

    if (b.emitRetentionIva && totalCreditoFiscalUsd > 0) {
      const subCheck = checkSubscriptionAllowance(tenant);
      if (!subCheck.allowed) {
        return res.status(402).json({ error: subCheck.error, code: subCheck.code });
      }

      const pct = Number(b.retentionPercentage || 75);
      retainedIvaUsd = round2(totalCreditoFiscalUsd * (pct / 100));
      retainedIvaBs = round2(retainedIvaUsd * bcvRate);

      const retSeq = tenant.nextRetentionSeq || 1;
      retentionComprobante = generateRetentionNumber(retSeq);
      const branch = tenant.branches[0];

      const draftRet = {
        id: uid('doc'),
        tenantId: tenant.id,
        type: 'RETENCION_IVA',
        fiscalStatus: 'VIGENTE',
        channel: 'COMPRAS_PROVEEDOR',
        branchId: branch.id,
        branchName: branch.name,
        series: branch.series,
        documentNumber: retentionComprobante,
        createdAt: timestamp.iso,
        timestamp,
        immutable: true,
        issuedBy: {
          userId: req.user.userId,
          name: req.user.email,
          email: req.user.email,
          role: req.user.role,
        },
        buyer: {
          docType: 'RIF',
          docNumber: rifCheck.normalized,
          name: b.supplierName.trim(),
          address: b.supplierAddress || '',
        },
        fiscal: null,
        retentionInfo: {
          comprobanteNumber: retentionComprobante,
          relatedInvoiceNumber: b.invoiceNumber.trim(),
          relatedControlNumber: b.controlNumber.trim(),
          taxableBaseUsd: round2(base16Usd + base8Usd),
          ivaAmountUsd: totalCreditoFiscalUsd,
          percentage: pct,
          retainedUsd: retainedIvaUsd,
          retainedBs: retainedIvaBs,
        },
      };

      const stampResult = await stampWithDigitalPrinter(tenant, draftRet, () => {
        const seq = tenant.nextControlSeq || 1;
        tenant.nextControlSeq = seq + 1;
        return formatControlNumber(seq);
      });

      tenant.nextRetentionSeq = retSeq + 1;
      if (tenant.subscription) {
        tenant.subscription.docsUsedThisPeriod =
          Number(tenant.subscription.docsUsedThisPeriod || 0) + 1;
        tenant.subscription.controlNumbersBalance = Math.max(
          0,
          Number(tenant.subscription.controlNumbersBalance || 0) - 1
        );
      }

      retentionDoc = {
        ...draftRet,
        controlNumber: stampResult.controlNumber,
        printerInfo: stampResult.printerInfo,
        transmissionStatus: stampResult.transmissionStatus,
        payloadJson: stampResult.payloadJson,
        xml: stampResult.xml,
      };
      db.documents.unshift(retentionDoc);
    }

    const invoiceDateISO = b.invoiceDate || timestamp.fechaISO;
    const periodoMes = invoiceDateISO.slice(0, 7);

    const purchase = {
      id: uid('pur'),
      tenantId: tenant.id,
      createdAt: timestamp.iso,
      invoiceDate: invoiceDateISO,
      periodoMes,
      supplierRif: rifCheck.normalized,
      supplierName: b.supplierName.trim(),
      invoiceNumber: b.invoiceNumber.trim(),
      controlNumber: b.controlNumber.trim(),
      description: b.description || 'Compra de inventario / insumos operativos',
      bcvRate,
      exentoUsd,
      base16Usd,
      iva16Usd,
      base8Usd,
      iva8Usd,
      creditoFiscalUsd: totalCreditoFiscalUsd,
      totalUsd,
      exentoBs: round2(exentoUsd * bcvRate),
      base16Bs: round2(base16Usd * bcvRate),
      iva16Bs: round2(iva16Usd * bcvRate),
      base8Bs: round2(base8Usd * bcvRate),
      iva8Bs: round2(iva8Usd * bcvRate),
      creditoFiscalBs: round2(totalCreditoFiscalUsd * bcvRate),
      totalBs: round2(totalUsd * bcvRate),
      retainedIvaUsd,
      retainedIvaBs,
      retentionComprobante,
      retentionDocId: retentionDoc?.id || null,
      restockedSummary,
    };

    if (!Array.isArray(db.purchases)) db.purchases = [];
    db.purchases.unshift(purchase);
    saveDb();

    res.status(201).json({
      purchase,
      retentionDocument: retentionDoc,
    });
  }
);

app.get(
  '/api/tenants/:tenantId/purchases-book',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const currentMonth = getVenezuelaTimestamp().periodoMes;
    const month = String(req.query.month || currentMonth).trim();

    const rows = (db.purchases || [])
      .filter((p) => p.tenantId === tenant.id && p.periodoMes === month)
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
      .map((p, idx) => ({
        operacionNro: idx + 1,
        ...p,
      }));

    const sumExentoBs = round2(rows.reduce((s, r) => s + Number(r.exentoBs || 0), 0));
    const sumBase16Bs = round2(rows.reduce((s, r) => s + Number(r.base16Bs || 0), 0));
    const sumIva16Bs = round2(rows.reduce((s, r) => s + Number(r.iva16Bs || 0), 0));
    const sumBase8Bs = round2(rows.reduce((s, r) => s + Number(r.base8Bs || 0), 0));
    const sumIva8Bs = round2(rows.reduce((s, r) => s + Number(r.iva8Bs || 0), 0));
    const totalCreditoFiscalBs = round2(sumIva16Bs + sumIva8Bs);
    const totalComprasBs = round2(rows.reduce((s, r) => s + Number(r.totalBs || 0), 0));
    const totalComprasUsd = round2(
      rows.reduce((s, r) => s + Number(r.totalUsd || 0), 0)
    );
    const totalRetenidoProveedoresBs = round2(
      rows.reduce((s, r) => s + Number(r.retainedIvaBs || 0), 0)
    );

    // Conciliación mensual automática: Débito Fiscal Ventas vs. Crédito Fiscal Compras
    const salesBook = computeMonthlySalesBook(db, tenant, month);
    const debitoVentasBs = salesBook.summary.totalDebitoFiscalBs;
    const retencionesClientesBs = salesBook.summary.retainedIvaBs;

    const cuotaTributariaIvaPagarBs = round2(
      Math.max(0, debitoVentasBs - totalCreditoFiscalBs - retencionesClientesBs)
    );
    const excedenteCreditoFiscalBs = round2(
      Math.max(0, totalCreditoFiscalBs + retencionesClientesBs - debitoVentasBs)
    );

    res.json({
      month,
      tenant: {
        name: tenant.name,
        rif: tenant.rif,
        taxCondition: tenant.taxCondition,
      },
      summary: {
        purchasesCount: rows.length,
        exentoBs: sumExentoBs,
        base16Bs: sumBase16Bs,
        iva16Bs: sumIva16Bs,
        base8Bs: sumBase8Bs,
        iva8Bs: sumIva8Bs,
        totalCreditoFiscalBs,
        totalComprasBs,
        totalComprasUsd,
        totalRetenidoProveedoresBs,
      },
      reconciliation: {
        debitoFiscalVentasBs: debitoVentasBs,
        creditoFiscalComprasBs: totalCreditoFiscalBs,
        retencionesAplicadasPorClientesBs: retencionesClientesBs,
        cuotaTributariaIvaPagarBs,
        excedenteCreditoFiscalProximoMesBs: excedenteCreditoFiscalBs,
        retencionesProveedoresPorEnterarBs: totalRetenidoProveedoresBs,
        igtfVentasPorEnterarBs: salesBook.summary.igtfBs,
      },
      rows,
    });
  }
);

// ============================================================================
// TENANTS & PASARELAS DE COBRO DE SUSCRIPCIÓN DEL COMERCIO
// ============================================================================
app.get('/api/tenants', requireAuth, (req, res) => {
  const db = loadDb();
  if (req.user.role === 'SUPER_ADMIN') {
    return res.json(db.tenants);
  }
  const own = db.tenants.filter((t) => t.id === req.user.tenantId);
  res.json(own);
});

app.get(
  '/api/tenants/:tenantId/billing',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const history = db.billingTransactions
      .filter((x) => x.tenantId === tenant.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({
      subscription: tenant.subscription,
      plans: db.plans.filter((p) => p.isPublic !== false),
      controlPackages: db.controlPackages,
      saasConfig: sanitizePublicSaasConfig(db.saasConfig),
      transactions: history,
    });
  }
);

function buildBillingTransactionDraft(db, tenant, b) {
  let amountUsd = Number(b.amountUsd || 0);
  let costUsd = 0;
  let description = b.description || 'Pago de suscripción';
  let controlQuantity = 0;

  if (b.type === 'CONTROL_PACKAGE') {
    const pkg = db.controlPackages.find((p) => p.id === b.packageId);
    if (!pkg) throw new Error('Paquete de Números de Control no encontrado.');
    amountUsd = pkg.priceUsd;
    costUsd = pkg.costUsd;
    controlQuantity = pkg.quantity;
    description = `Compra de ${pkg.name}`;
  } else {
    const plan =
      db.plans.find((p) => p.id === (b.planId || tenant.subscription?.planId)) ||
      db.plans[1];
    amountUsd = b.billingCycle === 'ANNUAL' ? plan.annualPriceUsd : plan.priceUsd;
    description = `${
      b.type === 'PLAN_UPGRADE' ? 'Cambio a' : 'Renovación'
    } ${plan.name} (${b.billingCycle === 'ANNUAL' ? 'Anual' : 'Mensual'})`;
  }

  return {
    id: uid('trx'),
    tenantId: tenant.id,
    tenantName: tenant.name,
    type: b.type || 'SUBSCRIPTION_RENEWAL',
    description,
    planId: b.planId || tenant.subscription?.planId || null,
    billingCycle: b.billingCycle || 'MONTHLY',
    packageId: b.packageId || null,
    controlQuantity,
    amountUsd,
    costUsd,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  };
}

app.post(
  '/api/tenants/:tenantId/billing/report-payment',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const b = req.body || {};

    if (!b.reference) {
      return res
        .status(400)
        .json({ error: 'Ingresa el número de referencia o comprobante del pago.' });
    }

    try {
      const draft = buildBillingTransactionDraft(db, tenant, b);
      const trx = {
        ...draft,
        paymentMethod: b.paymentMethod || 'PAGO_MOVIL',
        reference: String(b.reference).trim(),
        status: 'PENDING',
      };
      db.billingTransactions.unshift(trx);
      saveDb();
      res.status(201).json(trx);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.post(
  '/api/tenants/:tenantId/billing/checkout',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  async (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const b = req.body || {};
    const provider = String(b.provider || 'STRIPE').toUpperCase();

    try {
      const draft = buildBillingTransactionDraft(db, tenant, b);
      const originUrl =
        req.headers.origin || `http://${req.headers.host || 'localhost:4000'}`;

      const session = await createGatewayCheckoutSession({
        provider,
        gatewaysConfig: db.saasConfig?.gateways,
        transaction: draft,
        originUrl,
      });

      const trx = {
        ...draft,
        paymentMethod: provider,
        gatewayMode: session.mode,
        externalSessionId: session.externalSessionId,
        reference: session.externalSessionId,
        status: 'PENDING_GATEWAY',
      };

      db.billingTransactions.unshift(trx);
      saveDb();

      res.status(201).json({
        transaction: trx,
        session,
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.post(
  '/api/tenants/:tenantId/billing/checkout/:trxId/confirm',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  async (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;

    const trx = db.billingTransactions.find(
      (x) => x.id === req.params.trxId && x.tenantId === tenant.id
    );
    if (!trx) {
      return res.status(404).json({ error: 'Sesión de pago no encontrada.' });
    }

    const liveCheck = await verifyLiveGatewayPayment({
      gatewaysConfig: db.saasConfig?.gateways,
      trx,
    });
    if (!liveCheck.verified) {
      return res.status(402).json({ error: liveCheck.error });
    }

    if (req.body?.cardLast4) {
      trx.reference = `${trx.externalSessionId} (**** ${req.body.cardLast4})`;
    }

    const updatedTenant = applyApprovedTransaction(db, trx);
    trx.autoActivated = true;
    saveDb();

    res.json({
      ok: true,
      transaction: trx,
      tenant: updatedTenant || tenant,
    });
  }
);

app.put(
  '/api/tenants/:tenantId',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const b = req.body || {};

    const maxBranches = tenant.subscription?.maxBranches || 1;
    if (
      req.user.role !== 'SUPER_ADMIN' &&
      Array.isArray(b.branches) &&
      b.branches.length > maxBranches
    ) {
      return res.status(402).json({
        error: `Tu ${tenant.subscription?.planName} permite hasta ${maxBranches} sucursal(es)/serie(s). Mejora tu plan en "Mi Suscripción" para agregar más cajas.`,
      });
    }

    if (b.name) tenant.name = b.name.trim();
    if (b.tradeName) tenant.tradeName = b.tradeName.trim();
    if (b.slug) {
      const candidate = slugify(b.slug);
      if (
        candidate &&
        !db.tenants.some((t) => t.id !== tenant.id && t.slug === candidate)
      ) {
        tenant.slug = candidate;
      }
    }
    if (b.rif) {
      const rifCheck = validateBuyerId('RIF', b.rif);
      if (!rifCheck.valid) return res.status(400).json({ error: rifCheck.error });
      tenant.rif = rifCheck.normalized;
    }
    if (b.fiscalAddress) tenant.fiscalAddress = b.fiscalAddress.trim();
    if (b.phone !== undefined) tenant.phone = b.phone;
    if (b.email !== undefined) tenant.email = b.email;
    if (b.storePaymentInfo !== undefined) tenant.storePaymentInfo = b.storePaymentInfo;
    if (b.taxCondition) tenant.taxCondition = b.taxCondition;
    if (b.businessType) tenant.businessType = b.businessType;
    if (typeof b.igtfEnabled === 'boolean') tenant.igtfEnabled = b.igtfEnabled;
    if (Array.isArray(b.branches) && b.branches.length > 0) {
      tenant.branches = b.branches.map((br) => ({
        id: br.id || uid('br'),
        name: br.name || 'Sucursal',
        series: br.series?.toLowerCase().startsWith('serie')
          ? br.series
          : `Serie ${br.series || 'A'}`,
        nextDocSeq: Number(br.nextDocSeq || 1),
        nextCreditNoteSeq: Number(br.nextCreditNoteSeq || 1),
        nextDebitNoteSeq: Number(br.nextDebitNoteSeq || 1),
        nextGuideSeq: Number(br.nextGuideSeq || 1),
        openingFundUsd: Number(br.openingFundUsd ?? 50),
      }));
    }
    if (b.printerConfig) {
      tenant.printerConfig = {
        ...tenant.printerConfig,
        ...b.printerConfig,
      };
    }

    saveDb();
    res.json(tenant);
  }
);

app.post(
  '/api/tenants/:tenantId/printer/test',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  async (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const result = await testPrinterConnection(found.tenant);
    res.json(result);
  }
);

// ============================================================================
// PRODUCTOS E INVENTARIO (CON PLU DE BALANZA, EDICIÓN Y REPOSICIÓN)
// ============================================================================
app.get(
  '/api/tenants/:tenantId/products',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const list = found.db.products.filter((p) => p.tenantId === found.tenant.id);
    res.json(list);
  }
);

app.post(
  '/api/tenants/:tenantId/products',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const b = req.body || {};
    const price = Number(b.priceUsd);
    const stock = Number(b.stock ?? 100);
    if (!b.name || !Number.isFinite(price) || price < 0) {
      return res
        .status(400)
        .json({ error: 'Nombre y precio válido en USD son requeridos.' });
    }
    const code = String(b.code || `SKU-${Date.now().toString().slice(-6)}`).trim();
    const digits = code.replace(/\D/g, '');
    const product = {
      id: uid('prod'),
      tenantId: found.tenant.id,
      code,
      plu: b.plu
        ? String(b.plu).replace(/\D/g, '').padStart(5, '0').slice(-5)
        : digits.length >= 5
        ? digits.slice(-5)
        : '',
      name: b.name.trim(),
      category: b.category || 'General',
      unit: b.unit || 'UND',
      priceUsd: round2(price),
      ivaRate: Number(b.ivaRate ?? 16),
      stock: Number.isFinite(stock) && stock >= 0 ? stock : 0,
      channel: b.channel || 'BOTH',
    };
    found.db.products.unshift(product);
    saveDb();
    res.status(201).json(product);
  }
);

app.put(
  '/api/tenants/:tenantId/products/:productId',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const prod = found.db.products.find(
      (p) => p.id === req.params.productId && p.tenantId === found.tenant.id
    );
    if (!prod) return res.status(404).json({ error: 'Producto no encontrado.' });

    const b = req.body || {};
    if (b.code !== undefined) prod.code = String(b.code).trim();
    if (b.plu !== undefined) {
      prod.plu = b.plu
        ? String(b.plu).replace(/\D/g, '').padStart(5, '0').slice(-5)
        : '';
    }
    if (b.name !== undefined && String(b.name).trim()) prod.name = String(b.name).trim();
    if (b.category !== undefined) prod.category = String(b.category).trim() || 'General';
    if (b.unit !== undefined) prod.unit = b.unit;
    if (b.channel !== undefined) prod.channel = b.channel;
    if (b.ivaRate !== undefined) prod.ivaRate = Number(b.ivaRate);
    if (b.priceUsd !== undefined) {
      const price = Number(b.priceUsd);
      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({ error: 'Precio inválido.' });
      }
      prod.priceUsd = round2(price);
    }
    if (b.stock !== undefined) {
      const st = Number(b.stock);
      if (!Number.isFinite(st) || st < 0) {
        return res.status(400).json({ error: 'Stock inválido.' });
      }
      prod.stock = round2(st);
    }
    if (b.addStock !== undefined) {
      const delta = Number(b.addStock);
      if (Number.isFinite(delta)) {
        prod.stock = Math.max(0, round2(Number(prod.stock || 0) + delta));
      }
    }

    saveDb();
    res.json(prod);
  }
);

app.delete(
  '/api/tenants/:tenantId/products/:productId',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    found.db.products = found.db.products.filter(
      (p) => !(p.id === req.params.productId && p.tenantId === found.tenant.id)
    );
    saveDb();
    res.json({ ok: true });
  }
);

// ============================================================================
// CLIENTES
// ============================================================================
app.get(
  '/api/tenants/:tenantId/customers',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const list = found.db.customers.filter((c) => c.tenantId === found.tenant.id);
    res.json(list);
  }
);

app.post(
  '/api/tenants/:tenantId/customers',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const b = req.body || {};
    const check = validateBuyerId(b.docType || 'CEDULA', b.docNumber);
    if (!check.valid) return res.status(400).json({ error: check.error });
    if (!b.name)
      return res.status(400).json({ error: 'Nombre o Razón Social requerido.' });

    const customer = {
      id: uid('cust'),
      tenantId: found.tenant.id,
      docType: b.docType || 'CEDULA',
      docNumber: check.normalized,
      name: b.name.trim(),
      address: b.address || '',
      phone: b.phone || '',
      email: b.email || '',
    };
    found.db.customers.unshift(customer);
    saveDb();
    res.status(201).json(customer);
  }
);

app.put(
  '/api/tenants/:tenantId/customers/:customerId',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const cust = found.db.customers.find(
      (c) => c.id === req.params.customerId && c.tenantId === found.tenant.id
    );
    if (!cust) return res.status(404).json({ error: 'Cliente no encontrado.' });
    const b = req.body || {};
    if (b.docType || b.docNumber) {
      const check = validateBuyerId(
        b.docType || cust.docType,
        b.docNumber || cust.docNumber
      );
      if (!check.valid) return res.status(400).json({ error: check.error });
      cust.docType = b.docType || cust.docType;
      cust.docNumber = check.normalized;
    }
    if (b.name) cust.name = b.name.trim();
    if (b.address !== undefined) cust.address = b.address;
    if (b.phone !== undefined) cust.phone = b.phone;
    if (b.email !== undefined) cust.email = b.email;
    saveDb();
    res.json(cust);
  }
);

app.delete(
  '/api/tenants/:tenantId/customers/:customerId',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    found.db.customers = found.db.customers.filter(
      (c) => !(c.id === req.params.customerId && c.tenantId === found.tenant.id)
    );
    saveDb();
    res.json({ ok: true });
  }
);

// ============================================================================
// PEDIDOS ONLINE (E-COMMERCE)
// ============================================================================
app.get(
  '/api/tenants/:tenantId/online-orders',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const list = found.db.onlineOrders
      .filter((o) => o.tenantId === found.tenant.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(list);
  }
);

app.post(
  '/api/tenants/:tenantId/online-orders',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const b = req.body || {};
    const idCheck = validateBuyerId(b.buyer?.docType || 'CEDULA', b.buyer?.docNumber);
    if (!idCheck.valid) return res.status(400).json({ error: idCheck.error });
    if (!b.buyer?.name || !Array.isArray(b.items) || !b.items.length) {
      return res
        .status(400)
        .json({ error: 'Datos del comprador e ítems del pedido son obligatorios.' });
    }
    const order = {
      id: uid('ord'),
      tenantId: found.tenant.id,
      orderNumber: `WEB-${new Date().getFullYear()}-${String(
        Math.floor(1000 + Math.random() * 9000)
      )}`,
      createdAt: new Date().toISOString(),
      status: 'PENDIENTE_FACTURAR',
      deliveryMethod: b.deliveryMethod || 'Envío Nacional / Delivery',
      buyer: {
        docType: b.buyer.docType || 'CEDULA',
        docNumber: idCheck.normalized,
        name: b.buyer.name.trim(),
        address: b.buyer.address || '',
        phone: b.buyer.phone || '',
        email: b.buyer.email || '',
      },
      items: b.items,
      paymentMethod: b.paymentMethod || 'PAGO_MOVIL',
      paymentReference: b.paymentReference || '',
      invoiceId: null,
    };
    found.db.onlineOrders.unshift(order);
    saveDb();
    res.status(201).json(order);
  }
);

// ============================================================================
// DOCUMENTOS FISCALES PA SNAT/2026/00093 + ENVÍO TRANSACCIONAL POR CORREO
// ============================================================================
app.get(
  '/api/tenants/:tenantId/documents',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const list = found.db.documents
      .filter((d) => d.tenantId === found.tenant.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(list);
  }
);

app.post(
  '/api/tenants/:tenantId/documents/:docId/send-email',
  requireAuth,
  requireTenantAccess,
  async (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;
    const doc = db.documents.find(
      (d) => d.id === req.params.docId && d.tenantId === tenant.id
    );
    if (!doc) {
      return res.status(404).json({ error: 'Documento fiscal no encontrado.' });
    }

    const toEmail = String(req.body?.email || doc.buyer?.email || '').trim();
    if (!toEmail) {
      return res
        .status(400)
        .json({ error: 'Ingresa un correo electrónico de destino para el cliente.' });
    }

    const originUrl =
      req.headers.origin || `http://${req.headers.host || 'localhost:4000'}`;
    const verifyUrl = `${originUrl}/?verificar=${encodeURIComponent(
      doc.controlNumber
    )}&rif=${encodeURIComponent(tenant.rif)}`;

    const totalText = doc.fiscal
      ? `$${doc.fiscal.totalsUsd.grandTotal.toFixed(
          2
        )} USD / Bs. ${doc.fiscal.totalsBs.grandTotal.toFixed(2)}`
      : doc.retentionInfo
      ? `Retenido: $${doc.retentionInfo.retainedUsd.toFixed(2)} USD`
      : '';

    const mail = await sendTransactionalEmail(db, {
      to: toEmail,
      tenantId: tenant.id,
      category: 'FISCAL_INVOICE',
      subject: `${doc.type} ${doc.documentNumber} (Ctrl ${doc.controlNumber}) — ${tenant.name}`,
      text:
        `Estimado(a) ${doc.buyer?.name},\n\n` +
        `${tenant.name} (${tenant.rif}) le envía su documento fiscal digital:\n` +
        `- Tipo: ${doc.type}\n` +
        `- N° Documento: ${doc.documentNumber}\n` +
        `- N° Control: ${doc.controlNumber}\n` +
        `- Fecha y Hora: ${doc.timestamp.fechaDDMMAAAA} ${doc.timestamp.horaExacta}\n` +
        `- Monto: ${totalText}\n` +
        `- Verificación Fiscal QR: ${verifyUrl}\n\n` +
        `Documento emitido conforme a la Providencia Administrativa SNAT/2026/00093.`,
    });

    doc.buyer.email = toEmail;
    saveDb();

    res.json({
      ok: true,
      deliveryStatus: mail.status,
      to: toEmail,
      message:
        mail.status === 'LOGGED_SANDBOX'
          ? `Correo fiscal registrado y despachado a ${toEmail} (Bandeja Outbox activa).`
          : `Correo fiscal enviado exitosamente a ${toEmail} (${mail.status}).`,
    });
  }
);

app.post(
  '/api/tenants/:tenantId/documents',
  requireAuth,
  requireTenantAccess,
  async (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const { db, tenant } = found;

    const issuerUser = db.users.find((u) => u.id === req.user.userId);
    if (!issuerUser || issuerUser.active === false) {
      return res
        .status(403)
        .json({ error: 'Tu usuario se encuentra desactivado.' });
    }

    const subCheck = checkSubscriptionAllowance(tenant);
    if (!subCheck.allowed) {
      return res.status(402).json({
        error: subCheck.error,
        code: subCheck.code,
      });
    }

    const b = req.body || {};
    const docType = b.type || 'FACTURA';

    if (
      issuerUser.role === 'CASHIER' &&
      (docType === 'NOTA_CREDITO' || docType === 'NOTA_DEBITO') &&
      !issuerUser.canIssueCreditNotes
    ) {
      return res.status(403).json({
        error:
          'Permiso denegado: Tu perfil de Cajero no está autorizado para anular facturas con Notas de Crédito/Débito. Solicita autorización al Gerente.',
      });
    }

    const effectiveBranchId =
      issuerUser.role === 'CASHIER' && issuerUser.assignedBranchId
        ? issuerUser.assignedBranchId
        : b.branchId;

    const branch =
      tenant.branches.find((br) => br.id === effectiveBranchId) ||
      tenant.branches[0];

    const timestamp = getVenezuelaTimestamp();
    const bcvRate = Number(b.bcvRate) > 0 ? Number(b.bcvRate) : getCurrentBcvRate().rate;

    const buyerCheck = validateBuyerId(
      b.buyer?.docType || 'CEDULA',
      b.buyer?.docNumber
    );
    if (!buyerCheck.valid) {
      return res.status(400).json({ error: buyerCheck.error });
    }
    if (!b.buyer?.name) {
      return res
        .status(400)
        .json({ error: 'Nombre o razón social del comprador requerido.' });
    }

    let relatedDocument = null;
    let origInvoiceObj = null;
    if (docType === 'NOTA_CREDITO' || docType === 'NOTA_DEBITO') {
      if (
        !b.relatedDocumentId &&
        (!b.relatedInvoiceNumber || !b.relatedControlNumber)
      ) {
        return res.status(400).json({
          error:
            'Las Notas de Crédito y Débito deben vincularse al número de factura y número de control original.',
        });
      }
      if (b.relatedDocumentId) {
        origInvoiceObj = db.documents.find(
          (d) => d.id === b.relatedDocumentId && d.tenantId === tenant.id
        );
        if (!origInvoiceObj) {
          return res.status(404).json({ error: 'Factura original no encontrada.' });
        }
        if (origInvoiceObj.type !== 'FACTURA') {
          return res.status(400).json({
            error: 'Solo se pueden emitir Notas de Crédito/Débito sobre una FACTURA.',
          });
        }
        relatedDocument = {
          documentId: origInvoiceObj.id,
          documentNumber: origInvoiceObj.documentNumber,
          controlNumber: origInvoiceObj.controlNumber,
          fechaEmision: origInvoiceObj.timestamp.fechaDDMMAAAA,
          reason: b.reason || 'Ajuste / Devolución conforme a PA SNAT/2026/00093',
        };
      } else {
        relatedDocument = {
          documentId: null,
          documentNumber: b.relatedInvoiceNumber,
          controlNumber: b.relatedControlNumber,
          fechaEmision: b.relatedFecha || timestamp.fechaDDMMAAAA,
          reason: b.reason || 'Ajuste / Devolución conforme a PA SNAT/2026/00093',
        };
      }
    }

    let dispatchInfo = null;
    if (docType === 'GUIA_DESPACHO') {
      if (!b.dispatchInfo?.reason || !b.dispatchInfo?.weight) {
        return res.status(400).json({
          error:
            'La Guía de Despacho requiere peso, volumen/capacidad y motivo del traslado (para alcabalas).',
        });
      }
      dispatchInfo = {
        reason: b.dispatchInfo.reason,
        weight: b.dispatchInfo.weight,
        volume: b.dispatchInfo.volume || 'N/A',
        capacity: b.dispatchInfo.capacity || 'N/A',
        driverName: b.dispatchInfo.driverName || '',
        vehiclePlate: b.dispatchInfo.vehiclePlate || '',
        destinationAddress:
          b.dispatchInfo.destinationAddress || b.buyer.address || '',
      };
    }

    let retentionInfo = null;
    let documentNumber = '';
    if (docType === 'RETENCION_IVA' || docType === 'RETENCION_ISLR') {
      const retentionSeq = tenant.nextRetentionSeq || 1;
      documentNumber = generateRetentionNumber(retentionSeq);
      const baseUsd = Number(b.retentionInfo?.taxableBaseUsd || 0);
      const ivaUsd = Number(b.retentionInfo?.ivaAmountUsd || 0);
      const pct = Number(
        b.retentionInfo?.percentage || (docType === 'RETENCION_IVA' ? 75 : 2)
      );
      if (baseUsd < 0 || ivaUsd < 0 || pct <= 0 || pct > 100) {
        return res
          .status(400)
          .json({ error: 'Montos o porcentaje de retención inválidos.' });
      }
      const retainedUsd =
        docType === 'RETENCION_IVA'
          ? round2(ivaUsd * (pct / 100))
          : round2(baseUsd * (pct / 100));

      retentionInfo = {
        comprobanteNumber: documentNumber,
        relatedInvoiceNumber: b.retentionInfo?.relatedInvoiceNumber || '',
        relatedControlNumber: b.retentionInfo?.relatedControlNumber || '',
        taxableBaseUsd: baseUsd,
        ivaAmountUsd: ivaUsd,
        percentage: pct,
        retainedUsd,
        retainedBs: round2(retainedUsd * bcvRate),
      };
    } else {
      const seq = getBranchSequenceForType(branch, docType);
      documentNumber = formatDocumentNumber(docType, branch.series, seq);
    }

    let fiscal = null;
    if (docType !== 'RETENCION_IVA' && docType !== 'RETENCION_ISLR') {
      if (!Array.isArray(b.items) || b.items.length === 0) {
        return res
          .status(400)
          .json({ error: 'Debe incluir al menos un producto o servicio.' });
      }

      if (docType === 'FACTURA') {
        for (const item of b.items) {
          if (item.productId) {
            const prod = db.products.find(
              (p) => p.id === item.productId && p.tenantId === tenant.id
            );
            const qty = Number(item.quantity || 0);
            if (prod && Number(prod.stock) < qty) {
              return res.status(400).json({
                error: `Stock insuficiente para "${prod.name}" (disponible: ${prod.stock} ${prod.unit}, solicitado: ${qty}).`,
              });
            }
          }
        }
      }

      let effectivePayments = b.payments;
      if (
        docType === 'FACTURA' &&
        (!Array.isArray(effectivePayments) || effectivePayments.length === 0)
      ) {
        const preview = calculateFiscalTotals({
          items: b.items,
          payments: [],
          bcvRate,
          taxCondition: tenant.taxCondition,
          igtfEnabled: false,
        });
        effectivePayments = [
          { method: 'PAGO_MOVIL', amountUsd: preview.totalsUsd.totalBeforeIgtf },
        ];
      }

      try {
        fiscal = calculateFiscalTotals({
          items: b.items,
          payments: effectivePayments || [],
          bcvRate,
          taxCondition: tenant.taxCondition,
          igtfEnabled: docType === 'FACTURA' ? tenant.igtfEnabled : false,
        });
      } catch (calcErr) {
        return res.status(400).json({ error: calcErr.message });
      }

      if (docType === 'FACTURA' && fiscal.totalsUsd.shortfall > 0.01) {
        return res.status(400).json({
          error: `Pago insuficiente: el total con impuestos/IGTF es $${fiscal.totalsUsd.grandTotal.toFixed(
            2
          )} y solo se registraron $${fiscal.totalsUsd.totalPaid.toFixed(
            2
          )} (faltan $${fiscal.totalsUsd.shortfall.toFixed(2)}).`,
        });
      }

      if (docType === 'NOTA_CREDITO' && origInvoiceObj) {
        const origCapUsd = Number(
          origInvoiceObj.fiscal?.totalsUsd?.totalBeforeIgtf ||
            origInvoiceObj.fiscal?.totalsUsd?.grandTotal ||
            0
        );
        const previousCreditNotes = db.documents.filter(
          (d) =>
            d.tenantId === tenant.id &&
            d.type === 'NOTA_CREDITO' &&
            d.relatedDocument?.documentId === origInvoiceObj.id
        );
        const alreadyCreditedUsd = previousCreditNotes.reduce(
          (sum, d) => sum + Number(d.fiscal?.totalsUsd?.totalBeforeIgtf || 0),
          0
        );
        const newCreditUsd = Number(fiscal.totalsUsd.totalBeforeIgtf || 0);

        if (alreadyCreditedUsd >= origCapUsd - 0.01) {
          return res.status(409).json({
            error: `La Factura ${origInvoiceObj.documentNumber} ya fue anulada en su totalidad mediante Nota de Crédito previa.`,
          });
        }
        if (alreadyCreditedUsd + newCreditUsd > origCapUsd + 0.02) {
          const remaining = round2(Math.max(0, origCapUsd - alreadyCreditedUsd));
          return res.status(409).json({
            error: `El monto de la Nota de Crédito ($${newCreditUsd.toFixed(
              2
            )}) excede el saldo acreditable restante de la factura original ($${remaining.toFixed(
              2
            )}).`,
          });
        }
      }
    }

    const draftDoc = {
      id: uid('doc'),
      tenantId: tenant.id,
      type: docType,
      fiscalStatus: 'VIGENTE',
      channel: b.channel || 'POS_CAJA',
      branchId: branch.id,
      branchName: branch.name,
      series: branch.series,
      documentNumber,
      createdAt: timestamp.iso,
      timestamp,
      immutable: true,
      issuedBy: {
        userId: issuerUser.id,
        name: issuerUser.name,
        email: issuerUser.email,
        role: issuerUser.role,
      },
      buyer: {
        docType: b.buyer.docType || 'CEDULA',
        docNumber: buyerCheck.normalized,
        name: b.buyer.name.trim(),
        address: b.buyer.address || '',
        phone: b.buyer.phone || '',
        email: b.buyer.email || '',
      },
      fiscal,
      relatedDocument,
      dispatchInfo,
      retentionInfo,
      notes: b.notes || '',
      onlineOrderId: b.onlineOrderId || null,
    };

    try {
      const stampResult = await stampWithDigitalPrinter(tenant, draftDoc, () => {
        const seq = tenant.nextControlSeq || 1;
        tenant.nextControlSeq = seq + 1;
        return formatControlNumber(seq);
      });

      if (docType === 'RETENCION_IVA' || docType === 'RETENCION_ISLR') {
        tenant.nextRetentionSeq = (tenant.nextRetentionSeq || 1) + 1;
      } else {
        incrementBranchSequenceForType(branch, docType);
      }

      if (tenant.subscription) {
        tenant.subscription.docsUsedThisPeriod =
          Number(tenant.subscription.docsUsedThisPeriod || 0) + 1;
        tenant.subscription.controlNumbersBalance = Math.max(
          0,
          Number(tenant.subscription.controlNumbersBalance || 0) - 1
        );
      }

      if (docType === 'FACTURA' && Array.isArray(b.items)) {
        for (const item of b.items) {
          const prod = db.products.find(
            (p) =>
              p.tenantId === tenant.id &&
              (p.id === item.productId || (item.code && p.code === item.code))
          );
          if (prod) {
            prod.stock = Math.max(
              0,
              round2(Number(prod.stock) - Number(item.quantity || 1))
            );
          }
        }
      }

      if (docType === 'NOTA_CREDITO') {
        if (b.restoreStock !== false && Array.isArray(b.items)) {
          for (const item of b.items) {
            const prod = db.products.find(
              (p) =>
                p.tenantId === tenant.id &&
                (p.id === item.productId || (item.code && p.code === item.code))
            );
            if (prod) {
              prod.stock = round2(
                Number(prod.stock || 0) + Number(item.quantity || 0)
              );
            }
          }
        }
        if (origInvoiceObj) {
          const origCapUsd = Number(
            origInvoiceObj.fiscal?.totalsUsd?.totalBeforeIgtf || 0
          );
          const prevCredited = db.documents
            .filter(
              (d) =>
                d.tenantId === tenant.id &&
                d.type === 'NOTA_CREDITO' &&
                d.relatedDocument?.documentId === origInvoiceObj.id
            )
            .reduce(
              (s, d) => s + Number(d.fiscal?.totalsUsd?.totalBeforeIgtf || 0),
              0
            );
          const totalNowCredited =
            prevCredited + Number(fiscal?.totalsUsd?.totalBeforeIgtf || 0);
          origInvoiceObj.fiscalStatus =
            totalNowCredited >= origCapUsd - 0.02
              ? 'ANULADA_NC'
              : 'DEVOLUCION_PARCIAL';
        }
      }

      if (b.onlineOrderId) {
        const ord = db.onlineOrders.find(
          (o) => o.id === b.onlineOrderId && o.tenantId === tenant.id
        );
        if (ord) {
          ord.status = 'FACTURADO';
          ord.invoiceId = draftDoc.id;
        }
      }

      const finalDoc = {
        ...draftDoc,
        controlNumber: stampResult.controlNumber,
        printerInfo: stampResult.printerInfo,
        transmissionStatus: stampResult.transmissionStatus,
        payloadJson: stampResult.payloadJson,
        xml: stampResult.xml,
      };

      // Si el comprador dejó su correo electrónico, se envía automáticamente copia fiscal al correo
      if (finalDoc.buyer.email) {
        await sendTransactionalEmail(db, {
          to: finalDoc.buyer.email,
          tenantId: tenant.id,
          category: 'FISCAL_INVOICE',
          subject: `${finalDoc.type} ${finalDoc.documentNumber} — ${tenant.name}`,
          text: `Documento ${finalDoc.documentNumber} (Control: ${finalDoc.controlNumber}) emitido conforme a PA SNAT/2026/00093.`,
        });
      }

      db.documents.unshift(finalDoc);
      saveDb();
      res.status(201).json(finalDoc);
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  }
);

app.put(
  '/api/tenants/:tenantId/documents/:docId',
  requireAuth,
  requireTenantAccess,
  (_req, res) => {
    res.status(403).json({
      error:
        'Prohibido por PA SNAT/2026/00093: No se puede editar un documento fiscal ya timbrado. Emita una Nota de Crédito o Débito vinculada.',
    });
  }
);

app.delete(
  '/api/tenants/:tenantId/documents/:docId',
  requireAuth,
  requireTenantAccess,
  (_req, res) => {
    res.status(403).json({
      error:
        'Prohibido por PA SNAT/2026/00093: No se puede eliminar un documento fiscal ya timbrado. Emita una Nota de Crédito para anularlo.',
    });
  }
);

// ============================================================================
// MÓDULO DE CONTINGENCIA (ART. 7 PA SNAT/2026/00093)
// ============================================================================
app.get(
  '/api/tenants/:tenantId/contingency',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const list = found.db.contingencyRecords
      .filter((r) => r.tenantId === found.tenant.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(list);
  }
);

app.post(
  '/api/tenants/:tenantId/contingency',
  requireAuth,
  requireTenantAccess,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const b = req.body || {};
    if (!b.paperInvoiceNumber || !b.paperControlNumber || !b.buyerName) {
      return res.status(400).json({
        error:
          'Número de factura física, N° de control del talonario y comprador son obligatorios.',
      });
    }

    const bcvRate = Number(b.bcvRate) > 0 ? Number(b.bcvRate) : getCurrentBcvRate().rate;
    const isFormal = found.tenant.taxCondition === 'FORMAL';
    const exentoUsd = round2(Number(b.exentoUsd || 0));
    const base16Usd = round2(Number(b.base16Usd || 0));
    const iva16Usd = isFormal ? 0 : round2(base16Usd * 0.16);
    const igtfUsd = isFormal ? 0 : round2(Number(b.igtfUsd || 0));

    const computedTotal = round2(exentoUsd + base16Usd + iva16Usd + igtfUsd);
    const totalUsd =
      computedTotal > 0 ? computedTotal : round2(Number(b.totalUsd || 0));

    if (totalUsd <= 0) {
      return res
        .status(400)
        .json({ error: 'El monto total de la factura de contingencia debe ser mayor a 0.' });
    }

    const record = {
      id: uid('cont'),
      tenantId: found.tenant.id,
      createdAt: new Date().toISOString(),
      incidentReason:
        b.incidentReason || 'Falla de servicio eléctrico / conectividad',
      incidentDate: b.incidentDate || getVenezuelaTimestamp().fechaDDMMAAAA,
      paperInvoiceNumber: b.paperInvoiceNumber.trim(),
      paperControlNumber: b.paperControlNumber.trim(),
      buyerDocNumber: (b.buyerDocNumber || 'V-00000000').trim().toUpperCase(),
      buyerName: b.buyerName.trim(),
      description:
        b.description || 'Venta registrada en talonario físico de contingencia',
      bcvRate,
      exentoUsd,
      base16Usd,
      iva16Usd,
      igtfUsd,
      totalUsd,
      totalBs: round2(totalUsd * bcvRate),
      status: 'PENDIENTE_ENVIO_IMPRENTA',
      sentAt: null,
      transmissionReceipt: null,
    };
    found.db.contingencyRecords.unshift(record);
    saveDb();
    res.status(201).json(record);
  }
);

app.post(
  '/api/tenants/:tenantId/contingency/:recordId/transmit',
  requireAuth,
  requireTenantAccess,
  requireTenantManager,
  (req, res) => {
    const found = getTenantOr404(req, res);
    if (!found) return;
    const rec = found.db.contingencyRecords.find(
      (r) => r.id === req.params.recordId && r.tenantId === found.tenant.id
    );
    if (!rec)
      return res
        .status(404)
        .json({ error: 'Registro de contingencia no encontrado.' });

    rec.status = 'REMITIDO_A_IMPRENTA_DIGITAL';
    rec.sentAt = new Date().toISOString();
    rec.transmissionReceipt = `CONT-ACK-${Date.now().toString().slice(-8)}`;
    saveDb();
    res.json(rec);
  }
);

const distDir = path.resolve(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  const engineInfo = getDatabaseEngineStatus();
  console.log(
    `FacturaVE SaaS (${engineInfo.engine} · PA 00093 Completo) corriendo en http://localhost:${PORT}`
  );
});
