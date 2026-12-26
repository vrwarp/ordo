/**
 * The compact views' English strings (design/28 §6 "UI language"): the frame, More, the sheets, the P0 tab
 * bodies, the Live now strip and the freshness line, in the owner's and the design's words. Loaded with the
 * compact chunk (src/i18n/compactStrings.ts registers them), never by the venue PC.
 */
export const enCompact = {
  // ---- the frame ----
  'tab.plans': 'Plans',
  'tab.library': 'Library',
  'tab.media': 'Media',
  'tab.more': 'More',
  'tab.bar': 'Sections',
  'title.plans': 'Plans',
  'title.library': 'Library',
  'title.media': 'Media',
  back: 'Back',
  // ---- More ----
  'more.title': 'More',
  'more.venue': 'ordo at {host}',
  'more.signedInPhone': 'Signed in on this phone',
  'more.signedInDevice': 'Signed in on this device',
  'more.version': 'ordo {version}',
  'more.demoAbout': 'About the demo',
  'more.signOut': 'Sign out',
  'more.signingOut': 'Signing out…',
  'more.signedInAs': 'Signed in as {name}',
  'more.account': 'Your account and devices',
  // ---- Library ----
  'library.search': 'Search presentations',
  'library.searchLabel': 'Search presentations: title, lyrics, CCLI, tag',
  'library.locked': 'Live · locked',
  // Whose deck it is, on a hub with accounts.
  'library.owner': 'Shared by {name}',
  'library.empty': 'Nothing in the library yet.',
  'library.notLoaded': 'The library is not on this phone yet: it loads when ordo can be reached.',
  'library.noMatch': 'No presentations match “{q}”.',
  'library.more': { one: '1 more: search to find it.', other: '{n} more: search to find them.' },
  // Changes of this person's that wait to be put in (design/28 §17.4).
  'library.waits': 'Your changes are not in it yet',
  'kind.song': 'Song',
  'kind.slides': 'Slides',
  'kind.loop': 'Announcement loop',
  // ---- Media ----
  'media.empty': 'No media yet.',
  'media.kind.image': 'Picture',
  'media.kind.video': 'Video',
  'media.kind.audio': 'Audio',
  'media.state.uploaded': 'Queued',
  'media.state.waiting': 'Waiting for the service to end',
  'media.state.processing': 'Processing',
  'media.state.ready': 'Ready',
  'media.state.failed': 'Failed',
  // ---- Plans ----
  'plans.empty': 'No plans yet. The first one is made on a computer or iPad.',
  'plans.ready': 'Ready',
  'plans.check': '{n} to check',
  'plans.earlier': { one: 'Earlier plan', other: 'Earlier plans ({n})' },
  'plans.items': { one: '{n} item', other: '{n} items' },
  'plans.rowMeta': '{date} · {items}',
  'plans.live': 'Live at the venue',
  'plans.past': '{meta} (past)',
  'plans.missing': 'This plan is not in the library.',
  // ---- previews ----
  'preview.previous': 'Previous',
  'preview.next': 'Next',
  'preview.position': 'Slide {n} of {total}',
  'preview.notes': 'Speaker notes',
  'preview.noSlides': 'No slides yet.',
  'preview.missing': 'This presentation is not in the library.',
  // ---- a presentation ----
  'view.words': 'Words',
  'view.slides': 'Slides',
  'view.show': 'Show',
  'view.edit': 'Edit words',
  'view.order': 'Order',
  'view.hidden': 'Hidden everywhere',
  'view.hiddenHere': 'Hidden in this service',
  'view.blank': 'No words',
  'view.key': 'Key {key}',
  'view.tempo': '{n} BPM',
  'view.slide': 'Slide {n}: {section}',
  'view.waits': 'Your changes are not in the song yet.',
  'view.goOn': 'Go on',
  // ---- Live now ----
  'live.strip': {
    one: 'Live at the venue: {name} · {n} presentation locked',
    other: 'Live at the venue: {name} · {n} presentations locked',
  },
  'live.stripNoneLocked': 'Live at the venue: {name}',
  'live.unknown': 'Live status unknown',
  'live.sheetTitle': 'Live at the venue',
  'live.sheet': {
    one: 'A service is running at the venue. {name} and its {n} presentation are locked until it ends. You can look at everything here. Changes are made on a computer or iPad.',
    other:
      'A service is running at the venue. {name} and its {n} presentations are locked until it ends. You can look at everything here. Changes are made on a computer or iPad.',
  },
  'live.sheetNoneLocked':
    'A service is running at the venue. {name} is locked until it ends. You can look at everything here. Changes are made on a computer or iPad.',
  'live.sheetOffline':
    'This device is offline, so it cannot tell whether a service is running at the venue. Presentations a service uses stay locked until it ends.',
  'live.sheetUnreachable':
    "This device can't reach ordo, so it cannot tell whether a service is running at the venue. Presentations a service uses stay locked until it ends.",
  // ---- the sign-in over an ended session ----
  'signin.endedPhone':
    'Signed out. A phone signs in for an hour at a time, and a PIN change signs it out. Enter the PIN to keep looking.',
  'signin.ended': 'Signed out. Enter the PIN to carry on.',
  // On a hub with accounts the sign-in below says why.
  'signin.endedAccount': 'Signed out. Sign in again to carry on.',
  'signin.noAccess': 'Booth is no longer part of your access.',
  // ---- freshness ----
  'fresh.offlineAt': 'Offline · copy from {when}',
  'fresh.unreachableAt': "Can't reach ordo · copy from {when}",
  'fresh.offlineHere': 'Offline · copy on this phone',
  'fresh.unreachableHere': "Can't reach ordo · copy on this phone",
} as const;
