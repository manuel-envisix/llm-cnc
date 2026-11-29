import type { MachineAdapter, SimulationClock } from '@envisix/machine-core';
import type { ServerConfig } from './config.ts';

/** `ENVISIX_SERIAL_PORT=emulator` runs hardware mode against the GRBL emulator (no serial port). */
export const EMULATOR_PORT = 'emulator';

/**
 * Builds the physical GRBL adapter. Loaded lazily so simulation mode never imports serial code.
 * Creating the adapter does not open the port; connecting requires explicit arming in the UI.
 */
export async function createHardwareAdapterFactory(
  config: ServerConfig,
): Promise<(clock: SimulationClock) => MachineAdapter> {
  const port = config.serialPort;
  if (!port) throw new Error('ENVISIX_SERIAL_PORT is required in hardware mode');
  const { GrblMachineAdapter, SerialTransport } = await import('@envisix/grbl-adapter');

  if (port === EMULATOR_PORT) {
    // Dress rehearsal: the full hardware code path against the digital twin, in real time.
    const { GrblEmulatorTransport, SimulatedMachineAdapter } = await import('@envisix/simulator');
    const { createCyclneRouterProfile } = await import('@envisix/shared');
    return (clock) => {
      const sim = new SimulatedMachineAdapter({ profile: createCyclneRouterProfile(), clock });
      return new GrblMachineAdapter({
        transport: new GrblEmulatorTransport(sim),
        clock,
        description: 'GRBL emulator (hardware code path, no machine attached)',
      });
    };
  }

  return (clock) =>
    new GrblMachineAdapter({
      transport: new SerialTransport(port, config.baudRate),
      clock,
      description: `GRBL on ${port} @ ${config.baudRate}`,
    });
}

/** Lists serial ports (hardware mode only; listing does not open any port). */
export async function listPorts() {
  const { listSerialPorts } = await import('@envisix/grbl-adapter');
  return listSerialPorts();
}
