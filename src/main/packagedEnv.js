import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { app } from 'electron';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

/**
 * Packaged-safe environment & native SmartSpectra SDK bootstrap.
 * Must be imported at the very top of src/main/index.js BEFORE @smartspectra/node-sdk
 * so `.env` and unpacked Windows native DLLs resolve cleanly inside `app.asar`.
 */
const envCandidates = app.isPackaged
  ? [
      path.join(path.dirname(process.execPath), '.env'),
      path.join(app.getPath('userData'), '.env'),
    ]
  : [path.join(PROJECT_ROOT, '.env')];

for (const envPath of envCandidates) {
  try {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
    }
  } catch {
    // Ignore unreadable .env candidates and fall back to process.env.
  }
}

if (app.isPackaged && process.platform === 'win32' && !process.env.SMARTSPECTRA_CAPI_PATH) {
  const unpackedDir = path.join(
    process.resourcesPath,
    'app.asar.unpacked',
    'node_modules',
    '@smartspectra',
    'node-sdk-win32-x64'
  );
  const unpackedDll = path.join(unpackedDir, 'smartspectra_capi.dll');
  if (fs.existsSync(unpackedDll)) {
    process.env.SMARTSPECTRA_CAPI_PATH = unpackedDll;
    const currentPath = process.env.PATH || '';
    if (!currentPath.toLowerCase().includes(unpackedDir.toLowerCase())) {
      process.env.PATH = `${unpackedDir}${path.delimiter}${currentPath}`;
    }
  }
}
