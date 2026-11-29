import { Panel, Placeholder } from '@/components/panel';
import { StatusBar } from '@/components/status-bar';
import { Button } from '@/components/ui/button';
import { useServerStatus } from '@/hooks/use-server-status';

const AXES = ['X', 'Y', 'Z'] as const;

export function App() {
  const server = useServerStatus();

  return (
    <div className="flex h-full flex-col">
      <StatusBar server={server} />

      <main className="grid min-h-0 flex-1 grid-cols-1 gap-2 p-2 md:grid-cols-[260px_1fr] xl:grid-cols-[280px_1fr_360px]">
        {/* Left column: position, jog, jobs, tools */}
        <div className="flex min-h-0 flex-col gap-2">
          <Panel title="Position" phase={4}>
            <table className="w-full font-mono text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="font-normal">Axis</th>
                  <th className="text-right font-normal">Work</th>
                  <th className="text-right font-normal">Machine</th>
                </tr>
              </thead>
              <tbody>
                {AXES.map((axis) => (
                  <tr key={axis}>
                    <td className="py-0.5 font-semibold">{axis}</td>
                    <td className="text-right text-muted-foreground">—</td>
                    <td className="text-right text-muted-foreground">—</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
          <Panel title="Jog" phase={6}>
            <Placeholder>Jog controls appear once the simulated machine is available.</Placeholder>
          </Panel>
          <Panel title="Jobs" phase={5} className="flex-1">
            <Placeholder>No jobs. G-code import arrives in Phase 5.</Placeholder>
          </Panel>
          <Panel title="Tools" phase={10}>
            <Placeholder>Tool library not configured.</Placeholder>
          </Panel>
        </div>

        {/* Centre: 3D workspace + execution */}
        <div className="flex min-h-[420px] flex-col gap-2">
          <Panel title="Workspace" phase={6} className="flex-1">
            <div className="flex h-full items-center justify-center rounded border border-dashed">
              <Placeholder>
                3D workspace (Three.js) — machine envelope, stock and toolpaths.
              </Placeholder>
            </div>
          </Panel>
          <Panel title="Execution" phase={5}>
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled>Start</Button>
              <Button variant="warn" disabled title="GRBL feed hold (!) — resumable">
                Feed hold
              </Button>
              <Button variant="secondary" disabled>
                Resume
              </Button>
              <Button
                variant="danger"
                disabled
                title="Feed hold, flush and soft reset. Not a physical emergency stop."
              >
                Software stop
              </Button>
              <span className="text-xs text-muted-foreground">
                Physical E-stop is hardware only — behaviour on the target machine not yet verified.
              </span>
            </div>
          </Panel>
        </div>

        {/* Right column: camera + assistant */}
        <div className="flex min-h-0 flex-col gap-2 md:col-span-2 xl:col-span-1">
          <Panel title="Camera" phase={11}>
            <div className="flex aspect-video items-center justify-center rounded border border-dashed">
              <Placeholder>No camera source.</Placeholder>
            </div>
          </Panel>
          <Panel title="Assistant" phase={8} className="flex-1">
            <Placeholder>
              The AI assistant creates structured job specifications. It cannot move the machine;
              every execution needs your local approval.
            </Placeholder>
          </Panel>
        </div>
      </main>
    </div>
  );
}
