import path from 'node:path';
import { build } from 'vite';

/** Programs of the app's (`undo/store`), built as the app's are, in a folder of the test's. Their files. */
export async function builtPrograms(outDir: string, entries: string[]): Promise<string[]> {
  for (const entry of entries)
    await build({
      configFile: false,
      logLevel: 'silent',
      build: {
        outDir,
        emptyOutDir: false,
        minify: false,
        target: 'node22',
        lib: {
          entry: path.join(import.meta.dirname, `../../../electron/${entry}.ts`),
          formats: ['cjs'],
          fileName: () => `${path.basename(entry)}.cjs`,
        },
        rollupOptions: { external: [/^node:/] },
      },
    });
  return entries.map((e) => path.join(outDir, `${path.basename(e)}.cjs`));
}

/** The store's thread, the store itself and the step hook. */
export async function builtUndo(outDir: string): Promise<{ worker: string; store: string; hook: string }> {
  const [worker, store, hook] = await builtPrograms(outDir, ['undo/undo-worker', 'undo/store', 'undo/step-hook']);
  return { worker: worker!, store: store!, hook: hook! };
}
