# PG Moulding QC backend

This is the Express and MongoDB backend for the MERN project. It runs on Windows with the local MongoDB service and uses fictional PG records. The React authentication client in `client/` consumes `/api/v1`. Role dashboards are initial landing pages; the admin access request panel is connected.

## Run locally

From the project root in PowerShell, run the following. Use a Node.js LTS release that meets `package.json` and MongoDB listening on `127.0.0.1:27017`.

```powershell
npm.cmd ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd run seed
npm.cmd start
```

Use `npm.cmd run dev` for watch mode. From another terminal, check the health endpoint.

```powershell
Invoke-RestMethod 'http://127.0.0.1:4000/api/v1/health'
```

Run `npm.cmd test` from the repository root. The tests use an independently named local MongoDB database and remove that database afterward. Demo seeding is safe to rerun and preserves edits to existing demo records.

### Create a Superadmin directly

Run this command from the repository root with MongoDB running:

```powershell
npm.cmd run seed:admin -- admin@pg.example "System Administrator"
```

Enter a password of at least 6 characters twice for local console-email testing (15 characters with SMTP configured) when prompted. The password is hidden and stored as a scrypt hash. The command creates a verified active Superadmin or activates the untouched seeded demo admin; it refuses to overwrite or promote existing accounts. Use an approved company domain configured in .env. No credentials are committed to GitHub.

### Run the React authentication client

Keep the backend running on port 4000. In a second terminal at the repository root:

```powershell
Set-Location .\client
npm.cmd ci
npm.cmd run dev
```

Open http://127.0.0.1:5173 (not localhost), sign in with your seeded admin, and verify that the AuthProvider routes you to /admin. The admin page lists pending membership requests and supports approval or rejection. Other role destinations are initial protected workspaces, not complete inspection screens yet. The client proxies API calls to the local backend. Run npm.cmd test and npm.cmd run build inside client to verify routing and compilation.

### Activate local accounts

After seeding, run these commands from the repository root in another terminal. Each command prints a short-lived link. Open the link with the client running, set a password, and sign in with the corresponding `@pg.example` address. Skip the admin demo activation if you already ran seed:admin.

```powershell
npm.cmd run accounts:demo -- owner
npm.cmd run accounts:demo -- admin
npm.cmd run accounts:demo -- qc
npm.cmd run accounts:demo -- operator
npm.cmd run accounts:demo -- supervisor
npm.cmd run accounts:demo -- qa
```

For example, the Technical Owner signs in as `owner@pg.example`. The seeded account keys `process`, `production`, and `tooling` can also be activated if you want to test the four-stage packet workflow. Already activated accounts use their existing passwords. Recover them through **Forgot password?** on the sign-in screen.

To test a new employee, select **Sign up**, choose a role and use plant code `PGTL`. Use an unused `@pg.example` address. The backend terminal shows the email activation or reset link. After activating the employee and choosing a password, log in as Superadmin, open **Access administration**, and approve the verified request. Switch back to the employee to see the assigned workspace.

To test privileged onboarding, the Technical Owner can invite a new Superadmin from **Technical operations**. To provision a Technical Owner from the local server, use `npm.cmd run accounts:invite -- technical-owner owner2@pg.example "Second Owner"`.

Local email uses the reserved `pg.example` domain. To test a real company mailbox on a local installation, set `COMPANY_EMAIL_DOMAINS`, `SMTP_URL`, and `MAIL_FROM` in `.env` and restart. `CLIENT_ORIGIN` controls the local app address used in email links. SMTP credentials belong in the private `.env` file.

## Backend stages

| Stage | Implemented workflow |
| --- | --- |
| 1. API foundation | Environment configuration, MongoDB startup, indexes, health endpoint, versioned routes, and JSON errors. |
| 2. Organization and catalog | PG locations, plants, machines, two- and three-shift examples, twelve SAP codes, searchable catalog, and bulk JSON import with per-row results. SAP codes are strings so leading zeros survive import. |
| 3. Access and controlled revisions | Company email validation and verification, password sign-in and reset, one-time privileged invitations, Superadmin approval and revocation, cookie sessions, and role and plant checks. Linked customer specification, PG inspection standard, and machine parameter references. QA publishes a revision authored by QC. |
| 4. Production and inspections | A run pins its approved machine/product revision. The API schedules the first part, two-hour inspections measured from run start, and last part. QA verifies the first part and clears held measurements after a passing recheck. |
| 5. Shift close and verification | A requested shift batch executes when its scheduled shift ends. The worker keeps tracked evidence for every run it sees, holds incomplete runs, reports missing reviewer roles, and resumes interrupted routing. Packet decisions proceed through four levels. A returned packet can be corrected and resubmitted as a new revision. |
| 6. Retrieval and verification | Scoped run search, approval inboxes, batch details, version checks, and inspection and decision history. Integration tests exercise the API against MongoDB, including a 150-run batch. |

The demo fixes plant times to IST and treats a production run as belonging to one shift. The four reviewer roles are QA In-charge, process engineering, production engineering, and tool room, in that order. Confirm the timing and stage order against PG's procedures before rollout.

## Structure

