// Production bundle: workspace packages (@envisix/*, shipped as TS source) are bundled in,
// third-party dependencies stay external and are installed in the runtime image.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  logLevel: 'info',
  plugins: [
    {
      name: 'externalize-third-party',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) => {
          if (args.path.startsWith('@envisix/')) return undefined;
          return { path: args.path, external: true };
        });
      },
    },
  ],
});
