import { X } from 'lucide-react';
import { ConsolePanel } from '@/envisix/components/console-panel';
import { SimPanel } from '@/envisix/components/sim-panel';
import { Tabs } from '@/envisix/components/ui/tabs';

/** Console and simulation controls. Opened with the `>_` button in the header. */
export function Drawer({ onClose }: { onClose(): void }) {
  return (
    <aside
      aria-label="Console and simulation"
      className="relative h-64 shrink-0 border-t bg-panel"
      data-testid="drawer"
    >
      <button
        type="button"
        aria-label="Close console"
        className="absolute right-2 top-1.5 z-10 flex size-8 items-center justify-center rounded-md hover:bg-sunken"
        onClick={onClose}
      >
        <X className="size-4" />
      </button>
      <Tabs
        className="h-full rounded-none border-0"
        tabs={[
          { id: 'console', label: 'Console', content: <ConsolePanel /> },
          { id: 'sim', label: 'Simulation', content: <SimPanel /> },
        ]}
      />
    </aside>
  );
}
