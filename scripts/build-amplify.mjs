import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, '.amplify-hosting');
const staticDir = path.join(outDir, 'static');
const computeDir = path.join(outDir, 'compute', 'default');
const distDir = path.join(rootDir, 'dist');

console.log('[Amplify Build] 1/5 Compilando frontend React/Vite...');
execSync('npx vite build', { cwd: rootDir, stdio: 'inherit' });

console.log('[Amplify Build] 2/5 Preparando estructura .amplify-hosting...');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(staticDir, { recursive: true });
fs.mkdirSync(computeDir, { recursive: true });

// Copiar assets estáticos al CDN de Amplify
fs.cpSync(distDir, staticDir, { recursive: true });

// Copiar dist y server dentro del contenedor Compute (Express SSR/SPA + API)
fs.cpSync(distDir, path.join(computeDir, 'dist'), { recursive: true });
fs.cpSync(path.join(rootDir, 'server'), path.join(computeDir, 'server'), {
  recursive: true,
  filter: (src) => {
    const base = path.basename(src);
    if (
      base.endsWith('.sqlite') ||
      base.endsWith('.sqlite-wal') ||
      base.endsWith('.sqlite-shm') ||
      base === 'db.json'
    ) {
      return false;
    }
    return true;
  },
});

// Inyectar variables de entorno de AWS Amplify Console al contenedor Compute (.env)
// Nota: En Amplify SSR/Compute las variables definidas en la consola están disponibles en el build
// y deben pasarse al runtime del contenedor compute/default/.env
const RUNTIME_ENV_KEYS = [
  'FACTURAVE_SECRET',
  'DYNAMODB_TABLE',
  'DYNAMODB_REGION',
  'DYNAMODB_AUTO_CREATE',
  'DYNAMODB_ACCESS_KEY_ID',
  'DYNAMODB_SECRET_ACCESS_KEY',
];

const envLines = [];
for (const key of RUNTIME_ENV_KEYS) {
  if (process.env[key] !== undefined && String(process.env[key]).trim() !== '') {
    const safeVal = String(process.env[key]).replace(/\r?\n/g, '');
    envLines.push(`${key}="${safeVal}"`);
  }
}
if (envLines.length > 0) {
  fs.writeFileSync(path.join(computeDir, '.env'), envLines.join('\n') + '\n', 'utf8');
  console.log(
    `[Amplify Build] 3/5 Variables de entorno pasadas al runtime Compute (${envLines.length} variables).`
  );
} else {
  console.log('[Amplify Build] 3/5 Sin variables de entorno personalizadas en build.');
}

// Crear package.json mínimo de producción solo con dependencias del servidor Express + AWS DynamoDB SDK
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const serverDeps = {};
for (const depName of Object.keys(rootPkg.dependencies || {})) {
  if (!['react', 'react-dom', 'lucide-react'].includes(depName)) {
    serverDeps[depName] = rootPkg.dependencies[depName];
  }
}

const computePkg = {
  name: `${rootPkg.name}-compute`,
  version: rootPkg.version,
  type: 'module',
  dependencies: serverDeps,
};

fs.writeFileSync(
  path.join(computeDir, 'package.json'),
  JSON.stringify(computePkg, null, 2)
);

console.log('[Amplify Build] 4/5 Instalando dependencias de servidor + DynamoDB en compute/default...');
execSync('npm install --omit=dev --no-audit --no-fund', {
  cwd: computeDir,
  stdio: 'inherit',
});

console.log('[Amplify Build] 5/5 Copiando deploy-manifest.json...');
fs.copyFileSync(
  path.join(rootDir, 'deploy-manifest.json'),
  path.join(outDir, 'deploy-manifest.json')
);

console.log('[Amplify Build] ✅ Empaquetado .amplify-hosting + DynamoDB completado con éxito.');
