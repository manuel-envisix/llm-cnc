// Production bundle: workspace packages and pure-JS dependencies are bundled; native modules
// (SQLite, serial) stay external and are installed in the runtime image as server dependencies.
import { build } from 'esbuild';

const NATIVE = ['better-sqlite3', 'serialport', '@serialport/'];

await build({
  entryPoints: ['src/main.ts', 'src/mcp-stdio.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  logLevel: 'info',
  // CommonJS dependencies inside an ESM bundle need require/__dirname.
  banner: {
    js: [
      "import { createRequire as __envisixCreateRequire } from 'node:module';",
      "import { fileURLToPath as __envisixFileURLToPath } from 'node:url';",
      "import { dirname as __envisixDirname } from 'node:path';",
      'const require = __envisixCreateRequire(import.meta.url);',
      'const __filename = __envisixFileURLToPath(import.meta.url);',
      'const __dirname = __envisixDirname(__filename);',
    ].join('\n'),
  },
  plugins: [
    {
      name: 'externalize-native',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) =>
          NATIVE.some((n) => args.path === n || args.path.startsWith(n))
            ? { path: args.path, external: true }
            : undefined,
        );
      },
    },
  ],
});
