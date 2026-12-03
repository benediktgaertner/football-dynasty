import { z } from 'zod';
import { TACTICAL_PROFILE_NAMES } from '@fd/shared';

/** Client → Server. Alles wird validiert; der Server vertraut keiner Client-Angabe außer dem Token. */
const profileName = z.enum(TACTICAL_PROFILE_NAMES as unknown as [string, ...string[]]);
const uuidish = z.string().min(1).max(64);

export const engineCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('profile'), name: profileName }),
  z.object({ kind: z.literal('settings'), team_instructions: z.record(z.union([z.number(), z.string()])) }),
  z.object({ kind: z.literal('sub'), outId: uuidish, inId: uuidish }),
  z.object({ kind: z.literal('move'), playerId: uuidish, x: z.number().finite(), y: z.number().finite() }),
  z.object({ kind: z.literal('instructions'), playerId: uuidish, codes: z.array(z.string().max(40)).max(5) }),
  z.object({ kind: z.literal('set_piece'), role: z.enum(['free_kick', 'penalty', 'corner', 'throw_in']), playerId: uuidish }),
]);

export const clientMessageSchema = z.discriminatedUnion('t', [
  /** sid: Sitzungskennung des Clients (bleibt über Wiederverbindungen gleich ⇒ Befehle idempotent);
   * since: Anzahl der Ereignisse, die der Client schon hat (⇒ nur verpasste Ereignisse nachliefern) */
  z.object({ t: z.literal('hello'), token: z.string().min(10).max(4096), fixtureId: uuidish, sid: z.string().min(8).max(64).optional(), since: z.number().int().nonnegative().max(100_000).optional() }),
  z.object({ t: z.literal('start') }),
  /** Einlauf: gemeinsam überspringen (jeder anwesende Manager muss zustimmen) */
  z.object({ t: z.literal('skip_walkout') }),
  /** Einlauf: gemessene Länge der Heimhymne (nur Heim-Manager, nur falls nicht gespeichert) */
  z.object({ t: z.literal('anthem'), durationMs: z.number().int().min(1000).max(900_000) }),
  z.object({ t: z.literal('cmd'), id: z.number().int().nonnegative(), cmd: engineCommandSchema }),
  /** Wiedergabetempo (1×, 2×, 4×): gegen die KI sofort, zwischen zwei Managern Beschleunigen nur gemeinsam */
  z.object({ t: z.literal('tempo'), value: z.union([z.literal(1), z.literal(2), z.literal(4)]) }),
  z.object({ t: z.literal('ping') }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;
