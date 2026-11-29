import { createCyclneRouterProfile } from '@envisix/shared';
import { VirtualClock } from '../clock.ts';
import { describeMachineAdapterContract } from './contract.ts';
import { FakeMachineAdapter } from './fake-adapter.ts';

describeMachineAdapterContract('FakeMachineAdapter', () => {
  const clock = new VirtualClock();
  const profile = createCyclneRouterProfile();
  return { adapter: new FakeMachineAdapter({ profile, clock }), clock, profile };
});
