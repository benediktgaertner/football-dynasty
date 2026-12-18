/**
 * 50 Fußballertypen auf gemeinsamer Basis (Statur, Kopf, Gesicht, Haut, Frisur, Bart, Ausrüstung).
 * Jeder Kaderspieler bekommt über einen stabilen Hash seiner ID einen Typ plus kleine Eigenheiten.
 * Vereinsfarben und Rückennummern kommen aus den Teamdaten (siehe teamKit).
 */
import { colorDistance, readableTextColor } from '@fd/shared';

export const SKIN = ['#f3d5bd', '#e9bd9b', '#dba47f', '#c78a63', '#a9704c', '#8c5a3c', '#6c432b', '#4b2f1f'];
export const HAIR_COLORS = ['#15110f', '#2c1e15', '#4b3122', '#7b5536', '#b8925b', '#ddd0aa', '#8d3f1d', '#8c8884'];
export const BOOTS: Array<[string, string]> = [
  ['#141414', '#f2f2f2'], ['#f4f4f4', '#1a1a1a'], ['#e8ff2a', '#141414'], ['#ff6a1a', '#1a1a1a'],
  ['#1e64ff', '#f2f2f2'], ['#d81e2c', '#f2f2f2'], ['#b9c0c8', '#202020'], ['#ff4fa3', '#1a1a1a'],
];
export const BUILD_NAMES = ['athletisch', 'schlaksig', 'kompakt', 'hüne', 'wendig', 'kraftpaket', 'kräftig', 'lang'];
export const HAIR_NAMES = ['Glatze', 'Rasiert', 'Kurz', 'Tolle', 'Seitenscheitel', 'Mittellang', 'Afro', 'Dutt', 'Zopf', 'Lang', 'Irokese', 'Locken', 'Dreadlocks', 'Flattop', 'Stachelig', 'Geheimratsecken'];
export const BEARD_NAMES = ['ohne', 'Stoppeln', 'Dreitage', 'Vollbart', 'Kinnbart', 'Schnauzer', 'langer Bart'];

export interface PlayerType {
  id: number;
  build: number;      // 0..7 Statur (eigenes Skelett)
  height: number;     // Gesamtskalierung
  head: number;       // 0..3 Kopfform
  headScale: number;
  face: number;       // 0..3 Gesichtszüge
  skin: number;       // Index SKIN
  hair: number;       // 0..15
  hairColor: number;  // Index HAIR_COLORS
  beard: number;      // 0..6
  boots: number;      // Index BOOTS
  sleeves: 'short' | 'long';
  socks: 'band' | 'plain' | 'low';
  fit: number;        // 0 eng … 1 weit
}

/** Kuratierte Basis: über teilerfremde Schrittweiten verteilt, dann gezielt nachgeschärft. */
function makeTypes(): PlayerType[] {
  const out: PlayerType[] = [];
  const heights = [1.0, 0.97, 1.03, 0.95, 1.05, 0.99, 1.01, 0.96, 1.04, 0.98];
  for (let i = 0; i < 50; i++) {
    const skin = (i * 3 + Math.floor(i / 8)) % 8;
    let hair = (i * 5 + 1) % 16;
    let hairColor = (i * 7 + 3) % 8;
    // Plausiblere Haarfarben: auf dunkler Haut überwiegend dunkles Haar, grau nur bei wenigen
    if (skin >= 5 && hairColor >= 3 && hairColor !== 5) hairColor = i % 3 === 0 ? 1 : 0;
    if (hairColor === 7 && i % 4 !== 0) hairColor = 2;
    if (hair === 6 || hair === 12) hairColor = Math.min(hairColor, i % 2 === 0 ? 0 : 2);
    let beard = (i * 3 + 2) % 7;
    if (i % 5 === 1) beard = 0;
    if (hair === 15 && beard === 0) beard = 2;
    out.push({
      id: i,
      build: (i * 3 + Math.floor(i / 16)) % 8,
      height: heights[i % 10]! * (1 + ((i * 7) % 5 - 2) * 0.006),
      head: (i * 5 + Math.floor(i / 4)) % 4,
      headScale: 0.97 + ((i * 11) % 7) * 0.01,
      face: (i * 3 + 1) % 4,
      skin,
      hair,
      hairColor,
      beard,
      boots: (i * 5 + 3) % 8,
      sleeves: i % 6 === 2 || i % 11 === 7 ? 'long' : 'short',
      socks: i % 7 === 3 ? 'low' : i % 3 === 0 ? 'plain' : 'band',
      fit: ((i * 13) % 5) / 4,
    });
  }
  return out;
}