```text
Moulding-qc/
  src/
    app.js             Express app and route registration
    server.js          Startup, shift worker polling and shutdown
    config.js          Local environment validation
    database.js        MongoDB connection and index initialization
    models.js          Mongoose schemas and indexes
    middleware/        Identity, role and plant scope
    routes/            Sign-in, access, catalog, runs and approvals
    services/          Accounts, email, inspections and batch workflows
    lib/               Shared input validation and shift calculations
    scripts/           Repeatable dummy seeding
  test/                MongoDB and HTTP integration tests
  client/              React authentication and role-based workspaces
```

## Try the API in workflow order

All paths below start with `/api/v1`. Use `POST /auth/login` with the activated account's `email` and `password`, then retain the returned session cookie in your API client. Sign in again with the specified account when switching roles.

1. Use `qc` to read `GET /organization` and `GET /products`. Create a product using `POST /products` or import rows through `POST /products/import`. Each row takes `sapCode`, `name`, and `customer`.
2. Use `qc` to create a quality revision through `POST /revisions`. It takes `sapCode`, `machineId`, `revision`, `sourceReference`, `standardReference`, `parameterReference`, `parameterSummary`, `lowerLimit`, `upperLimit`, and `effectiveAt` with its offset. Use `qa` with `POST /revisions/:id/publish` and pass the current `version`. The seed includes published demo standards for `PGTL-M2`.
3. Use `supervisor` to create a run through `POST /runs` with `runCode`, `sapCode`, `machineId`, `lot`, `shift`, `productionDate`, `startsAt`, and `endsAt`. A retry with the same run code and details returns the existing run. The seed provides `RUN-1042` for an already-ended demo shift.
4. Use `operator` to submit `{ "version": 0, "dimension": 61.95, "appearance": "pass" }` to `POST /runs/RUN-1042/tasks/0/readings`. Use `qa` at `POST /runs/RUN-1042/tasks/0/qa-decision` with the returned run version and `{ "decision": "approve" }`. Read the updated run and enter the other readings by their zero-based index. Send the latest run version with every change.
5. Use `supervisor` to submit a shift batch through `POST /batches` with `{ "plantId": "PGTL", "productionDate": "2026-12-07", "shift": "A" }`. Poll `GET /batches/:id` for routed and held runs. A supervisor can request `POST /batches/:id/retry` after resolving holds or adding a late run. Corrections to returned packets use `POST /runs/:id/submit` with the latest version.
6. Use `qa`, `process`, `production`, then `tooling` to find the next assigned packet through `GET /approvals/mine` and submit `POST /runs/:id/decision` with `version`, `packetNumber`, and `decision`. A `return` decision also takes `reason`. Use `GET /runs/:id` to inspect retained readings and decisions.

To try user verification, use `POST /auth/signup` with `name`, `email`, `role`, and `plantId`. Use `POST /auth/activate` with the emailed `code` and a new `password`. Review as `admin` through `GET /access/requests`, then send `decision` and `version` to `PATCH /access/requests/:id`. `GET /access/members` lists existing memberships.

## Design research and remaining work

Each run stores its inspections and packet history together. MongoDB writes a single document atomically, and Mongoose optimistic concurrency rejects competing edits. Unique indexes protect the identity of quality revisions. The shift worker can retry after saving a packet but before recording its batch outcome because submission recognizes the existing packet. [MongoDB atomicity](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/) · [Mongoose optimistic concurrency](https://mongoosejs.com/docs/guide.html#optimisticConcurrency)

The service binds to loopback. It uses scrypt for password storage and expiring server-side sessions in HttpOnly, SameSite cookies. A password reset invalidates existing sessions. Use PG's corporate identity provider and MFA for the production rollout. [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) · [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) · [Microsoft identity claims validation](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation)

The draft forms cover one dimensional result and one appearance result. Completing the templates requires PG-approved time-check and last-part forms, full inspection point definitions, per-sample readings, and approved machine parameter fields. Spreadsheet upload and export, bulk Excel mapping, production-order reconciliation, email notifications, and React inspection workbench and additional role screens are subsequent integration stages. The current batch covers runs present in this backend for the selected shift, with late records picked up on retry.

## Sign-in image

The built-in ImageGen tool generated `client/public/images/moulding-cell.jpg` with this prompt:

> Photorealistic editorial photo for the left panel of an industrial quality-control sign-in screen. Portrait 4:5 crop. A modern, tidy injection moulding cell in an Indian manufacturing plant, viewed from human eye level: the steel body of the large injection moulding press with its closed safety window, neatly organised production line, cool jade machine accents and subtle warm indicator light. Moody natural factory lighting, refined deep forest green and charcoal blacks, realistic brushed steel and concrete. Strong subject in the center and upper half, dark quiet lower portion for overlay text positioned by the website. No people, no writing, no logos, no watermark. Authentic factory scene, subtle photographic texture, realistic proportions.

### Temporary .com test accounts

For local testing only, set `ALLOW_TEST_COM_EMAILS=true` in the backend root's private .env file. Keep `COMPANY_EMAIL_DOMAINS=pg.example` or your approved domain list. With console email delivery (no SMTP_URL), valid .com addresses can sign in, sign up, or be seeded using `npm.cmd run seed:admin -- yourname@gmail.com`. Restart the backend after editing .env. Set the flag to false after testing; console activation links are not sent to real mailboxes.
