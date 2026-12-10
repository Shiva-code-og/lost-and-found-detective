# The Lost & Found Detective

A campus lost-and-found website for reporting items, finding candidates, verifying ownership, and recording desk pickups. The production workspace uses verified Google accounts and stores campus submissions privately.

## Run the production website

Install Node.js 24.11.1 or a later Node 24 release. Configure `.env` with the Firebase settings below and set `APP_ORIGIN=http://localhost:3000` for local Google sign-in. From this directory run:

```sh
npm ci
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000) and choose **Sign in with Google**. The server starts the matching worker and keeps accounts, reports, photos, and handoff history in `data/live` by default.

## Sign-in and workspace access

| Role | How Google accounts are assigned | Landing page and tools |
| --- | --- | --- |
| **Student** | Default for verified Google accounts | `/dashboard` for report activity, `/reports` for their items, and `/claims` for verification and pickup codes |
| **Finder** | Email listed in `FINDER_EMAILS` | `/finder` to submit found items and `/handoffs` to track their check-ins and returns |
| **Desk staff** | Email listed in `STAFF_EMAILS` | `/desk`, with dedicated **Inventory**, **Match review**, and **Claims** pages |

Use comma-separated email addresses in the server configuration and restart after a role change. Staff assignments take precedence. The server verifies the session on private page requests and redirects people to the pages their account can use. The API independently enforces role permissions and report ownership. Signed-in visitors see their own notifications at `/notifications`. The public **Data library** is available at `/open-data`.

Run `npm run demo` to practice with sample reports. Choose **Open the demo**, then select **Student**, **Finder**, or **Desk staff**. To try another role, use **Switch demo role** in the workspace header. To run the demo beside live Google sign-in, start it in a separate PowerShell window and open [the demo role picker](http://127.0.0.1:3001/sign-in). The numeric loopback host keeps demo cookies separate from the live site on `localhost`.

```powershell
$env:PORT = '3001'
$env:APP_ORIGIN = 'http://127.0.0.1:3001'
npm run demo
```

## Matching and custody

- The SQLite queue uses one background worker with leased jobs and up to three attempts. Intake indexes each new report revision, matching scores open reports of the opposite type, and a separate job sends private in-app alerts. Replaying a notification job leaves one alert per claimant and pair.
- The bundled 2.4 MB INT8 MobileNetV2 model yields 1,280 pooled image features on CPU. Its verified weights are cached under `DATA_DIR/models`. If loading fails, the worker uses local color, edge, and layout features. Reports without both photos redistribute the image weight to the other signals. The website footer shows the active engine, and staff see the scoring mode and individual contributions for each candidate.
- Scores use normalized descriptive terms, category, approximate distance between campus buildings, report timestamps, and image similarity. Strong candidates alert the lost reporter. Staff can contact a claimant or dismiss a borderline candidate. Fixture ground truth lives in `tests/fixtures/ground-truth.json` and is read only by tests.
- Report photos and ownership proof can come from a file or a camera. Live camera preview requires HTTPS or localhost and browser permission. Captured and uploaded images are decoded and size-checked, stripped of EXIF, and stored privately. Report owners and staff can retrieve authorized report photos. Ownership answers, notes, photo proof, and match results for those answers are visible to desk staff. Each claimant gets three attempts per found item.
- Before approval, staff check the item in and record how they compared the evidence. Digital review requires a matching answer and supporting evidence. Staff can also compare independent evidence brought to the desk and record their review. A second staff member handles review and pickup for a staff claimant.
- Approval reserves both reports in one transaction and issues a claimant-only pickup code. At pickup, staff confirm the claimant’s identity and enter the code. Five incorrect code checks pause attempts for 15 minutes. One successful handoff consumes the code. Expiration releases the reservation so staff can review it and issue a fresh code. Codes expire after 24 hours by default.

## Open data and live updates

Choose **Data library** to search **6,922 public Delhi Metro found-item records** from **224 stations**. Filter by category and station, browse pages, and download the entire catalog or the filtered result as CSV. The public source contains 13,713 rows. The bundled catalog retains a selected set of item types, receiving stations and times, and allowlisted color and material terms. The campus matching fixture uses original photos and fictional reports. [Dataset provenance and reproduction](datasets/README.md)

Report processing, new matches, notifications, desk review, claim decisions, and pickup update while the app is open. Firebase mirrors private revision numbers so each authenticated browser can refresh its own authorized view. A server event stream also delivers changes in the local demo or during a Firestore interruption. Photos, ownership answers, pickup codes, and custody records stay in the private application database and volume.

## Firebase and Google sign-in

1. Register a Firebase web app on your Google Cloud project and initialize a Firestore database.
2. In Firebase **Authentication → Sign-in method**, enable **Google**, select a support email, and save. Firebase configures the Google OAuth web client, and the SDK uses that client's ID through the provider. If using a manually created client, enter its credentials in the Firebase provider settings.
3. Add `localhost` for local development and your production hostname under **Authentication → Settings → Authorized domains**. Set the local `APP_ORIGIN` to `http://localhost:3000` so loopback bookmarks use the same authorized hostname.
4. Copy the web app's project ID, API key, app ID, and auth domain into `.env` using `.env.example`. Use `STAFF_EMAILS` and `FINDER_EMAILS` for verified Google accounts that should have desk or finder access. Other Google accounts receive student access. Set `GOOGLE_APPLICATION_CREDENTIALS` to local application credentials during development or use a workload identity on a deployment host.
5. Deploy `firestore.rules` to the chosen app database. On a shared database with existing rules, merge the `lfdLiveUsers` and `lfdDatasets` rules into the existing ruleset. Run `npm run dataset:publish` to import the catalog, then `npm run build` and `npm start`.

