# Clad one-app shadow pilot

Keep the standard Android identity `style.clad.wardrobe` (Clad Atelier). Preview builds are retired. The attached phone's Preview package was disabled, preserving its local data; only Clad Atelier remains enabled. Re-enable Preview only for explicit recovery, not routine testing.

## Tester task

1. Install/update Clad Atelier from its existing Google Play testing link, using an invited Google account.
2. Turn on “Join the one-week test” on Today. Participation is optional and expires after seven days for that account/device.
3. Use Clad normally: generate an outfit, open it, optionally swap a piece or mark it worn. The outfit menu offers “Give feedback.” Useful and not useful are both valid answers.
4. Report crashes or confusing screens by replying to the invitation. No ARIA dashboard or explicit ARIA run is needed.

The app explains capture and fourteen-day deletion. Turning the switch off stops new observations and interaction uploads. Existing captured records expire fourteen days after creation. The scheduler deletes expired records hourly when the service is running; it does not run while the host is suspended.

## What this measures

For explicitly opted-in valid outfit requests, the backend copies bounded recommendation IDs, names/rationale, occasion, weather and deterministic validation results. Photos, raw style-profile values and body measurements are not copied into shadow records. The existing request/model output is reused. No second provider call is made and no extra user styling allowance is charged.

Clad's returned suggestions remain unchanged even when passive validation fails or storage is unavailable. Recording uses one best-effort database write, so it can add a small write latency but cannot fail the original recommendation response. This is passive output validation, not a second AI recommendation or proof of aesthetic quality.

Captured actions: card presented, outfit opened, piece edited, user marked worn, helpful/unhelpful review. The first four are behavioral events; marked worn is an app action, not proof that clothes were physically worn. Telemetry upload failures are ignored to preserve the normal app experience. Cache-only/offline sessions may produce no new shadow observation. Missing telemetry cannot be classified as a user decline.

## Storage and review

Records use the existing backend-only AriaRun ownership/RLS boundary and a `shadow:v1:` request-key prefix. A database check prevents shadow records from obtaining an actionable state, proposal or outfit receipt. They are excluded from normal ARIA run lists. Explicit execution and approval reject them.

- `POST /api/aria/shadow/:id/outcomes` accepts owner-scoped, bounded interactions.
- `GET /api/aria/shadow/summary` returns only the signed-in participant's last seven days, capped at 500 records.
- `GET /api/admin/aria-shadow` uses the existing admin login and returns the seven-day cohort review, capped at 5000 records with a truncation flag. This does not create public access to tester records.

The report counts requests with presentation/open/wear/review actions, not raw repeated taps. Review helpful/unhelpful request counts can overlap when different suggestions in one request receive different answers. Rates should use requests actually presented as the denominator, with coverage limitations stated. Do not equate conversion alone with usefulness or ARIA superiority.

## Release and invitation

A push to the Flutter repository's main branch runs the existing signed Google Play internal-test workflow. The release uses the regular package and preserves existing store signing. An AAB is uploaded to Google Play; testers install through Play, not by sideloading the AAB.

Retrieve the existing tester list from the active developer account and its testing track. Do not substitute every app signup or another developer account. Send the invitation only after the build is available and the intended list is known. No invitations have been sent by this implementation.

After seven days, export the private admin report and review validation failures, presentation-to-open/marked-worn rates, helpful/unhelpful feedback, missing capture and reported bugs. Enrollment starts when each participant opts in; this release does not schedule an automatic weekly email or claim a population-level result.
