# KMR SnagWise

New-build snagging app for KMR SnagWise: rooms, defects with photos, P1/P2/P3 classification, rectification tracker and a 13-section PDF report.

## Hosting on Netlify (with team sync)

1. In Netlify: **Add new site → Import an existing project → GitHub → kmr-snagwise-dem**. Leave the build command empty; `netlify.toml` sets everything else.
2. **Site configuration → Environment variables → Add a variable**: key `SYNC_PASSCODE`, value a long passcode for the team (four or more random words). Then **Deploys → Trigger deploy**.
3. On each phone or computer: open the site → **Settings → Team sync** → enter the passcode.

Jobs, photos and settings are stored in Netlify Blobs by `netlify/functions/sync.mjs`. Every device works offline and uploads changes when it has a connection. Anyone with the passcode can see and change all jobs: share it only with KMR staff, and change it in Netlify if a device is lost.
