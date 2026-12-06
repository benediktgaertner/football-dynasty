import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { StadiumDesign } from '../lib/matchClient';
import {
  MOW_LABEL, SHAPE_LABEL, SIDE_LABEL, STAND_SIDES, autoTiers, resolveDesign, stadiumLayout, toStoredDesign,
  type MowPattern, type ResolvedDesign, type StadiumShape, type StandSide,
} from '../match3d/stadiumLayout';
import { STADIUM_TYPES, stadiumTypeFor, typedDesign } from '../match3d/stadiumTypes';
import { Button, Card, TextInput } from './ui';

// three.js nur laden, wenn der Editor sichtbar ist
const Stadium3D = lazy(() => import('../match3d/Stadium3D'));

/** Form ⇒ Stil der 2D-Ansicht (bleibt stimmig) */
const SHAPE_STYLE: Record<StadiumShape, ResolvedDesign['style']> = { bowl: 'arena', box: 'modern', open: 'classic' };
const HEIGHT_LABEL = ['sehr niedrig', 'niedrig', 'mittel', 'hoch', 'sehr hoch'];
type View = 'oblique' | 'top' | 'tv';

const fmt = (n: number) => n.toLocaleString('de-DE');

/**
 * Kostenloser Stadioneditor (rein optisch): drehbares 3D-Modell – derselbe Bau wie im Live-Spiel –
 * mit Form, Tribünenseiten (vorhanden/Höhe/Ränge), Rasen, Linien, Netz und Farben.
 * Die Größe kommt ausschließlich aus der Kapazität (Ausbau unter Finanzen); das Design verteilt sie nur.
 */
