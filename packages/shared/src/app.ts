import { z } from 'zod';

export const APP_NAME = 'Envisix CNC';

/**
 * Operating mode of the server. Simulation is the default and never opens a serial port.
 * See docs/architecture.md §6 and docs/safety.md §7.
 */
export const MachineModeSchema = z.enum(['simulation', 'hardware']);
export type MachineMode = z.infer<typeof MachineModeSchema>;

export const DEFAULT_MACHINE_MODE: MachineMode = 'simulation';