export const PLAYER_TYPES: PlayerType[] = makeTypes();

/** FNV-1a: stabil über Sitzungen und Geräte. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Stabiles Aussehen eines Kaderspielers: Grundtyp plus kleine eigene Abweichungen. */
export function appearanceFor(playerId: string): PlayerType {
  const h = hashId(playerId);
  const base = PLAYER_TYPES[h % 50]!;
  const h2 = hashId(playerId + '#');
  return {
    ...base,
    height: base.height * (1 + (((h2 >>> 3) % 9) - 4) * 0.004),
    boots: (h2 >>> 8) % 3 === 0 ? (h2 >>> 12) % 8 : base.boots,
  };
}

export interface TeamKit {
  shirt: string; shirt2: string; pattern: 'solid' | 'stripes' | 'hoops' | 'halves' | 'sash';
  shorts: string; socks: string; sockBand: string; number: string; trim: string;
}

const GK_COLORS = ['#c6ff2e', '#ffd21f', '#ff7b1c', '#151515', '#7b3fd6', '#35c6f4', '#e62f8f', '#8f9aa6'];

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * f))));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** Trikot der Feldspieler aus Teamdaten. displayColor = Darstellungsfarbe nach Farbkonfliktregel. */
export function teamKit(team: { color: string; colorAlt: string; kit: { pattern: string; primary: string; secondary: string } | null }, displayColor: string): TeamKit {
  const clash = displayColor.toLowerCase() !== (team.kit?.primary ?? team.color).toLowerCase() && displayColor.toLowerCase() !== team.color.toLowerCase();
  const primary = clash ? displayColor : (team.kit?.primary ?? team.color);
  let secondary = clash ? (colorDistance(displayColor, team.colorAlt) > 150 ? team.colorAlt : readableTextColor(displayColor) === '#FFFFFF' ? '#f4f4f4' : '#1b1b1b') : (team.kit?.secondary ?? team.colorAlt);
  if (colorDistance(secondary, primary) < 60) secondary = readableTextColor(primary) === '#FFFFFF' ? '#f4f4f4' : '#1b1b1b';
  const pattern = (clash ? 'solid' : (team.kit?.pattern ?? 'solid')) as TeamKit['pattern'];
  return {
    shirt: primary, shirt2: secondary, pattern,
    shorts: secondary, socks: primary, sockBand: secondary,
    number: readableTextColor(primary), trim: secondary,
  };
}

/** Schiedsrichter: Schwarz, bei Farbnähe zu Feldspielern oder Torhütern Gelb, Grün oder Rot (wie im echten Spielbetrieb). */
export function refereeKit(kits: TeamKit[]): TeamKit {
  const avoid = kits.flatMap((k) => [k.shirt, k.shorts]);
  const score = (c: string) => Math.min(...avoid.map((a) => colorDistance(c, a)));
  const c = ['#151515', '#f2d22e', '#22a04b', '#d7322b'].find((x) => score(x) > 110) ?? '#151515';
  const dark = readableTextColor(c) === '#FFFFFF';
  return { shirt: c, shirt2: c, pattern: 'solid', shorts: '#111111', socks: '#151515', sockBand: dark ? '#2a2a2a' : c, number: dark ? '#f4f4f4' : '#151515', trim: dark ? '#2a2a2a' : '#151515' };
}

/** Torwartfarbe mit größtem Abstand zu beiden Teams (und zum gegnerischen Torwart). */
export function keeperKits(home: TeamKit, away: TeamKit): [TeamKit, TeamKit] {
  const score = (c: string, avoid: string[]) => Math.min(...avoid.map((a) => colorDistance(c, a)));
  const avoid = [home.shirt, away.shirt, home.shorts, away.shorts, '#3c7a3a'];
  const sorted = [...GK_COLORS].sort((a, b) => score(b, avoid) - score(a, avoid));
  const a = sorted[0]!;
  const b = sorted.find((c) => colorDistance(c, a) > 180) ?? sorted[1]!;
  const mk = (c: string): TeamKit => ({ shirt: c, shirt2: shade(c, 0.7), pattern: 'solid', shorts: shade(c, 0.55), socks: c, sockBand: shade(c, 0.6), number: readableTextColor(c), trim: shade(c, 0.6) });
  return [mk(a), mk(b)];
}