export function StadiumDesigner({ name, capacity, attendance, design, homeColors, onSave, worldId, expansion, clubId = null }: {
  name: string; capacity: number; attendance: number | null; design: StadiumDesign; homeColors: [string, string];
  /** Verein: Stadiontyp (stabil aus Vereins-ID und Größe, solange nicht im Editor festgelegt) und Rasenprofil */
  clubId?: string | null;
  onSave: (name: string, design: StadiumDesign) => Promise<void>;
  worldId?: string;
  /** nächste Ausbaustufe (bestehende Kosten aus dem Ausbau-Angebot) */
  expansion?: { capacity: number; cost: number | null } | null;
}) {
  const [n, setN] = useState(name);
  // Typ: gespeichert oder automatisch; das Design startet mit den Vorgaben des Typs (wie im Spiel)
  const autoType = stadiumTypeFor(clubId, capacity, design);
  const [typeId, setTypeId] = useState(autoType.id);
  const [d, setD] = useState<ResolvedDesign>(() => resolveDesign(typedDesign(design, autoType)));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState(attendance ? Math.min(1, attendance / capacity) : 0.75);
  const [showExpansion, setShowExpansion] = useState(false);
  const [view, setView] = useState<{ kind: View; n: number }>({ kind: 'oblique', n: 0 });
  useEffect(() => {
    const t = stadiumTypeFor(clubId, capacity, design);
    setN(name); setTypeId(t.id); setD(resolveDesign(typedDesign(design, t)));
  }, [name, design, clubId, capacity]);
  /** anderer Typ: Form, Seiten, Farben und Dach vom Typ; Rasen, Linien und Netz bleiben */
  const pickType = (id: number) => {
    const t = STADIUM_TYPES.find((x) => x.id === id) ?? autoType;
    setTypeId(t.id);
    setD((x) => ({ ...resolveDesign(typedDesign({ type: t.id }, t)), grass: x.grass, mow: x.mow, lines: x.lines, net: x.net, net2: x.net2, club_colors: x.club_colors }));
  };
  const set = (p: Partial<ResolvedDesign>) => setD((x) => ({ ...x, ...p }));
  const setSide = (k: StandSide, p: Partial<ResolvedDesign['sides'][StandSide]>) => setD((x) => {
    const sides = { ...x.sides, [k]: { ...x.sides[k], ...p } };
    // mindestens eine Tribüne
    if (!STAND_SIDES.some((s) => sides[s].on)) return x;
    return { ...x, sides };
  });
  const cap = showExpansion && expansion ? expansion.capacity : capacity;
  // gespeichert wird mit Typ (Architektur, Dachseiten und Eröffnungskamera bleiben so, wie im Editor gesehen)
  const stored = useMemo(() => ({ ...toStoredDesign(d), type: typeId }), [d, typeId]);
  const layout = useMemo(() => stadiumLayout(d, cap), [d, cap]);
  const fmtEuro = (v: number) => v.toLocaleString('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const seg = (on: boolean) => `min-h-11 rounded-lg px-2 text-sm font-semibold ${on ? 'bg-gold text-ink' : 'bg-olive-800 text-cream-dim hover:text-cream'}`;
  const color = (label: string, value: string, onChange: (v: string) => void, testId?: string) => (
    <label className="flex flex-col gap-1 text-sm">{label}
      <input type="color" value={value} data-testid={testId} onChange={(e) => onChange(e.target.value)} className="h-10 w-full cursor-pointer rounded-lg border border-olive-600 bg-transparent" />
    </label>
  );
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h2 className="display text-2xl font-bold uppercase">Stadiondesign</h2>
        <span className="text-sm text-cream-dim">kostenlos · rein optisch (kein Einfluss auf Kosten, Plätze, Stärke oder Heimvorteil)</span>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div>
          <div className="relative overflow-hidden rounded-xl bg-[#15191a]" style={{ aspectRatio: '16 / 10' }} data-testid="stadium-editor-3d">
            <Suspense fallback={<div className="grid h-full place-items-center text-sm text-cream-dim">3D-Modell wird geladen …</div>}>
              <Stadium3D design={stored} capacity={cap} fill={preview} homeColor={homeColors[0]} awayColor="#e5e7eb" view={view} clubId={clubId} className="h-full w-full" />
            </Suspense>
            <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/50 px-2 py-1 text-xs text-cream">Ziehen: drehen · Mausrad / zwei Finger: zoomen</div>
            <div className="absolute right-2 top-2 flex gap-1">
              {([['oblique', 'Schräg'], ['top', 'Oben'], ['tv', 'TV']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setView((v) => ({ kind: k, n: v.n + 1 }))} className="min-h-9 rounded-lg bg-black/55 px-3 text-xs font-semibold text-cream hover:bg-black/75">{l}</button>
              ))}
            </div>
          </div>
          <label className="mt-2 flex items-center gap-3 text-sm text-cream-dim">Vorschau-Auslastung
            <input type="range" min={0.1} max={1} step={0.05} value={preview} onChange={(e) => setPreview(Number(e.target.value))} className="flex-1 accent-[var(--fd-accent)]" />
            <span className="w-12 text-right tabular-nums">{Math.round(preview * 100)} %</span>
          </label>
          {expansion && (
            <label className="mt-1 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={showExpansion} onChange={(e) => setShowExpansion(e.target.checked)} className="h-5 w-5 accent-[var(--fd-accent)]" />
              Nach dem nächsten Ausbau ansehen ({fmt(expansion.capacity)} Plätze{expansion.cost ? ` · ${fmtEuro(expansion.cost)}` : ''}, Ausbau oben unter „Stadion“)
            </label>
          )}
          <p className="mt-1 text-xs text-cream-dim" data-testid="stadium-editor-stats">
            {fmt(cap)} Plätze{showExpansion ? ' (nach Ausbau)' : ''} · gezeichnet {fmt(layout.seats)} Sitze · {STAND_SIDES.filter((k) => d.sides[k].on || layout.added.includes(k)).map((k) => `${SIDE_LABEL[k]} ${layout.rows[k]} Reihen/${layout.tiers[k]} ${layout.tiers[k] === 1 ? 'Rang' : 'Ränge'}`).join(' · ')}
          </p>
          {layout.added.length > 0 && (
            <p className="text-xs text-amber-300" data-testid="stadium-editor-added">
              Für {fmt(cap)} Plätze reichen die gewählten Tribünen nicht – {layout.added.map((k) => SIDE_LABEL[k]).join(' und ')} {layout.added.length === 1 ? 'wird' : 'werden'} zusätzlich gebaut. Höher bauen oder die Seite selbst gestalten.
            </p>
          )}
          <p className="text-xs text-cream-dim">Im Spiel entspricht die Fanmenge der echten Zuschauerzahl{attendance ? ` (zuletzt ${fmt(attendance)})` : ''}. Höhe und Ränge verteilen nur die vorhandenen Plätze – mehr Plätze gibt es über den Ausbau.</p>
        </div>
        <div className="space-y-3">
          <label className="block text-sm">Stadionname<TextInput value={n} maxLength={40} onChange={(e) => setN(e.target.value)} /></label>
          <label className="block text-sm">Stadiontyp (Architektur, Dächer, Flutlicht)
            <select data-testid="stadium-type" value={typeId} onChange={(e) => pickType(Number(e.target.value))}
              className="mt-1 min-h-11 w-full rounded-lg border border-olive-600 bg-olive-900 px-2 text-sm">
              {STADIUM_TYPES.map((t) => (
                <option key={t.id} value={t.id}>{t.id}. {t.name} ({t.band}){t.id === autoType.id && typeof design.type !== 'number' ? ' – bisher automatisch' : ''}</option>
              ))}
            </select>
          </label>
          <div>
            <p className="mb-1 text-sm">Form</p>
            <div className="grid grid-cols-3 gap-1">
              {(['bowl', 'box', 'open'] as const).map((s) => (
                <button key={s} type="button" data-testid={`shape-${s}`} onClick={() => set({ shape: s, style: SHAPE_STYLE[s] })} className={seg(d.shape === s)}>{SHAPE_LABEL[s]}</button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-sm">Tribünen</p>
            {STAND_SIDES.map((k) => (
              <div key={k} className="rounded-lg bg-olive-800/60 p-2" data-testid={`side-${k}`}>
                <div className="flex items-center gap-2">
                  <label className="flex flex-1 items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" checked={d.sides[k].on} onChange={(e) => setSide(k, { on: e.target.checked })} className="h-5 w-5 accent-[var(--fd-accent)]" />
                    {SIDE_LABEL[k]}
                  </label>
                  <select value={d.sides[k].tiers} disabled={!d.sides[k].on} onChange={(e) => setSide(k, { tiers: Number(e.target.value) })} aria-label={`Ränge ${SIDE_LABEL[k]}`}
                    className="min-h-9 rounded-lg border border-olive-600 bg-olive-900 px-2 text-sm disabled:opacity-40">
                    <option value={0}>Ränge: automatisch ({autoTiers(cap)})</option>
                    <option value={1}>1 Rang</option><option value={2}>2 Ränge</option><option value={3}>3 Ränge</option>
                  </select>
                </div>
                <label className={`mt-1 flex items-center gap-2 text-xs text-cream-dim ${d.sides[k].on ? '' : 'opacity-40'}`}>Höhe
                  <input type="range" min={1} max={5} step={1} value={d.sides[k].h} disabled={!d.sides[k].on} onChange={(e) => setSide(k, { h: Number(e.target.value) })} className="flex-1 accent-[var(--fd-accent)]" aria-label={`Höhe ${SIDE_LABEL[k]}`} />
                  <span className="w-20 text-right">{HEIGHT_LABEL[d.sides[k].h - 1]}</span>
                </label>
              </div>
            ))}
            <p className="text-xs text-cream-dim">Ränge erscheinen erst, wenn eine Tribüne genug Reihen hat (mind. 7 je Rang). Ecken schließen bei „Arena“ und „Geschlossen“, wenn beide Nachbarseiten stehen.</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {color('Rasen', d.grass, (v) => set({ grass: v }), 'grass-color')}
            {color('Linien', d.lines, (v) => set({ lines: v }))}
          </div>
          <div>
            <p className="mb-1 text-sm">Mähmuster</p>
            <div className="grid grid-cols-3 gap-1">
              {(['cross', 'length', 'check'] as const).map((m: MowPattern) => (
                <button key={m} type="button" data-testid={`mow-${m}`} onClick={() => set({ mow: m })} className={seg(d.mow === m)}>{MOW_LABEL[m]}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {color('Netz', d.net, (v) => set({ net: v }))}
            <div className="flex flex-col gap-1 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={d.net2 !== null} onChange={(e) => set({ net2: e.target.checked ? homeColors[0] : null })} className="h-5 w-5 accent-[var(--fd-accent)]" />zweifarbig gestreift</label>
              {d.net2 !== null && <input type="color" value={d.net2} onChange={(e) => set({ net2: e.target.value })} aria-label="Zweite Netzfarbe" className="h-10 w-full cursor-pointer rounded-lg border border-olive-600 bg-transparent" />}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {color('Tribünen', d.stand, (v) => set({ stand: v }))}
            {color('Sitze', d.seat, (v) => set({ seat: v }))}
            {color('Banden/Dach', d.accent, (v) => set({ accent: v }))}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.club_colors} onChange={(e) => set({ club_colors: e.target.checked })} className="h-5 w-5 accent-[var(--fd-accent)]" />Fans in Vereinsfarben (freie Sitze in Sitzfarbe)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.roof} onChange={(e) => set({ roof: e.target.checked })} className="h-5 w-5 accent-[var(--fd-accent)]" />Dach</label>
          <div className="flex gap-2">
            <Button className="flex-1" busy={busy} data-testid="stadium-save" onClick={() => void (async () => {
              setBusy(true); setMsg(null);
              try { await onSave(n, stored); setMsg('Gespeichert – gilt ab dem nächsten Spiel.'); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
            })()}>Design speichern</Button>
            <Button variant="ghost" onClick={() => pickType(typeId)}>Standard</Button>
          </div>
          {msg && <p className="text-sm text-cream-dim" data-testid="stadium-save-msg">{msg}</p>}
          {worldId && <Link to={`/w/${worldId}/fankultur`} className="block rounded-lg border border-olive-600 px-3 py-2 text-sm font-semibold text-gold hover:bg-olive-800">Fankultur & Musik: Fahnen, Choreos, Ultras, Hymnen →</Link>}
        </div>
      </div>
    </Card>
  );
}
