# Optional private closed-app reminder relay

Monarch's GitHub Pages app is static. On iOS 16.4+ an eligible Home Screen web app can receive Web Push when closed, but a server must send it and the owner must opt in on that installed device. Do not report background delivery enabled just because notification permission exists. See Apple's [Web Push setup](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) and [WebKit's Home Screen guidance](https://webkit.org/blog/13878/).

## Privacy boundary

No quest plans, names, task descriptions, health details, calendar text, or other personal records are accepted by the relay. It stores a device's push capability URL and encryption keys (necessary for delivery), timezone, deduplicated weekly clock slots, random device-token hash, and delivery metadata in a dedicated private D1 database. Notification content is generic. The handset's saved quests/history and backups remain unchanged. No browser or worker logs should contain capability URLs, setup codes, keys, or token values.

Enrollment requires a private high-entropy setup code plus a separate random device token that the app generates. The app never persists that setup code. Every device operation requires its bearer token; the DB keeps only a SHA-256 hash. There is a three-device cap, a location-scoped Cloudflare request rate limiter, an independent one-minute test cooldown, strict request shape and provider-host allowlist, and no redirects from push endpoints. Every clock slot is claimed atomically to prevent duplicate push on a Cron retry. Expired subscriptions are removed on push-provider HTTP 404/410. Disable deletes the private device record.

## Test locally (Node 22.13+)

- npm test: schedule metadata sanitization plus all existing app tests.
- npm run test:push-relay: RFC 8291 fixed encryption vector, ES256 signature, allowed provider host, fake transport with no live pushes, time zone/day matching, actual SQLite statements via D1 adapter, auth/privacy rejection, duplicate prevention, cooldown and opt-out.
- npm run build and npm run test:pages: Workbox SW import and Pages base-path assertions.

## Deploy only from an authorized existing Cloudflare account

The deployment below adds a dedicated Worker and private D1 database. Verify that the account is on Workers Free with capacity for both and no added charges. Do not reuse another application's credentials or database. Do not use a paid resource, expose keys, or change existing app deployments. The tiny one-minute Cron is best-effort; platform quotas, connectivity and iOS Focus settings still apply. If free limits cannot be met, use the Calendar export fallback rather than upgrading.

1. In this directory, copy wrangler.example.toml to ignored wrangler.toml. Review the rate limiter namespace ID is unique within this account. Confirm APP_ORIGIN and VAPID_SUBJECT. Use the already authorized Wrangler CLI:
   - wrangler d1 create monarch-private-reminders
   - Put the new database ID into the database_id field.
   - wrangler d1 execute monarch-private-reminders --remote --file=schema.sql
2. Generate fresh secrets locally in an ignored owner-readable file (do not print/paste into public chat or Git):
   - umask 077
   - node generate-setup.mjs > .private-setup.json
   - wrangler deploy --config wrangler.toml
   - wrangler secret bulk .private-setup.json --config wrangler.toml
   The secrets file must not be committed. Store the setup code securely for the owner; rotate it if exposed. Changing the VAPID key invalidates existing browser subscriptions; do not rotate unnecessarily. Worker fails closed until the secrets, D1 and rate limit binding exist. A daily Cron may take several minutes to propagate.
3. Inspect the actual returned Worker URL, then verify its /health route with Origin set to the configured APP_ORIGIN. Require HTTP 200, ready:true, version:1 and an uncompressed 65-byte P-256 public key. A mismatched Origin must return 403. Do not use a guessed URL.
4. Set that verified public HTTPS origin, without any credentials or path, in src/pushConfig.js (or VITE_MONARCH_PUSH_URL at build time) and deploy the Pages app normally. Check the emitted SW imports push-sw.js and the live app loads.
5. The owner must open the **existing installed** Monarch app → Focus → Reminders. Enter the setup code privately and tap Enable closed-app alerts, then Allow in the OS prompt. Tap Test while app is closed, then close the app. The Cron sends a deferred test after roughly 1–2 minutes. The provider accepting a push is not proof of device delivery. The UI shows Yes only after the subscription and matching device-side service-worker test receipt are verified; the owner should check that the actual alert appears, while the app is closed. If the phone does not show a notification, check its Settings → Notifications and Focus.
6. Configured reminders synchronize when the app opens and when the schedule changes. Only ordinary daily/weekly clock slots are supported by this relay; special recurrence rules stay calendar-only. The daily to-do notepad has no timed reminder. Old automatic quest-planning prompts are retired. Do not add a timed reminder to a task that was intentionally time-free. To stop, tap Disable background alerts; if offline, use the iOS notification setting as a temporary stop and retry the relay deletion when online. Keep the existing device's local records and do not clear app data.
7. If hosting or device permission is unavailable, open Focus → Reminders → Export to calendar, import the generated events, and verify a single alert. Avoid re-importing duplicate recurring events; remove obsolete recurring events in Calendar before a new import.

## Verification boundaries

A working Web Push relay does not guarantee an alert at the precise minute. The live worker must be verified, and no one can enable notifications silently on somebody else's iPhone. A service-worker test receipt confirms successful Notification API handling, not audibility through a particular Focus or muted device state. The app continues to show the truthful fallback when the relay is unconfigured, unavailable or not tested.