For local verification without cloud access, run the Firebase Authentication and Firestore emulators in a separate terminal. Java 21 or later is required for the pinned Firebase CLI.

```sh
npm install --prefix data/firebase-tools --no-save firebase-tools@15.39.0
node data/firebase-tools/node_modules/firebase-tools/lib/bin/firebase.js emulators:start --project demo-lost-found-detective --only auth,firestore
```

With the emulators and Chromium available, `npm run test:firebase` verifies all three Google role sign-ins, direct-route access checks, session refresh and sign-out, the private Firestore revision feed, and the recovery flow on an isolated local database.

## Verify and regenerate

```sh
npm run build
npm test
npm run test:browser
```

The test commands start isolated instances with temporary storage. The API suite checks fixture ranking, photo and text-only matching, edits, access controls, private proof, claim and pickup attempt limits, worker retries, competing approvals, expiry, code reuse, and the model fallback. The Chromium walkthrough tests public filtering and CSV export, camera capture with a simulated webcam, and end-to-end recovery across student and desk views. Browser screenshots are saved under `test-results/`.

Use `npx playwright install chromium` if Chromium is unavailable. On a Windows directory containing `&`, use `node node_modules/playwright/cli.js install chromium` to avoid command-shim quoting issues. You can also set `CHROME_PATH` to an installed Chrome executable. The original item renders are checked in. `npm run assets` regenerates the 27 fictional photo files and dashboard illustration from `demo/objects.json`.

## Deploy one persistent instance

Vercel can serve the public home page and Data library. Reports, Google sign-in, private uploads, and the matching worker run on a persistent Node host. Set `CAMPUS_WORKSPACE_URL` in Vercel to that host's HTTPS origin. The hosted site will then send workspace visitors there. Use the workspace origin in `APP_ORIGIN` on the Node host and authorize it in Firebase Authentication.

For a temporary judging link, run the Docker image in demo mode with a fresh `/data` volume, set `APP_ORIGIN` to the public HTTPS address, and share its `/sign-in` page. Set `POLL_UPDATES=1` when the proxy does not support server-sent events. Share only the demo instance and keep the server and proxy running throughout judging.

Copy `.env.example` to `.env` for local configuration. `npm start` runs the production build in live mode and defaults to `data/live`. Set `DATA_DIR` to persistent storage. Keep the SQLite files, private uploads, model cache, and generated application secret on the same persistent volume. Set `APP_ORIGIN` to the externally visible HTTPS URL when serving behind a reverse proxy. The application then sets secure cookies and validates browser mutation origins against that URL.

Google users can sign in directly and receive the roles listed above. For an installation using local password accounts, enable `CAMPUS_PASSWORD_LOGIN=1`, set `ACCOUNT_PASSWORD` in the environment, and run the account command with the same live `DATA_DIR` as the server:

```sh
npm run account -- --role staff --email desk@example.edu --name "Campus Desk"
npm run build
npm start
```

Use `student` or `finder` when provisioning local campus accounts. Clear `ACCOUNT_PASSWORD` from the shell when done. For Docker, supply the Firebase and `APP_ORIGIN` settings in `campus.env`, mount application credentials if used, and give `/data` a persistent volume:

```sh
docker build -t lfd-detective .
docker run --rm -p 127.0.0.1:3000:3000 --env-file campus.env -v lfd-live:/data lfd-detective
```

For local password provisioning in Docker, use `docker run --rm --env-file provisioning.env -v lfd-live:/data lfd-detective npm run account -- --role staff --email desk@example.edu --name "Campus Desk"`. The separate provisioning file supplies `ACCOUNT_PASSWORD` and any persistent secret configuration. Keep that password out of the web server’s runtime environment.

## Design references and photo credit

The desk uses task shortcuts that open filtered queues and labeled tables with search beside the records. The layout draws on the dashboard examples from shadcn and Tremor and the Next.js invoices example. [shadcn dashboard](https://github.com/shadcn-ui/ui/tree/main/apps/v4/registry/new-york-v4/blocks/dashboard-01) · [Tremor dashboard](https://github.com/tremorlabs/template-dashboard-oss) · [Next.js dashboard](https://github.com/vercel/next-learn/tree/main/dashboard/final-example)

The campus reading-room photo is by Chevsapher and is available under CC0. [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:UT_Austin_Main_Building,_Library_Reading_Room,_2025.jpg)

## Before a campus rollout

Replace the example campus buildings and distances, provision verified campus accounts or connect campus single sign-on, and choose who may act as desk staff. Configure HTTPS, restrict access to persistent storage, and establish backup and retention rules for photos and ownership evidence. Evaluate matching thresholds on consented campus examples, then establish the real desk’s check-in, proof-of-ownership, and pickup procedures.
