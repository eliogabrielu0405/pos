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

console.log('[Amplify Build] 1/4 Compilando frontend React/Vite...');
execSync('npx vite build', { cwd: rootDir, stdio: 'inherit' });

console.log('[Amplify Build] 2/4 Preparando estructura .amplify-hosting...');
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
    if (base.endsWith('.sqlite') || base.endsWith('.sqlite-wal') || base.endsWith('.sqlite-shm') || base === 'db.json') {
      return false;
    }
    return true;
  },
});

// Crear package.json mínimo de producción solo con dependencias del servidor Express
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

console.log('[Amplify Build] 3/4 Instalando dependencias ligeras de servidor en compute/default...');
execSync('npm install --omit=dev --no-audit --no-fund', {
  cwd: computeDir,
  stdio: 'inherit',
});

console.log('[Amplify Build] 4/4 Copiando deploy-manifest.json...');
fs.copyFileSync(
  path.join(rootDir, 'deploy-manifest.json'),
  path.join(outDir, 'deploy-manifest.json')
);

console.log('[Amplify Build] ✅ Empaquetado .amplify-hosting completado con éxito.');
