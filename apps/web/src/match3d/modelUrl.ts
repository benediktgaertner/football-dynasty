/**
 * Versionierte Ladepfade der 3D-Dateien: ?v=<Inhalts-Hash> (vite.config.ts, beim Build berechnet). /models/* wird lange
 * im Browser zwischengespeichert – mit Version lädt ein Update sofort die neuen Modelle, unveränderte bleiben im Cache.
 */
declare const __MODEL_HASHES__: Record<string, string> | undefined;
const HASHES: Record<string, string> = typeof __MODEL_HASHES__ !== 'undefined' ? __MODEL_HASHES__ : {};

export function modelUrl(base: string, file: string): string {
  const h = HASHES[file];
  return h ? `${base}${file}?v=${h}` : base + file;
}

/** Stand der 3D-Dateien (Prüfung/Anzeige): kurzer Gesamt-Hash */
export const MODEL_REV = Object.keys(HASHES).sort().map((k) => HASHES[k]!.slice(0, 2)).join('') || 'dev';
