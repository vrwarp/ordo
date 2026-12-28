# ADR 0007: Service cache filled on go-live and editing locked while live

> The lock is replaced by [ADR 0034](0034-pinned-versions.md): a service keeps the versions it began with, and editing goes on. The closed manifest stays.

## Decision

Making a playlist live freezes it and the presentations it references, publishes an
immutable manifest of every asset the service needs, and fills caches on every window
before the service starts. Editing those entities is refused with 423 until End service.

## Reasons

- The service must continue without the WAN and without the hub; a complete, immutable
  set of assets is the only way to promise that.
- A frozen playlist means arming never finds a changed slide.
- The venue chose a hard lock over live edits.

## Consequences

- Fixing a typo mid-service means End service, edit, Go live again (the cache is
  content-addressed, so refilling is near-instant).
- The operator UI must show cache completeness (originally in the top bar; now in the bottom status bar).

> Amended by [ADR 0015](0015-closed-manifest-live-adjustments.md): the asset and font manifest remains closed while live (brand-new items still require End service and Go live), while the booth operator may adjust off-air item skip, song section order, per-service hidden slides, and off-air native slide text through the shared reducer.
