/**
 * What the demo's VM hub is (docs/design/26-pages-demo.md, "The VM hub"), shared by the build (scripts/build-vm.ts)
 * and the page (vm-host.ts): the guest's hub runs exactly as in the container, configured only by its environment.
 */
const DATA_DIR = '/data/ordo';
const PORT = 8080;
/** The demo's published PIN (scripts/seed.ts sets it on the sample hub). It guards nothing: the hub is in the visitor's browser. */
const PIN = '246810';

/**
 * The demo's sample people (docs/design/34-accounts-and-access.md §8.1), made by scripts/seed.ts. The demo never asks Google:
 * a visitor chooses one of them. `about` is what the choice says.
 */
export type VmPerson = {
  id: 'maria' | 'ben' | 'ruth';
  name: string;
  email: string;
  about: string;
  decks: boolean;
  booth: 'none' | 'prepare' | 'run';
  admin: boolean;
};
export const VM_PEOPLE: readonly VmPerson[] = [
  {
    id: 'maria',
    name: 'Maria',
    email: 'maria@example.org',
    about: 'A speaker: Decks only',
    decks: true,
    booth: 'none',
    admin: false,
  },
  {
    id: 'ben',
    name: 'Ben',
    email: 'ben@example.org',
    about: 'Manages the team Youth and prepares playlists',
    decks: true,
    booth: 'prepare',
    admin: false,
  },
  {
    id: 'ruth',
    name: 'Ruth',
    email: 'ruth@example.org',
    about: 'The admin: people, teams and settings',
    decks: true,
    booth: 'run',
    admin: true,
  },
];
/** What the demo's booth computer is called. */
export const VM_BOOTH_NAME = 'Booth computer';

const ENV: Record<string, string> = {
  NODE_ENV: 'production',
  ORDO_DATA: DATA_DIR,
  ORDO_APPS_DIR: '/app/apps',
  ORDO_PORT: String(PORT),
  ORDO_HOST: '127.0.0.1',
  ORDO_DOMAIN: 'localhost',
  // LibreOffice and Chromium are not in the image (ffmpeg and poppler are): the hub turns those features off, as on a
  // hub installed without them.
  ORDO_LIBREOFFICE: 'off',
  ORDO_FONTS_DIR: '/usr/share/fonts',
  // The guest's disk is the visitor's browser storage; the hub's free-space floor would measure the 4 GiB disk.
  ORDO_MIN_FREE_GB: '0',
  ORDO_DEV_PIN: PIN,
  // A cold boot in the browser takes a hub process about half a minute on a good computer, which is the supervisor's
  // normal limit for one that has not answered yet.
  ORDO_START_GRACE_MS: '300000',
  // The same for the library's first answer at Go live, which takes seconds here and milliseconds on a server.
  ORDO_LIBRARY_ANSWER_MS: '30000',
  // Accounts without Google: people sign in with one-time links made in the machine (vm-people.ts).
  ORDO_ACCOUNTS: 'on',
  ORDO_ADMIN_EMAILS: 'ruth@example.org',
};
const ENV_LINE = Object.entries(ENV)
  .map(([k, v]) => `${k}=${v}`)
  .join(' ');

export const VM_GUEST = {
  /** The distro name written into the system image (the data disk keeps its changes in /data/distros/<name>). */
  distro: 'ordo',
  memoryMiB: 768,
  dataDir: DATA_DIR,
  port: PORT,
  pin: PIN,
  env: ENV,
  /** Starts the hub's supervisor in the background, as the container's entrypoint does. */
  startCommand: `cd /app/apps/hub && ${ENV_LINE} nohup node dist/main.js >>${DATA_DIR}/hub.log 2>&1 </dev/null &`,
  /** One of the hub's own commands beside the running hub (`node main.js signin …`), as root in the machine. */
  command: (args: readonly string[]) =>
    `cd /app/apps/hub && ${ENV_LINE} node dist/main.js ${args.map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(' ')}`,
} as const;
