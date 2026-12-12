# PulseHook Test Environment

A lightweight, standalone Node.js and Express web application designed as an independent monitoring target and failure-simulation platform for demonstrating **PulseHook** (HTTP uptime, keyword verification, JSON validation, response-time monitoring, intermittent failures, and service recovery).

---

## 1. Project Structure

```text
pulsehook-test-environment/
├── .env.example                # Sample environment configuration
├── .gitignore                  # Git ignore rules (.env, node_modules, logs)
├── package.json                # Dependencies, Node engine, and npm scripts
├── render.yaml                 # Render Blueprint deployment configuration
├── server.js                   # HTTP server entrypoint (process.env.PORT + graceful shutdown)
├── public/
│   ├── index.html              # "PulseHook Test Environment" dashboard UI
│   ├── styles.css              # Responsive dark-telemetry styling
│   └── app.js                  # Dashboard logic, live probes, and session-backed controls
├── src/
│   ├── app.js                  # Express app factory, Helmet CSP, and middleware wiring
│   ├── config.js               # Environment loading and bounded integer configuration
│   ├── state.js                # Shared in-memory simulation state and activity log
│   ├── middleware/
│   │   ├── auth.js             # Constant-time DEMO_ADMIN_TOKEN and HttpOnly session auth
│   │   ├── rateLimiters.js     # Public, admin, and brute-force rate limiters
│   │   └── errorHandler.js     # 404 and safe JSON error handling
│   └── routes/
│       ├── monitorRoutes.js    # GET /, /health, /api/status, /keyword, /fail, /slow, /api/unstable
│       └── adminRoutes.js      # POST /api/admin/* and POST /api/simulate/* endpoints
└── tests/
    └── server.test.js          # Automated integration and security test suite
```

---

## 2. Local Installation

Prerequisites: **Node.js >= 18.0.0** and **npm**.

```bash
git clone <your-repository-url>
cd pulsehook-test-environment
npm install
```

Create a `.env` file from `.env.example`:

```bash
cp .env.example .env
```

Edit `.env` and set a strong secret for `DEMO_ADMIN_TOKEN`:

```env
PORT=3000
NODE_ENV=development
DEMO_ADMIN_TOKEN=your-strong-random-admin-token
SLOW_DELAY_MS=5000
```

> You can generate a random token with:
> `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

---

## 3. Running Locally

Start the production server:

```bash
npm start
```

Or run in watch mode during development:

```bash
npm run dev
```

Open the dashboard at: `http://localhost:3000`

Run the automated test suite:

```bash
npm test
```

---

## 4. Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | Port the HTTP server listens on. Render sets this automatically. |
| `NODE_ENV` | No | `development` | Runtime mode (`development` or `production`). |
| `DEMO_ADMIN_TOKEN` | Yes (for controls) | `""` (disabled) | Secret token required to unlock dashboard controls and call `POST /api/simulate/*`. If unset, admin endpoints fail closed with HTTP `503`. |
| `SLOW_DELAY_MS` | No | `5000` | Default response delay in milliseconds (`100`–`30000`) for `GET /slow`. |

---

## 5. API Endpoint Reference

### Public Monitoring Endpoints

| Method | Path | Expected Status | Description |
| --- | --- | --- | --- |
| `GET` | `/` | `200` | Serves the **PulseHook Test Environment** web dashboard. |
| `GET` | `/health` | `200` / `503` | Returns JSON health payload (`200` when healthy, `503` when failure simulation is active). |
| `GET` | `/api/status` | `200` | Returns JSON with overall status, service metadata, simulation state, hit counts, and server activity log. |
| `GET` | `/keyword` | `200` | Returns JSON containing the exact text `PULSEHOOK_TEST_OK`. |
| `GET` | `/fail` | `503` | Dedicated permanent failure endpoint that always returns HTTP `503` JSON. |
| `GET` | `/slow` | `200` | Delays response by configured duration (default `5000` ms) before returning HTTP `200` JSON. |
| `GET` | `/api/unstable` | `200` / `5xx` | Predictable, configurable intermittent failure endpoint (defaults to failing every 3rd request with `503`). |

### Administrative Authentication & Simulation Endpoints

All state-changing routes require `POST` and authentication via either:
- `Authorization: Bearer <DEMO_ADMIN_TOKEN>` or `X-Admin-Token: <DEMO_ADMIN_TOKEN>` header, **or**
- An authenticated dashboard `HttpOnly` session cookie obtained via `POST /api/admin/login`.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/admin/session` | Public | Returns `{ authenticated, tokenConfigured }` without ever exposing the token. |
| `POST` | `/api/admin/login` | Token in body | Validates `{ "token": "..." }` against `DEMO_ADMIN_TOKEN` and sets an `HttpOnly`, `SameSite=Strict` session cookie. |
| `POST` | `/api/admin/logout` | Cookie / Header | Destroys the active admin session and clears the session cookie. |
| `POST` | `/api/simulate/fail` | Required | Switches `/health` to return HTTP `503`. |
| `POST` | `/api/simulate/recover` | Required | Restores `/health` to return HTTP `200`. |
| `POST` | `/api/simulate/slow` | Required | Configures slow simulation: `{ "enabled": true, "delayMs": 5000, "applyToHealth": false }`. |
| `POST` | `/api/simulate/unstable` | Required | Configures `/api/unstable`: `{ "mode": "every-n" \| "always-fail" \| "always-pass", "failEvery": 3, "failStatus": 503, "resetCounter": true }`. |
| `POST` | `/api/simulate/reset` | Required | Restores all settings to default healthy state (`healthy=true`, `slowMode=false`, `slowDelayMs=5000`, `unstable=every-n/3`). |

---

## 6. Deploying as a Separate Render Web Service

Because this app is completely independent of your main PulseHook codebase and uses no database, you can deploy it in its own Git repository as a separate Render Web Service:

1. Push this project directory to a dedicated GitHub/GitLab repository.
2. In the [Render Dashboard](https://dashboard.render.com/), click **New +** &rarr; **Web Service** (or **Blueprint** to use `render.yaml`).
3. Connect the new repository and configure:
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/` (do **not** use `/health` here, because `/health` intentionally returns HTTP `503` when simulating failures, which would cause Render to restart your service)
4. Under **Environment Variables**, add:
   - `NODE_ENV` = `production`
   - `DEMO_ADMIN_TOKEN` = `<your-generated-secret-token>`
   - `SLOW_DELAY_MS` = `5000`
