import crypto from 'node:crypto';

const TOKEN_SECRET =
  process.env.FACTURAVE_SECRET || 'facturave-pa00093-saas-secret-key-2026';

// Control básico de intentos fallidos de login por IP (anti fuerza bruta)
const loginAttempts = new Map();
const MAX_ATTEMPTS = 15;
const WINDOW_MS = 5 * 60 * 1000;

export function checkLoginRateLimit(ip) {
  const key = ip || 'local';
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.firstAt > WINDOW_MS) {
    return { allowed: true };
  }
  if (entry.count >= MAX_ATTEMPTS) {
    return {
      allowed: false,
      error: 'Demasiados intentos fallidos. Espera 5 minutos antes de reintentar.',
    };
  }
  return { allowed: true };
}

export function recordLoginFailure(ip) {
  const key = ip || 'local';
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.firstAt > WINDOW_MS) {
    loginAttempts.set(key, { count: 1, firstAt: now });
  } else {
    entry.count += 1;
  }
}

export function clearLoginFailures(ip) {
  loginAttempts.delete(ip || 'local');
}

/**
 * Hash seguro con crypto.scryptSync y sal aleatoria por usuario.
 * Mantiene compatibilidad hacia atrás con hashes legados sha256.
 */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash) return false;
  if (storedHash.startsWith('scrypt:')) {
    const [, salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return false;
    const derived = crypto.scryptSync(String(password), salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  }
  // Compatibilidad con cuentas existentes en db.json previo
  const legacy = crypto
    .createHash('sha256')
    .update(`fv_salt_${String(password)}`)
    .digest('hex');
  return legacy === storedHash;
}

export function signToken(payload) {
  const data = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 días
  };
  const encoded = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expected = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(encoded)
    .digest('base64url');
  if (sig !== expected) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const session = verifyToken(token);
  if (!session) {
    return res.status(401).json({ error: 'Sesión inválida o expirada. Inicia sesión.' });
  }
  req.user = session;
  next();
}

export function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'SUPER_ADMIN') {
    return res
      .status(403)
      .json({ error: 'Acceso exclusivo para el dueño / Super Admin del SaaS.' });
  }
  next();
}

export function requireTenantAccess(req, res, next) {
  const targetTenantId =
    req.params.tenantId || req.query.tenantId || req.body?.tenantId;
  if (!req.user) {
    return res.status(401).json({ error: 'No autenticado.' });
  }
  if (req.user.role === 'SUPER_ADMIN') {
    return next();
  }
  if (req.user.tenantId !== targetTenantId) {
    return res
      .status(403)
      .json({ error: 'No tienes permiso para acceder a otro comercio.' });
  }
  next();
}

export function requireTenantManager(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'No autenticado.' });
  }
  if (req.user.role === 'SUPER_ADMIN' || req.user.role === 'TENANT_ADMIN') {
    return next();
  }
  return res.status(403).json({
    error:
      'Permiso restringido: Esta acción requiere perfil de Gerente / Administrador del comercio.',
  });
}
