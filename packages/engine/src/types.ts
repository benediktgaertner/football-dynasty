import type { AdvancedOptions, Position, TacticalProfileName, TeamInstructions } from '@fd/shared';
import { MATCH_PLAYBACK_SPEED } from '@fd/shared';

/** Spielfeld in Metern. Heimteam spielt Richtung +x, Gastteam Richtung −x. */
export const PITCH_LENGTH = 105;
export const PITCH_WIDTH = 68;
/**
 * Zeitmodell (komplette Partie sehen, natürliches Bewegungstempo, ca. 2:45 min je Halbzeit):
 * 1. Bewegung: jeder Tick ist 0,1 s Bewegungszeit (TICK_SECONDS). Laufen, Pässe, Schüsse folgen
 *    echter Physik und werden mit PLAYBACK_SPEED = 1,1 abgespielt (90,9 ms Echtzeit je Tick; gezeigtes
 *    Höchsttempo ≤ ca. 34 km/h, weil die Engine höchstens 8,6 m/s läuft).
 *    Der Server kann die Wiedergabe beschleunigen (Tempo 2×/4×, gegen Menschen nur mit Zustimmung beider).
 * 2. Spieluhr: läuft schneller als die Bewegung – CLOCK_SECONDS_PER_TICK = 1,5 s Spielzeit je Tick.
 *    3.600 Ticks = 90 Spielminuten = 327 s Echtzeit (163,6 s je Halbzeit). Fitness, Einsatzminuten
 *    und alle minutenbasierten Regeln laufen über die Spieluhr.
 * 3. Wiedergabe: durchgehend, ohne Szenensprünge. Der Server ist autoritativ und rechnet im Gleichschritt.
 */
export const TICK_SECONDS = 0.1;
export const CLOCK_SECONDS_PER_TICK = 1.5;
export const TICKS_PER_HALF = 1800;
export const TOTAL_TICKS = TICKS_PER_HALF * 2;
export const PLAYBACK_SPEED = MATCH_PLAYBACK_SPEED;
export const MATCH_REAL_SECONDS = Math.round((TOTAL_TICKS * TICK_SECONDS) / PLAYBACK_SPEED);
/** Erlaubte Wiedergabe-Beschleunigungen (Server-Uhr, für alle Clients gleich) */
export const MATCH_TEMPOS = [1, 2, 4] as const;
/** Echtzeit je Tick während der Wiedergabe */
export const PLAYBACK_MS_PER_TICK = (TICK_SECONDS * 1000) / PLAYBACK_SPEED;

export type Side = 'home' | 'away';

export interface EnginePlayerInput {
  id: string;
  shirt: number;
  name: string; // Nachname für Anzeige
  main_position: Position;
  secondary_positions: Position[];
  overall: number;
  fitness: number;
  kind: 'outfield' | 'goalkeeper';
  attributes: Record<string, number>;
  unavailable?: boolean;
}

export interface ProfileInput {
  formation_code: string;
  slots: Array<{ slotIndex: number; position: Position; x: number; y: number; playerId: string | null }>;
  team_instructions: TeamInstructions;
  advanced_options: AdvancedOptions;
  instructions: Record<string, string[]>;
}

export interface ClubSettingsInput {
  active_profile: TacticalProfileName;
  auto_substitutions: boolean;
  auto_switch_enabled: boolean;
  auto_switch_minute: number | null;
  auto_switch_when_trailing: TacticalProfileName | null;
  auto_switch_when_leading: TacticalProfileName | null;
  corner_routine: 'short' | 'near_post' | 'far_post' | 'penalty_spot';
  defensive_set_piece: 'zonal' | 'man' | 'mixed';
}

export interface TeamInput {
  clubId: string;
  name: string;
  shortName: string;
  color: string;
  colorAlt: string;
  /** human = Manager steuert live (Automatik nur, wenn aktiviert); ai = KI-Manager (K2) */
  control: 'human' | 'ai';
  squad: EnginePlayerInput[];
  profiles: Record<TacticalProfileName, ProfileInput>;
  settings: ClubSettingsInput;
  setPieces: Partial<Record<'free_kick' | 'penalty' | 'corner_left' | 'corner_right' | 'throw_in' | 'target_man', string[]>>;
}

export interface MatchSetup {
  seed: string;
  home: TeamInput;
  away: TeamInput;
  /** I5: zusätzlicher Heimvorteil 0 … 0,04 (aus Auslastung/Stadiongröße); 0 bei neutralem Platz */
  homeAdvantage: number;
}

export type MatchCommand =
  | { kind: 'profile'; name: TacticalProfileName }
  | { kind: 'settings'; team_instructions: Partial<TeamInstructions> }
  | { kind: 'sub'; outId: string; inId: string }
  | { kind: 'move'; playerId: string; x: number; y: number }
  | { kind: 'instructions'; playerId: string; codes: string[] }
  | { kind: 'set_piece'; role: 'free_kick' | 'penalty' | 'corner' | 'throw_in'; playerId: string }
  /** nur Server-intern (E4: Manager abwesend/zurück) – wird für Replays protokolliert */
  | { kind: 'autopilot'; on: boolean };

export interface MatchEvent {
  tick: number;
  minute: number;
  type:
    | 'kickoff' | 'goal' | 'shot' | 'save' | 'miss' | 'woodwork' | 'yellow' | 'second_yellow' | 'red' | 'foul'
    | 'injury' | 'sub' | 'halftime' | 'fulltime' | 'corner' | 'offside' | 'penalty' | 'free_kick' | 'tactic' | 'chance';
  side: Side | null;
  playerId?: string;
  otherId?: string;
  text: string;
  xg?: number;
}

