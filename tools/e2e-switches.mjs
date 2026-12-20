// 0.16.0 SO-2 / SO-5: a TEST-ONLY build-time override of the service-order switches (packages/domain/src/serviceOrder.ts),
// so an e2e row can run a build with ITEM_MEDIA_ON or LOOK_PROPS_ON on. It is read only when ORDO_E2E_SWITCHES is set at
// build time (a comma list of switch names). Unset or empty, no plugin exists, so the shipped build (CI, Docker, a
// release) is byte-identical to a build without this file. Never set it for a build that ships.
import { readFile } from 'node:fs/promises';

/** The variable that asks for the override, and the switches it may turn on (each declared `= false` today). */
export const E2E_SWITCHES_ENV = 'ORDO_E2E_SWITCHES';
export const E2E_SWITCHES = Object.freeze(['ITEM_MEDIA_ON', 'LOOK_PROPS_ON']);

const MODULE = /[\\/]packages[\\/]domain[\\/]src[\\/]serviceOrder\.ts$/;

/** The switches `env` asks for; [] when unset. Throws on a name that is not one of `E2E_SWITCHES`. */
export function e2eSwitches(env = process.env) {
  const names = (env[E2E_SWITCHES_ENV] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const n of names)
    if (!E2E_SWITCHES.includes(n))
      throw new Error(
        `${E2E_SWITCHES_ENV}: ${n} is not a switch the e2e build may turn on (${E2E_SWITCHES.join(', ')})`,
      );
  return names;
}

/** serviceOrder.ts's source with `names` turned on. Throws when one is not declared `export const NAME = false;`. */
export function switchSource(code, names) {
  let out = code;
  for (const n of names) {
    const off = `export const ${n} = false;`;
    if (!out.includes(off)) throw new Error(`${E2E_SWITCHES_ENV}: ${n} is not declared as "${off}"`);
    out = out.replace(off, `export const ${n} = true;`);
  }
  return out;
}

/** Vite plugins for the page and worker builds: [] unless `env` asks for switches. */
export function viteE2eSwitches(env = process.env) {
  const names = e2eSwitches(env);
  if (!names.length) return [];
  return [
    {
      name: 'ordo-e2e-switches',
      enforce: 'pre',
      transform(code, id) {
        if (!MODULE.test(id.split('?')[0])) return undefined;
        return { code: switchSource(code, names), map: null };
      },
    },
  ];
}

/** esbuild plugins for the hub's bundle: [] unless `env` asks for switches. */
export function esbuildE2eSwitches(env = process.env) {
  const names = e2eSwitches(env);
  if (!names.length) return [];
  return [
    {
      name: 'ordo-e2e-switches',
      setup(b) {
        b.onLoad({ filter: /serviceOrder\.ts$/ }, async (a) => {
          if (!MODULE.test(a.path)) return undefined;
          return { contents: switchSource(await readFile(a.path, 'utf8'), names), loader: 'ts' };
        });
      },
    },
  ];
}
