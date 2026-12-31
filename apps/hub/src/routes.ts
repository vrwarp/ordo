import type { FastifyInstance } from 'fastify';
import { notFound } from './errors.ts';
import { libraryKit } from './libraryKit.ts';
import { routeFn, type LibraryApiCtx } from './routeKit.ts';
import { registerBibleRoutes } from './routes-bible.ts';
import { registerCastRoutes } from './routes-cast.ts';
import { registerDeckRoutes } from './routes-decks.ts';
import { registerDiagnosticsRoutes } from './routes-diagnostics.ts';
import { registerDriveRoutes } from './routes-drive.ts';
import { registerDropoffRoutes } from './routes-dropoffs.ts';
import { registerFileRoutes } from './routes-files.ts';
import { registerFolderRoutes } from './routes-folders.ts';
import { registerFontRoutes } from './routes-fonts.ts';
import { registerImportRoutes } from './routes-imports.ts';
import { registerLinkRoutes } from './routes-links.ts';
import { registerMediaRoutes } from './routes-media.ts';
import { registerPairRoutes } from './routes-pair.ts';
import { registerPlaylistRoutes } from './routes-playlists.ts';
import { registerPptxRoutes } from './routes-pptx.ts';
import { registerRoomRoutes } from './routes-rooms.ts';
import { registerSettingsRoutes } from './routes-settings.ts';
import { registerLibraryBasics } from './routes-setup.ts';
import { registerThemeRoutes } from './routes-themes.ts';

/** Unknown API paths are JSON 404s, never the SPA. Registered once, by whichever process owns the API. */
export function registerApiNotFound(app: FastifyInstance): void {
  const unknown = async () => {
    throw notFound('Unknown API route');
  };
  routeFn(app, { paced: false })(
    ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    '/*',
    'public',
    'view',
    'none',
    unknown,
    // Said before the body is read: a stranger could hold requests open here otherwise (proxy.ts).
    { onRequest: unknown },
  );
}

/** The library API: everything except the live routes. Served by the library process. */
export function registerLibraryApi(app: FastifyInstance, hub: LibraryApiCtx): void {
  const kit = libraryKit(hub);
  registerLibraryBasics(app, hub, kit);
  registerDeckRoutes(app, hub, kit);
  registerLinkRoutes(app, hub, kit);
  registerDropoffRoutes(app, hub, kit);
  registerPairRoutes(app, hub, kit);
  registerCastRoutes(app, hub, kit);
  registerPptxRoutes(app, hub, kit);
  registerPlaylistRoutes(app, hub, kit);
  registerThemeRoutes(app, hub, kit);
  registerFolderRoutes(app, hub, kit);
  registerMediaRoutes(app, hub, kit);
  registerFontRoutes(app, hub, kit);
  registerImportRoutes(app, hub, kit);
  registerBibleRoutes(app, hub);
  registerDriveRoutes(app, hub);
  registerSettingsRoutes(app, hub, kit);
  registerRoomRoutes(app, hub);
  registerFileRoutes(app, hub, kit);
  registerDiagnosticsRoutes(app, hub, kit);
}