5. Click **Create Web Service** and wait for deployment to go live (for example, `https://pulsehook-test-env.onrender.com`).

> **Notes for Render:**
> - If deploying via Blueprint (`render.yaml`), Render auto-generates `DEMO_ADMIN_TOKEN`. Copy the generated value from **Render Dashboard &rarr; Your Service &rarr; Environment** before unlocking the dashboard UI.
> - Render's free tier spins down after ~15 minutes of inactivity; the next incoming request wakes the service in its default healthy state.

---

## 7. Configuring and Using the Administrative Token

`DEMO_ADMIN_TOKEN` is **never embedded** in HTML, CSS, or frontend JavaScript.

### Using the Dashboard UI
1. Open your deployed dashboard URL (e.g. `https://pulsehook-test-env.onrender.com`).
2. Enter your `DEMO_ADMIN_TOKEN` in the **Admin Token** password field and click **Unlock Controls**.
3. The server validates the token in constant time and issues an `HttpOnly`, `SameSite=Strict` session cookie (`Secure` automatically enabled over HTTPS).
4. Use **Simulate Failure**, **Recover Service**, **Simulate Slow Response**, **Apply Unstable Config**, or **Reset to Default Healthy** during your presentation.
5. Click **Lock Controls** when finished.

### Using API Requests (`curl`)
```bash
# Trigger simulated failure
curl -X POST https://your-service.onrender.com/api/simulate/fail \
  -H "Authorization: Bearer YOUR_DEMO_ADMIN_TOKEN"

# Recover service
curl -X POST https://your-service.onrender.com/api/simulate/recover \
  -H "X-Admin-Token: YOUR_DEMO_ADMIN_TOKEN"

# Configure slow response (8 seconds)
curl -X POST https://your-service.onrender.com/api/simulate/slow \
  -H "X-Admin-Token: YOUR_DEMO_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"enabled":true,"delayMs":8000,"applyToHealth":false}'
```

---

## 8. Connecting to PulseHook

Replace `https://your-test-app.onrender.com` with your Render service URL when adding monitors in PulseHook:

1. **Homepage Uptime Monitor (`GET /`)**
   - **Monitor Type:** HTTP(S)
   - **URL:** `https://your-test-app.onrender.com/`
   - **Expected Status Code:** `200`

2. **Interactive Health & Recovery Monitor (`GET /health`)**
   - **Monitor Type:** HTTP(S) + JSON Validation
   - **URL:** `https://your-test-app.onrender.com/health`
   - **Expected Status Code:** `200`
   - **JSON Assertion:** `status == "healthy"` and `healthy == true`
   - **Live Demo Flow:** Click **Simulate Failure** in the dashboard &rarr; `/health` switches to `503` and triggers a PulseHook downtime alert; click **Recover Service** &rarr; `/health` returns `200` and triggers recovery notification.

3. **Service Status JSON Monitor (`GET /api/status`)**
   - **Monitor Type:** JSON Validation
   - **URL:** `https://your-test-app.onrender.com/api/status`
   - **Expected Status Code:** `200`
   - **JSON Assertion:** `healthy == true` or `status == "healthy"`

4. **Keyword Monitor (`GET /keyword`)**
   - **Monitor Type:** Keyword
   - **URL:** `https://your-test-app.onrender.com/keyword`
   - **Expected Status Code:** `200`
   - **Required Keyword:** `PULSEHOOK_TEST_OK`

5. **Dedicated Failure Alert Monitor (`GET /fail`)**
   - **Monitor Type:** HTTP(S)
   - **URL:** `https://your-test-app.onrender.com/fail`
   - **Expected Status Code:** `200` (will immediately fail with `503` to verify alert delivery)

6. **Response-Time Threshold Monitor (`GET /slow`)**
   - **Monitor Type:** HTTP(S) / Response Time
   - **URL:** `https://your-test-app.onrender.com/slow`
   - **Expected Status Code:** `200`
   - **Response-Time Threshold:** e.g. `2000` ms (exceeded by the ~`5000` ms delay)
   - **Request Timeout:** Set >= `10000` ms so the monitor measures latency rather than timing out prematurely.

7. **Intermittent Failure Monitor (`GET /api/unstable`)**
   - **Monitor Type:** HTTP(S) with Retries / Flapping Detection
   - **URL:** `https://your-test-app.onrender.com/api/unstable`
   - **Expected Status Code:** `200`
   - **Behavior:** Fails predictably every 3rd request (`503`) by default, or configure `failEvery` / `mode` from the dashboard.