export interface PlayerMatchStats {
  playerId: string;
  side: Side;
  minutes: number;
  goals: number;
  assists: number;
  shots: number;
  shotsOnTarget: number;
  xg: number;
  passes: number;
  passesCompleted: number;
  tacklesWon: number;
  interceptions: number;
  saves: number;
  fouls: number;
  yellow: number;
  red: boolean;
  injured: boolean;
  fitnessStart: number;
  fitnessEnd: number;
  rating: number;
}

export interface TeamMatchStats {
  goals: number;
  shots: number;
  shotsOnTarget: number;
  xg: number;
  passes: number;
  passesCompleted: number;
  possessionTicks: number;
  fouls: number;
  corners: number;
  offsides: number;
  yellow: number;
  red: number;
  subsUsed: number;
  subWindowsUsed: number;
}

export interface Snapshot {
  tick: number;
  /** Spieluhr in Sekunden Fußballzeit */
  clock: number;
  minute: number;
  phase: 'pre' | 'first' | 'second' | 'end';
  score: [number, number];
  /** x, y, Höhe (m) */
  ball: [number, number, number];
  possession: Side | null;
  /** Ballführender Spieler */
  carrier: string | null;
  /** 0–1: wie gefährlich die Szene gerade ist (Regie verlangsamt gefährliche Szenen) */
  intensity: number;
  /** [id, x, y] je Spieler auf dem Platz */
  players: Array<[string, number, number]>;
  red: [number, number];
  activeProfile: [TacticalProfileName, TacticalProfileName];
  /** Art des fliegenden Balls (Darstellung): flach, hoch, Steilpass, Flanke, Schuss, Standard */
  ballKind?: 'ground' | 'lofted' | 'through' | 'cross' | 'shot' | 'set_piece' | null;
  /** Standard in Vorbereitung (Ecke, Freistoß mit Mauer, Elfmeter) */
  setPiece?: { kind: 'corner' | 'free_kick' | 'penalty'; side: 'home' | 'away'; wall: string[]; /** vorgesehener Schütze */ taker?: string } | null;
  /** Laufender Ballflug (3D-Darstellung): Abspiel- und Ankunftstick, Start/Ziel in Platzkoordinaten */
  flight?: FlightInfo | null;
  /**
   * Sichtbarer Neustart von der Unterbrechung bis zur Ausführung (3D-Darstellung): Anstoß, Abstoß, Einwurf;
   * Ausführender und Ausführungsort (Platzkoordinaten; beim Einwurf die Stelle, an der der Ball die Linie überquert hat)
   */
  restart?: { kind: 'kickoff' | 'goal_kick' | 'throw_in'; side: 'home' | 'away'; taker?: string; spot: [number, number] } | null;
  /** Ballkontakte der letzten Ticks [tick, Spieler-ID, Art] – Client entfernt Doppelte */
  touches?: Array<[number, string, TouchKind]>;
}

/** Art eines Ballkontakts (Abspiel oder Annahme/Abwehr) */
export type TouchKind =
  | 'pass' | 'shot' | 'header' | 'cross' | 'throw'          // Ball verlässt den Spieler (Beginn eines Flugs)
  | 'control' | 'tackle' | 'intercept' | 'clear'           // Feldspieler übernimmt/klärt
  | 'save' | 'catch' | 'parry' | 'block'                   // Torwart/Blocker
  | 'slide' | 'slide_block';                               // Grätsche (freier Ball nach zu weiter Mitnahme) bzw. Grätschblock

/** Ausgang eines Flugs, soweit er beim Abspiel feststeht (Schüsse, Pässe) – nur Darstellung */
export type FlightResult = 'ok' | 'lost' | 'offside' | 'goal' | 'save' | 'parry' | 'post' | 'wide' | 'block' | 'clear';

export interface FlightInfo {
  id: number;
  t0: number;
  t1: number;
  from: [number, number];
  to: [number, number];
  /** Scheitelhöhe (m) */
  h: number;
  kind: 'ground' | 'lofted' | 'through' | 'cross' | 'shot' | 'set_piece';
  by: string | null;
  /** vorgesehener Empfänger bzw. Torwart/Blocker */
  target: string | null;
  result?: FlightResult;
  /** Körperteil beim Abspiel */
  part: 'foot' | 'head' | 'hand';
  /** Ballweg (@fd/shared ballPath): Endtempo/Durchschnittstempo – fehlt = gleichförmig (1) */
  r?: number;
  /** Zeitanteil der Landung eines hohen Balls (danach Aufsetzer, Rollen) – fehlt = symmetrischer Bogen */
  land?: number;
}

/** Startelf mit Formation (Feldkoordinaten 0–100, wie in den Taktikprofilen) */
export interface StartingLineup {
  formation: string;
  slots: Array<{ playerId: string; position: string; x: number; y: number }>;
}

export interface MatchResult {
  /** Startaufstellungen beider Teams */
  lineups?: { home: StartingLineup; away: StartingLineup };
  score: [number, number];
  stats: { home: TeamMatchStats; away: TeamMatchStats };
  players: PlayerMatchStats[];
  events: MatchEvent[];
  playerOfTheMatch: string | null;
  possessionHome: number;
}
