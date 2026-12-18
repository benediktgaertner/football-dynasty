import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Inhalts-Hash je 3D-Datei (public/models): die Ladepfade bekommen ?v=<hash>. /models/* wird lange zwischengespeichert –
 * ohne Version zeigte der Browser nach einem Update noch die alten Modelle (Fans, Tore, Stadion); unveränderte Dateien
 * bleiben im Cache.
 */
function modelHashes(): Record<string, string> {
  const dir = fileURLToPath(new URL('./public/models/', import.meta.url));
  const out: Record<string, string> = {};
  try {
    for (const f of readdirSync(dir)) out[f] = createHash('sha256').update(readFileSync(dir + f)).digest('hex').slice(0, 10);
  } catch { /* keine Modelle (Tests) */ }
  return out;
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __MODEL_HASHES__: JSON.stringify(modelHashes()) },
  envDir: '../../', // eine gemeinsame .env im Repo-Wurzelverzeichnis
  server: { port: 5173, host: true },
  build: { target: 'es2022', sourcemap: true },
  // Playwright-Tests (e2e/*.spec.ts) laufen getrennt: npm run e2e
  test: { exclude: ['**/node_modules/**', 'e2e/**'] },
});
