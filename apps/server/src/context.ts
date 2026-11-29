import { join } from 'node:path';
import type { MachineAdapter, SimulationClock } from '@envisix/machine-core';
import { Store } from '@envisix/persistence';
import { createCyclneRouterProfile, type MachineProfile } from '@envisix/shared';
import type { ServerConfig } from './config.ts';
import { createRuntime, type MachineRuntime } from './runtime.ts';
import { AssistantService } from './services/assistant.ts';
import type { BackendDeps } from './services/backend.ts';
import { CameraService } from './services/camera.ts';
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
  assistant: AssistantService;
  backendDeps: BackendDeps;
  close(): void;
}

export interface ContextOptions {
  manualClock?: boolean;
  createHardwareAdapter?: (clock: SimulationClock) => MachineAdapter;
}

export function createAppContext(config: ServerConfig, options: ContextOptions = {}): AppContext {
  const profile = createCyclneRouterProfile();
  const store = new Store(config.database ?? join(config.dataDir, 'envisix.db'));
  const hub = new EventHub();
  const runtime = createRuntime({
    config,
    profile,
    store,
    ...(options.manualClock ? { manualClock: true } : {}),
    ...(options.createHardwareAdapter
      ? { createHardwareAdapter: options.createHardwareAdapter }
      : {}),
  });
  const workspace = new WorkspaceService(store, runtime, profile, hub);
  const jobs = new JobService(store, runtime, workspace, profile, hub);
  const camera = new CameraService(runtime);
  const backendDeps: BackendDeps = { runtime, profile, jobs, workspace, camera };
  const assistant = new AssistantService(backendDeps, config, hub);

  // Machine snapshots to the event stream, throttled to ~10 Hz of wall time.
  let pending = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = runtime.controller.subscribe(() => {
    if (pending) return;
    pending = true;
    timer = setTimeout(() => {
      pending = false;
      hub.publish({
        type: 'machine',
        snapshot: { ...runtime.controller.getSnapshot(), armed: runtime.armed },
      });
    }, 100);
  });

  // Simulation state (heightmap revision, physical position, warnings) at ~4 Hz.
  let simTimer: ReturnType<typeof setInterval> | null = null;
  if (runtime.sim) {
    let lastKey = '';
    simTimer = setInterval(() => {
      const state = simulationState(runtime);
      if (!state) return;
      const key = JSON.stringify([
        state.stock?.revision,
        state.physicalTip,
        state.speed,
        state.warnings.length,
      ]);
      if (key === lastKey) return;
      lastKey = key;
      hub.publish({ type: 'simulation', state });
    }, 250);
    simTimer.unref?.();
  }

  return {
    config,
    profile,
    store,
    hub,
    runtime,
    workspace,
    jobs,
    camera,
    assistant,
    backendDeps,
    close() {
      unsubscribe();
      if (timer) clearTimeout(timer);
      if (simTimer) clearInterval(simTimer);
      runtime.dispose();
      store.close();
    },
  };
}
