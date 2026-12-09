import { join } from 'node:path';
import type { Actor, MachineAdapter, SimulationClock } from '@envisix/machine-core';
import { Store } from '@envisix/persistence';
import { createCyclneRouterProfile, type MachineMode, type MachineProfile } from '@envisix/shared';
import type { ServerConfig } from './config.ts';
import type { listPorts } from './hardware.ts';
import { createRuntime, type MachineRuntime } from './runtime.ts';
import { CameraService } from './services/camera.ts';
import { MachineSpindle } from './services/machine-spindle.ts';
import { MachineTravel } from './services/machine-travel.ts';
import { EventHub } from './services/events.ts';
import { JobService } from './services/jobs.ts';
import { simulationState } from './services/simulation.ts';
import { WorkspaceService } from './services/workspace.ts';

export interface AppContext {
  config: ServerConfig;
  profile: MachineProfile;
  store: Store;
  hub: EventHub;
  runtime: MachineRuntime;
  workspace: WorkspaceService;
  jobs: JobService;
  camera: CameraService;
  /** Measured X/Y travel (calibration), applied to `profile`. */
  machineTravel: MachineTravel;
  machineSpindle: MachineSpindle;
  serialPort: string | undefined;
  liveAvailable: boolean;
  discoverSerialPorts: typeof listPorts | undefined;
  switchMode(mode: MachineMode, serialPort: string | undefined, actor: Actor): Promise<void>;
  close(): void;
}

export interface ContextOptions {
  manualClock?: boolean;
  createHardwareAdapter?: (clock: SimulationClock) => MachineAdapter;
  discoverSerialPorts?: typeof listPorts;
  prepareHardwareAdapter?: (
    config: ServerConfig,
  ) => Promise<(clock: SimulationClock) => MachineAdapter>;
}

export function createAppContext(config: ServerConfig, options: ContextOptions = {}): AppContext {
  const profile = createCyclneRouterProfile();
  const store = new Store(config.database ?? join(config.dataDir, 'envisix.db'));
  // Before the runtime starts: the controller and validation use the calibrated travel.
  const machineTravel = new MachineTravel(store, profile);
  const machineSpindle = new MachineSpindle(store, profile);
  const hub = new EventHub();
  const openSession = (
    sessionConfig: ServerConfig,
    createHardwareAdapter?: ContextOptions['createHardwareAdapter'],
  ) => {
    const runtime = createRuntime({
      config: sessionConfig,
      profile,
      store,
      ...(options.manualClock ? { manualClock: true } : {}),
      ...(createHardwareAdapter ? { createHardwareAdapter } : {}),
    });
    try {
      const workspace = new WorkspaceService(
        store,
        runtime,
        profile,
        hub,
        sessionConfig.serialPort,
      );
      const jobs = new JobService(store, runtime, workspace, profile, hub);
      return { runtime, workspace, jobs };
    } catch (error) {
      runtime.dispose();
      throw error;
    }
  };

  let session = openSession(config, options.createHardwareAdapter);
  let stopEvents = publishRuntimeEvents(session.runtime, hub);
  const context: AppContext = {
    config,
    profile,
    store,
    hub,
    machineTravel,
    machineSpindle,
    camera: new CameraService(() => session.runtime),
    ...session,
    serialPort: config.serialPort,
    discoverSerialPorts: options.discoverSerialPorts,
    liveAvailable:
      Boolean(options.prepareHardwareAdapter) &&
      ['127.0.0.1', '::1', 'localhost'].includes(config.host),
    async switchMode(mode, port, actor) {
      const previous = session;
      const nextPort = port ?? context.serialPort;
      if (
        mode === previous.runtime.mode &&
        (mode === 'simulation' || nextPort === context.serialPort)
      )
        return;
      const sessionConfig = { ...config, machineMode: mode, serialPort: nextPort };
      const factory =
        mode === 'hardware' ? await options.prepareHardwareAdapter?.(sessionConfig) : undefined;
      const next = openSession(sessionConfig, factory);
      try {
        for (const approval of store.listApprovals()) {
          if (approval.status === 'pending' || approval.status === 'approved') {
            store.updateApproval(approval.id, {
              status: 'invalidated',
              reason: 'Operating mode or controller changed',
            });
          }
        }
        store.appendAudit({
          actor,
          action: 'machine.mode',
          outcome: 'completed',
          details: {
            from: previous.runtime.mode,
            to: mode,
            ...(mode === 'hardware' ? { serialPort: nextPort } : {}),
          },
        });
      } catch (error) {
        next.runtime.dispose();
        throw error;
      }
      stopEvents();
      previous.runtime.dispose();
      session = next;
      Object.assign(context, next, { serialPort: nextPort });
      stopEvents = publishRuntimeEvents(next.runtime, hub);
      hub.publish({ type: 'mode' });
    },
    close() {
      stopEvents();
      session.runtime.dispose();
      store.close();
    },
  };
  return context;
}

function publishRuntimeEvents(runtime: MachineRuntime, hub: EventHub): () => void {
  // Machine snapshots to the event stream, throttled to ~10 Hz of wall time.
  let pending = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Controller events for the operator console (state changes and alarms), unthrottled.
  let lastState = runtime.controller.getSnapshot().state;
  let lastAlarm: number | null = null;
  const publishNow = () => {
    pending = false;
    if (timer) clearTimeout(timer);
    timer = null;
    hub.publish({
      type: 'machine',
      snapshot: { ...runtime.controller.getSnapshot(), armed: runtime.armed },
    });
  };
  // State changes (hold, resume, stop, end of a job) go out at once; positions stay throttled.
  let lastStateKey = '';
  const unsubscribe = runtime.controller.subscribe((snap) => {
    const stateKey = `${snap.state}|${snap.status?.subState ?? ''}|${snap.feedOverridePercent}`;
    const stateChanged = stateKey !== lastStateKey;
    lastStateKey = stateKey;
    if (snap.state !== lastState) {
      hub.publish({
        type: 'console',
        line: `[state] ${lastState} → ${snap.state}`,
        direction: 'info',
      });
      lastState = snap.state;
    }
    const alarm = snap.alarm?.code ?? null;
    if (alarm !== lastAlarm) {
      if (snap.alarm) {
        hub.publish({
          type: 'console',
          line: `[alarm] ALARM:${snap.alarm.code} ${snap.alarm.message}`,
          direction: 'info',
        });
      }
      lastAlarm = alarm;
    }
    if (stateChanged) return publishNow();
    if (pending) return;
    pending = true;
    timer = setTimeout(publishNow, 100);
  });

  // Simulation state (heightmap revision, physical position, warnings) at ~4 Hz.
  let simTimer: ReturnType<typeof setInterval> | null = null;
  if (runtime.sim) {
    let lastKey = '';
    simTimer = setInterval(() => {
      const state = simulationState(runtime);
      if (!state) return;
      const key = JSON.stringify([
        state.stock,
        state.physicalTip,
        state.physicalToMachineOffset,
        state.touchPlate,
        state.tool,
        state.speed,
        state.warnings.length,
      ]);
      if (key === lastKey) return;
      lastKey = key;
      hub.publish({ type: 'simulation', state });
    }, 250);
    simTimer.unref?.();
  }

  return () => {
    unsubscribe();
    if (timer) clearTimeout(timer);
    if (simTimer) clearInterval(simTimer);
  };
}
