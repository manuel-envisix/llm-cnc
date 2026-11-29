import type { MachineAdapter, SimulationClock } from '@envisix/machine-core';
import type { ServerConfig } from './config.ts';

/**
 * Loads the physical GRBL adapter lazily so simulation mode never imports serial code.
 * Placeholder until the GRBL adapter package lands.
 */
export async function createHardwareAdapterFactory(
  config: ServerConfig,
): Promise<(clock: SimulationClock) => MachineAdapter> {
  throw new Error(
    `Hardware mode is not available yet (requested port ${config.serialPort ?? '?'}). Use simulation mode.`,
  );
}
