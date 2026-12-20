<div align="center">

# SYGNAL — Fog-Crash Early-Warning & Highway Safety Platform

**Warn the cars behind — 250 to 300 metres before they can see the crash in dense fog.**

Built for **WeMakeDevs × AWS Winter Hacks**

[![AWS Lambda](https://img.shields.io/badge/AWS-Lambda_(sygnal--detector)-FF9900?style=flat-square&logo=awslambda&logoColor=white)](#how--where-aws-is-used)
[![Amazon DynamoDB](https://img.shields.io/badge/Amazon-DynamoDB_(60s_Cooldown)-4053D6?style=flat-square&logo=amazondynamodb&logoColor=white)](#how--where-aws-is-used)
[![Amazon RDS](https://img.shields.io/badge/Amazon-RDS_PostgreSQL_(18_Tables)-527FFF?style=flat-square&logo=amazonrds&logoColor=white)](#how--where-aws-is-used)
[![Amazon S3](https://img.shields.io/badge/Amazon-S3_Video_Storage-569A31?style=flat-square&logo=amazons3&logoColor=white)](#how--where-aws-is-used)
[![Amazon Polly](https://img.shields.io/badge/Amazon-Polly_EN%2FHI_Voice-00A4A6?style=flat-square&logo=amazonwebservices&logoColor=white)](#how--where-aws-is-used)
[![Next.js 16](https://img.shields.io/badge/Next.js-16_App_Router-000000?style=flat-square&logo=nextdotjs&logoColor=white)](#6-technology-stack)
[![Watch Demo on YouTube](https://img.shields.io/badge/YouTube-Watch_Full_Demo-FF0000?style=flat-square&logo=youtube&logoColor=white)](https://www.youtube.com/watch?v=M2sf0mwvx34)

![SYGNAL Landing Hero](docs/screenshots/01-landing-editorial.jpg)
![Driver Lock-Screen and Map Delivery](docs/screenshots/01b-landing-delivery.jpg)

| Resource | Link |
| --- | --- |
| **Live Deployed App (AWS Amplify)** | https://sygnal.amplify.app/ |
| **Full Demo Video (YouTube)** | https://www.youtube.com/watch?v=M2sf0mwvx34 |

</div>

> **Transparency note:** Some views run on **live cloud & external services** (AWS Lambda detector, Amazon DynamoDB cooldown table, Amazon RDS PostgreSQL, Amazon S3, Amazon Polly, OpenWeather, Open-Meteo, Groq LLM, Nominatim/OSRM, and n8n → Telegram webhooks), while the 3D highway crash scenes, NH-XX demo corridor topology, and demo traffic streams are **simulated** for safe, repeatable demonstrations. Telecom cell-broadcast delivery is planned behind a pluggable adapter.

---

## Table of Contents

1. [How & Where AWS Is Used (Cloud Architecture Spotlight)](#how--where-aws-is-used)
2. [Visual Feature Tour (Main Features First)](#visual-feature-tour)
3. [Project Overview & The Problem](#3-project-overview--the-problem)
4. [System Architecture](#4-system-architecture)
5. [End-to-End Detection & Alert Flow](#5-end-to-end-detection--alert-flow)
6. [Technology Stack](#6-technology-stack)
7. [Application Pages & Routes](#7-application-pages--routes)
8. [API Endpoints Reference](#8-api-endpoints-reference)
9. [Repository Structure](#9-repository-structure)
10. [Local Setup & Development](#10-local-setup--development)
11. [Environment Variables](#11-environment-variables)
12. [AWS, Database & Automation Setup](#12-aws-database--automation-setup)
13. [Verification, Performance & Smoke Tests](#13-verification-performance--smoke-tests)
14. [Known Limitations & Roadmap](#14-known-limitations--roadmap)
15. [Team & Credits](#15-team--credits)

---

## How & Where AWS Is Used

**AWS is the backbone of SYGNAL's real-time detection, deduplication, bilingual voice warning, persistent operations storage, video evidence storage, and least-privilege deployment model.**

![SYGNAL Built on AWS Pipeline](docs/screenshots/16-landing-aws.png)
*Interactive pipeline section on the landing page (`AwsStack.tsx`): **AWS Lambda**, **Amazon DynamoDB**, and **Amazon Polly** run live alongside **Amazon RDS PostgreSQL** and **Amazon S3** in the backend; **AWS IoT Core**, **Amazon Kinesis**, **Amazon EventBridge**, and **Amazon Location Service** are honestly labelled **Planned** to complete the full production telemetry loop.*

### AWS Architecture Flow (Live vs. Planned)

```mermaid
flowchart LR
    subgraph App["Next.js 16 Server (AWS Amplify-ready)"]
        ACC["/api/ahead/accident\naccident.ts"]
        VOX["/api/ahead/accident/voice\nroute.ts"]
        STORE["Repository & Ops Store\nrepository.ts · operations-store.ts"]
        CLIP["/api/ahead/cameras/[id]/clip\ns3.ts"]
        CREDS["Least-Privilege Resolver\ndetector-credentials.ts"]
    end

    subgraph LiveAWS["LIVE AWS SERVICES (Production-Wired Today)"]
        IAM["AWS IAM\nsygnal-recorder & sygnal-detector-role\n(non-AWS_* prefix isolation)"]
        LAM["AWS Lambda\nsygnal-detector\nnodejs22.x · 512 MB · ap-south-1"]
        DDB["Amazon DynamoDB\nsygnal-alerts\nPAY_PER_REQUEST · 60 s TTL"]
        POL["Amazon Polly\nNeural Voice: Kajal\n(en-IN & hi-IN MP3)"]
        RDS["Amazon RDS PostgreSQL\nSSL Pool · 18 Tables\n(14 core + 4 nav/sim)"]
        S3["Amazon S3\nBucket: aws-winter-hack\n(clips & evidence)"]
    end

    subgraph PlannedAWS["PLANNED AWS PIPELINE"]
        IOT["AWS IoT Core"]
        KIN["Amazon Kinesis"]
        EVB["Amazon EventBridge"]
        LOC["Amazon Location Service"]
    end

    IOT -.-> KIN -.-> LAM
    ACC -->|"InvokeCommand"| LAM
    LAM -->|"Conditional PutItem\n(60s cooldown)"| DDB
    LAM -.-> EVB -.-> LOC
    VOX -->|"SynthesizeSpeechCommand"| POL
    STORE -->|"pg SSL pool"| RDS
    CLIP -->|"PutObject / GetObject\nDeleteObject / HeadBucket"| S3
    CREDS -.->|"Scoped credentials"| IAM
    IAM -.-> LAM
    IAM -.-> POL
```

---

## Visual Feature Tour

SYGNAL is a **complete dual-interface highway safety system** serving both **drivers on the road** (`/driver` — live navigation, weather warnings, and safe pull-over routing) and **highway authorities in the control room** (`/dashboard/*` — night-highway live wall, 3-camera CV corridor analysis, Groq AI risk reasoning, incident management, and action tracking).

### 1. Control Room Night-Highway Live Wall (`/dashboard`)
![Control Room Night-Highway Live Wall](docs/screenshots/05-control-room-road.png)
> **Authority interface — live operations overview:** Full-screen dark operations wall (`RoadWall.tsx`) rendering simulated night traffic moving along **NH-XX (km 10–46)** with glowing headlight cones, labeled pull-over infrastructure (*Parking*, *Fuel, rest bay*, *Police post*, *Service plaza*, *Toll, hospital*), live clock & **OpenWeather** readout (`16°C, overcast clouds, Visibility 10 km`), the **Latest accidents** feed pulled from **Amazon RDS** (showing linked DynamoDB ID `A1-E-14.5`), and the prominent **Run the demo** button. When an active accident triggers, the wall flashes red and opens the full `AccidentPopup.tsx` timeline with **Amazon Polly** readout.

![Control Room Accident Detected Popup](docs/screenshots/05b-accident-popup.jpg)
![Control Room Accident Watch Console](docs/screenshots/05c-accident-watch.jpg)
> **Automated crash detection & multi-channel dispatch (`/dashboard` popup & `/dashboard/accident`):** Shows the live **Accident Detected** overlay (`NH-XX km 24 Southbound`, `4 vehicles stopped in fog`, safe stop at `km 22`, police post `3 km away`, **Send patrol** & **Play voice** via Amazon Polly) alongside **Accident Watch**, displaying the 300 m upstream warning zone, `n8n accepted it (HTTP 200)` authority/driver Telegram confirmations, and the bilingual EN/HI driver lock-screen alert.

### 2. Driver Navigation Cockpit — Satellite View & Live Demo (`/driver`)
![Driver Cockpit Satellite Live Demo](docs/screenshots/11-driver-demo-satellite.png)
> **Driver interface — live maps & early warning:** Flagship keyless automotive cockpit (`DriverLiveMap.tsx` + `DriverNavigationClient.tsx` + `driver-cockpit.css`) running a coordinated simulation in **real time over SSE**:
> - **Map:** Default keyless **Esri Satellite** imagery with place/boundary labels (`OSM`, `Streets`, `Dark`, `Satellite`, `Corridor ON`, `SB + NB`, `Pin Dest`, `Schematic` controls). Shows Zone B fog-basin overlay, red/gray exact polyline split right under the vehicle arrow tip, labeled camera pills (`C3 · KM 21`, `C4 · KM 24`), `FILTERED · NB` opposite-lane rejection badge, and floating **distance-tagged safe pull-over pins** (`Fuel · 590 m`, `Police · 5.6 km`).
> - **Speed Controls (new in `6e9aec0`):** `1×` / `2×` / `4×` selector pill inside the floating bottom dock paired with `60 fps` `requestAnimationFrame` vehicle glide and `150 ms` server ticks.
> - **Right Panel:** High-contrast Destination Search, **`DEMO` Safe Pull-Over Stops** with one-tap **`Route`** redirection, **`LIVE` Open-Meteo Route Weather** card (`12.8°C`, `4.6 km` visibility, `91%` humidity, `7 km/h` wind), and **Active Hazards Ahead** chips.

### 3. Full-System Highlight: Three-Camera Corridor Monitoring, CV Output & Groq Authority Control (`/dashboard/corridor` → `/dashboard/risk` → `/dashboard/recommendations`)

SYGNAL bridges **both sides of highway safety** inside one synchronized platform:
- **For Drivers (`/driver`):** Real-time maps, direction-filtered hazard alerts, live fog/weather warnings, spoken bilingual alerts, and safe pull-over routing.
- **For Highway Authorities (`/dashboard/corridor`, `/dashboard/risk`, `/dashboard/recommendations`):** End-to-end **Upstream → Midstream → Downstream** camera monitoring, computer-vision clip processing (`YOLOv8 + OpenCV`), consolidated **Groq AI (`openai/gpt-oss-120b`)** risk assessments fused with live **OpenWeather** observations, and **human-in-the-loop operator action tracking** backed by **Amazon RDS PostgreSQL**.

#### Step A — Three-Camera Pipeline Input & YOLO/OpenCV Detections (`/dashboard/corridor` & `/dashboard/cameras/[cameraId]`)
![Three-Camera Corridor Monitoring](docs/screenshots/07-corridor-cameras-pipeline.jpg)
![Latest YOLO and OpenCV Detections](docs/screenshots/07b-yolo-detections.jpg)
> **Sequential upload, real YOLO/OpenCV processing & gating:** Operators upload clips for `Camera 1 · KM 12 Gantry` (Upstream), `Camera 2 · KM 18 Overpass` (Midstream), and `Camera 3 · KM 21 Basin Entry` (Downstream). Each clip is processed by `backend/video_analyzer.py` (`YOLOv8 + OpenCV`), producing bounding-box evidence frames (`00:01`–`00:07`), vehicle counts (`34` detections), movement trends (`Slowing`, `Sudden Slowing`), and density (`2.27 veh/frame`). **Run Corridor Analysis** unlocks only after all 3 clips reach `3 / 3 Completed`.

#### Step B — Real Consolidated Groq AI Risk Assessment Output (`/dashboard/risk`)
![Consolidated Groq Corridor Risk Assessment Results](docs/screenshots/19-corridor-groq-results.png)
> **Live RDS-persisted output from completed 3-camera analyses (`Zone B · cor-dab22c3f` and `Zone A · cor-02d45f13`, model `openai/gpt-oss-120b`):**
> - **Zone B — Fog Basin Corridor (`RISK: MODERATE`, `CONFIDENCE: LOW`):** Cross-camera comparison detects **sudden slowing on midstream Cam-5** (`1.42 veh/frame`) and **brief queue formation on downstream Cam-6** (`2.27 veh/frame`) while live OpenWeather reads `16.9°C`, `10 km` visibility (`Weather Risk: LOW`).
> - **Zone A — North Approach (`RISK: MODERATE`, `CONFIDENCE: MEDIUM`):** Identifies a downstream-propagating disturbance near **KM 21 Basin Entry (`Cam-3`)**, issuing actionable recommendations (*Activate VMS signage*, *Deploy patrol unit*, *Schedule camera maintenance*, *Implement temporary ramp metering*).
> - **Expanded Section 4 — Evidence & Data Reliability:** Demonstrates SYGNAL's strict engineering honesty — explicitly flagging motion blur/defocus (`100%` of sampled frames on Zone B) and refusing to fabricate absolute `km/h` speeds on uncalibrated cameras.

#### Step C — Post-Analysis Operator Actions & Verified Decisions (`/dashboard/recommendations`)
![Post-Analysis Operator Actions and Approvals](docs/screenshots/20-corridor-actions.png)
> **Actionable authority control loop after analysis completes:** Shows the live status of each Groq-generated recommendation after control-room review and audit logging in **Amazon RDS PostgreSQL**:
> - **Zone B:** *Increase real-time monitoring of Camera 5 and Camera 6 feeds* → **`HIGH · APPROVED`**
> - **Zone A:** *Deploy a patrol unit to visually verify conditions at the basin entry.* → **`MEDIUM · COMPLETED`**
> - Remaining measures stay queued as **`PENDING`** until approved, assigned, completed, or dismissed (with mandatory operator note/reason stored in `audit_events`).

*(Note: On this local Windows laptop the optional Python `cv2`/`ultralytics` worker is not installed, so screenshots **B** and **C** display the real, already-processed 3-camera corridor sessions and Groq assessments retrieved live from Amazon RDS PostgreSQL.)*

### 4. Coordinated Live Demo Control Room & System Trace (`/dashboard/demo`)
![Live Demo Control Room and System Trace](docs/screenshots/14-live-demo-trace.png)
> **What it shows:** Full-page operator console synchronized with `/driver` over **Server-Sent Events (`SSE Live Stream`)** and backed by **Amazon RDS PostgreSQL** (`Store: RDS PostgreSQL`). Displays the shared run clock (`COMPLETED · Run ID: run-6ab967c4 · 56.0s / 56s`), synchronized schematic corridor map, **How AHEAD Works** chronological backend trace (`64 events` proving direction-aware matching, freshness verification, and honest uncertainty), **Correlated Hazards (`66`)**, **Route-Relevant Driver Warnings Dispatched (`7`)**, and **Suggested Safe Pull-Over Stops (`5`)**.

### 5. Incident Queue (`/dashboard/incidents`)
![Control Room Incidents Queue](docs/screenshots/06-incidents.png)
> **What it shows:** Unified incident queue backed by **Amazon RDS PostgreSQL**. Displays the latest actionable events first (`Possible queue formation`, `Traffic slowing ahead`, `Reduced visibility indicator`) with honest uncalibrated confidence disclosures and `simulated` labels, collapses older history (`▸ Earlier (124)`), and separates **Hazards found in camera video** below.

### 6. Weather Intelligence & 12-Hour Live Forecasts (`/dashboard/weather`)
![Weather Intelligence Full Page](docs/screenshots/08-weather-intelligence.png)
> **What it shows:** Full-page capture in SYGNAL's layered obsidian, crimson, headlight-gold, patrol-blue, and cleared-emerald palette:
> - **Section 1 — Measured Zone Observations (`OpenWeather` Live API):** Temperature card (`15.6°C`) with thermal bar, radial SVG **Visibility & Fog gauge** (`10.0 km`, `100%`), Humidity & Rain bar (`38%`, `0 mm/h`), and rotating SVG **Wind Telemetry compass** (`1.7 m/s SW`).
> - **Section 2 — Next 12 Hours (`Open-Meteo` Live):** Interactive hover **Visibility & Fog Thresholds** area chart (dashed `1 km` fog & `2.5 km` mist lines, 12h min `3.7 km`), **Temperature & Humidity Profile** spline/bar overlay, and **12-Hour Wind Speed (km/h) & Rain Timeline** (peak `7.3 km/h`).
> - **Section 3 — Groq Highway Weather Safety Assessment (`openai/gpt-oss-120b`):** `LOW → MODERATE → HIGH → CRITICAL` risk spectrum meter, executive summary, and color-coded cards for Identified Road Hazards, Driving & Speed Precautions, Recommended Operator Actions, and Suggested Driver Advisories.

### 7. History & Audit Trail (`/dashboard/history`)
![History and Audit Log](docs/screenshots/09-history-audit.png)
> **What it shows:** Durable operational history pulled directly from **Amazon RDS PostgreSQL** (`corridor_sessions` and `audit_events` tables). Logs every **Groq Weather Safety Analysis**, **Operator Action** (`[COMPLETED] Action Marked as Done` with actor & priority reason), and **Camera Clip Upload**, tagged transparently with its source badge (`Actual API Data`, `Operator-Reported`, `Uploaded Video Analysis`).

### 8. Editorial Landing & Interactive Story (`/`)
![SYGNAL Landing Hero](docs/screenshots/01-landing-editorial.jpg)
![Driver Lock-Screen and Map Delivery](docs/screenshots/01b-landing-delivery.jpg)
> **What it shows:** Editorial hero presenting SYGNAL's core promise (*"Warn the cars behind — 250 to 300 metres before they could see it. No app needed."*), a live-style mobile lock-screen preview stacking a **Dense fog advisory** and **SYGNAL accident alert**, and direct entry buttons to **Open AHEAD** (`/dashboard` / `/login`) and **Watch the demo** (`/intro`). Scrolls down into cited MoRTH/PIB crash statistics, a Three.js 3D fog simulation, the interactive 7-step flow explorer, and the live **Built on AWS** diagram above.

### 9. Animated Presentation Intro (`/intro`)
![SYGNAL Animated Intro Screen](docs/screenshots/02-intro.png)
> **What it shows:** White-canvas opening title sequence that draws the red `SYGNAL` wordmark stroke-by-stroke, displays *"Warn the cars behind."*, greets the hackathon judges (*"Hello, AWS team."*), and credits the four team members with their exact roles. Pressing Scroll, Enter, Space, or clicking cross-fades cleanly via CSS `@view-transition` into `/fog-test/setup`.

### 10. Role-Aware Sign-In (`/login`)
![SYGNAL Role-Aware Login](docs/screenshots/04-login.png)
> **What it shows:** Cohesive SYGNAL red/white/obsidian login screen with **HMAC-signed HTTP-only session cookies** and server-side RBAC scoping. Includes one-click demo accounts for **Highway Control Room Admin** (`admin@ahead.demo` — Zones A, B, C), **Zone A Operator** (`zone-a@ahead.demo` — Cameras 1–3), **Zone B Operator** (`zone-b@ahead.demo` — Cameras 4–6), and **Driver / Public User** (`driver@ahead.demo`).

### 11. Interactive 3D Fog-Crash Simulation (`/fog-test/setup` & `/fog-test`)
![3D Night Fog Coordinates Telemetry](docs/screenshots/03-fog-test-setup-live.jpg)
![3D Fog Crash Detection & Cell Tower Warning](docs/screenshots/15-fog-test-scene-live.jpg)
> **What it shows:** Interactive Three.js 3D highway simulation demonstrating how SYGNAL ingests vehicle GPS coordinates (`0 km/h` sudden stop), runs **AWS Lambda** detection + **Amazon DynamoDB** repeat-blocking + **Amazon Polly** EN/HI voice synthesis, and broadcasts a 250–300 m upstream warning before approaching drivers enter the fog pile-up zone.

---

### AWS Service-by-Service Matrix

| AWS Service | Status | Exact Repo File(s) | SDK / Config / Env Vars | Exact Role & Why We Used It |
| --- | :---: | --- | --- | --- |
| **AWS Lambda** (`sygnal-detector`) | **LIVE** | [`backend/lambda/detector/index.mjs`](backend/lambda/detector/index.mjs)<br>[`frontend/src/lib/ahead/accident.ts`](frontend/src/lib/ahead/accident.ts) | `@aws-sdk/client-lambda` (`InvokeCommand`)<br>`nodejs22.x`, `512 MB`, `15 s` timeout, `ap-south-1`<br>`AHEAD_DETECTOR_FUNCTION`, `AHEAD_DETECTOR_REGION` | Runs stateless sudden-stop crash detection: triggers `CRITICAL` when **`≥ 2` vehicles** in one carriageway drop from **`≥ 60 km/h` → `< 10 km/h`** within `15 s` memory / `10 s` stop window inside a **`0.15 km`** cluster. Emits `warnFromKm` (`300 m` upstream), bilingual EN/HI messages, and CloudWatch log line `ACCIDENT DETECTED at km ...`. Falls back cleanly to in-app `detectHere()` if unset/unreachable. |
| **Amazon DynamoDB** (`sygnal-alerts`) | **LIVE** | [`backend/lambda/detector/index.mjs`](backend/lambda/detector/index.mjs)<br>[`backend/lambda/detector/setup-own-account.sh`](backend/lambda/detector/setup-own-account.sh) | `@aws-sdk/client-dynamodb` (`PutItemCommand`)<br>`PAY_PER_REQUEST`, hash key `segmentId`, TTL `expiresAt`<br>`ALERTS_TABLE` | Atomic **repeat-suppression & cooldown table** per road piece (`A1-E-<km>`). Uses a **conditional write** so duplicate pings during a `60 s` window never double-alert drivers or control rooms, even if DynamoDB's asynchronous TTL reaper deletes expired items late. |
| **Amazon Polly** (`Kajal` neural) | **LIVE** | [`frontend/src/app/api/ahead/accident/voice/route.ts`](frontend/src/app/api/ahead/accident/voice/route.ts)<br>Fallback: `frontend/public/voice/*.mp3` | `@aws-sdk/client-polly` (`SynthesizeSpeechCommand`)<br>Engine: `neural`, Voice: `Kajal`, `en-IN` & `hi-IN`, MP3 | Synthesizes crisp **bilingual English & Hindi** spoken warnings for drivers (`300 metres ahead...`) and dynamic spoken briefings for the control room (`?incident=<id>`). Caches static warning audio bytes in server memory per process to avoid redundant API calls. |
| **Amazon RDS PostgreSQL** | **LIVE** | [`frontend/src/lib/ahead/db.ts`](frontend/src/lib/ahead/db.ts)<br>[`frontend/src/lib/ahead/repository.ts`](frontend/src/lib/ahead/repository.ts)<br>[`frontend/src/lib/ahead/operations-store.ts`](frontend/src/lib/ahead/operations-store.ts)<br>[`backend/db/schema.sql`](backend/db/schema.sql)<br>[`backend/db/migrations/001_navigation_simulation.sql`](backend/db/migrations/001_navigation_simulation.sql) | `pg` Pool (`max: 10`, `connectionTimeoutMillis: 20_000`, SSL `rejectUnauthorized: false` for RDS)<br>`DATABASE_URL` | Durable source of truth across **18 PostgreSQL tables** (14 core tables: `organizations`, `highways`, `zones`, `road_segments`, `cameras`, `camera_uploads`, `video_analysis_jobs`, `weather_observations`, `corridor_sessions`, `risk_assessments`, `response_recommendations`, `incidents`, `driver_warnings`, `audit_events` + 4 migration tables: `driver_route_sessions`, `simulation_runs`, `simulation_events`, `notification_deliveries`). Verified live (`persistenceMode: "rds_postgresql"`). |
| **Amazon S3** (`aws-winter-hack`) | **LIVE** | [`frontend/src/lib/ahead/s3.ts`](frontend/src/lib/ahead/s3.ts) | `@aws-sdk/client-s3` (`PutObjectCommand`, `GetObjectCommand`, `DeleteObjectCommand`, `HeadBucketCommand`)<br>`S3_*` / `AHEAD_S3_*` / `AWS_REGION`, `AWS_S3_BUCKET` | Stores uploaded highway corridor camera clips and analysis artifacts. Deliberately checks explicit `S3_*` keys and detects `AWS_SESSION_TOKEN` so it **never clobbers Amplify/Lambda temporary STS credentials**. Includes region-mismatch diagnostics (`x-amz-bucket-region`) and graceful fallback handling. |
| **AWS IAM & Credential Isolation** | **LIVE** | [`frontend/src/lib/ahead/detector-credentials.ts`](frontend/src/lib/ahead/detector-credentials.ts)<br>[`backend/lambda/detector/setup-own-account.sh`](backend/lambda/detector/setup-own-account.sh) | `@aws-sdk/credential-providers` (`fromIni`)<br>`AHEAD_DETECTOR_ACCESS_KEY_ID`, `AHEAD_DETECTOR_SECRET_ACCESS_KEY`, `AHEAD_DETECTOR_PROFILE` | Enforces **least-privilege separation**: `sygnal-detector-role` only gets `dynamodb:PutItem` on `sygnal-alerts` + `AWSLambdaBasicExecutionRole`; `sygnal-recorder` only gets `lambda:InvokeFunction` on `sygnal-detector` + `polly:SynthesizeSpeech`. Uses **non-`AWS_*` env var names** because AWS Amplify reserves the `AWS_*` prefix! |
| **AWS Amplify** | **CONFIGURED** | Noted in [`DEMO_FLOW.md`](DEMO_FLOW.md) (`https://sygnal.amplify.app`, monorepo root `frontend/`) | Console env vars written to `.env.production` at build time | Hosts the Next.js 16 frontend/API app. Server-side `AHEAD_DETECTOR_*`, `N8N_*`, and `DATABASE_URL` vars are exported into `.env.production` during build so Amplify SSR routes can access them. |
| **AWS IoT Core** | Planned | [`frontend/src/components/AwsStack.tsx`](frontend/src/components/AwsStack.tsx) | — | Future authenticated ingestion of anonymous vehicle/phone telemetry directly from highways. |
| **Amazon Kinesis** | Planned | [`frontend/src/components/AwsStack.tsx`](frontend/src/components/AwsStack.tsx) | — | Future continuous high-throughput buffering of telemetry streams before Lambda processing. |
| **Amazon EventBridge** | Planned | [`frontend/src/components/AwsStack.tsx`](frontend/src/components/AwsStack.tsx) | — | Future fan-out event bus announcing `danger_confirmed` and `road_cleared` to subscribers. |
| **Amazon Location Service** | Planned | [`frontend/src/components/AwsStack.tsx`](frontend/src/components/AwsStack.tsx) | — | Future geofenced lookup of approaching vehicles inside the upstream warning zone. |

### Key AWS Engineering Highlights

- **Atomic 60-Second Cooldown (DynamoDB Conditional Write):**
  In `backend/lambda/detector/index.mjs`, DynamoDB TTL deletes expired rows lazily, so SYGNAL guards against late expiry directly in the write condition:
  ```js
  ConditionExpression: "attribute_not_exists(segmentId) OR expiresAt < :now"
  ```
  If a second ping arrives for the same `segmentId` within 60 seconds, DynamoDB throws `ConditionalCheckFailedException`, the Lambda logs `REPEAT BLOCKED at km <km> | same accident, already alerted`, and zero duplicate Telegram/voice alerts fire.
- **One-Command CloudShell Provisioning:**
  [`backend/lambda/detector/setup-own-account.sh`](backend/lambda/detector/setup-own-account.sh) provisions the DynamoDB table (with TTL enabled), Lambda execution role, `sygnal-detector` function (`nodejs22.x`, `512 MB`), and least-privilege `sygnal-recorder` IAM user in **4 automated steps** in `ap-south-1` (Mumbai).
- **Non-Blocking RDS Write-Through (49× Faster Live Demo Polling):**
  In commit `6e9aec0`, simulation reads and ticks in `operations-store.ts` & `simulation-service.ts` were decoupled from synchronous cross-region `us-east-1` RDS round-trips using background write-through + throttled `2 s` persistence, cutting `GET /api/ahead/demo/runs` latency from **`2,498 ms` → `50.9 ms`** while keeping durable RDS persistence intact.
- **Live CloudWatch, DynamoDB & Telegram Alert Proof (`acc-62d51278`):**
  ![AWS Lambda CloudWatch Crash Detection Log](docs/screenshots/18b-lambda-cloudwatch.jpg)
  ![Amazon DynamoDB sygnal-alerts Table Entry](docs/screenshots/18c-dynamodb-alerts.png)
  ![Live Bilingual Telegram Patrol Dispatch & Driver Warnings](docs/screenshots/18-telegram-patrol-dispatch.jpg)
  *End-to-end live trace for alert `acc-62d51278` at `NH-XX km 24.2 Southbound`: **AWS Lambda (`sygnal-detector`, `ap-south-1`)** logs `ACCIDENT DETECTED at km 24.2 | 4 vehicles stopped`, persists the 60s-TTL lock to **Amazon DynamoDB (`sygnal-alerts`)**, and dispatches bilingual English/Hindi driver warnings, safe-stop advisories, and patrol dispatch alerts via **n8n → Telegram**.*
- **Live AWS Health Verification Inside the App:**
  ![System Settings & AWS Integration Status](docs/screenshots/10-settings-aws.png)
  *`/dashboard/settings` live screenshot verifying **Amazon RDS PostgreSQL: Connected**, **Amazon S3 Video Storage: Connected (`aws-winter-hack`)**, **Mappls Web Maps SDK v3.0: Configured**, **OpenWeather API: Configured**, **Groq Reasoning Engine (`openai/gpt-oss-120b`): Configured**, and honest **Camera Speed Calibration: Uncalibrated** reporting. Zero credentials are ever exposed in the UI.*

---

## 3. Project Overview & The Problem

In dense winter fog along high-speed corridors, headlight and tail-light visibility can drop to **30 metres or less**. At highway speeds (`90 km/h` = `25 m/s`), perception-reaction distance alone consumes `~37.5 m` over `1.5 s` before braking even starts — leaving stalled vehicles inside fog almost impossible to avoid.

### Cited Context
- **34,262 foggy/misty road accidents in India (2022):** According to MoRTH's *Road Accidents in India – 2022* report cited in Press Information Bureau release [PRID 2083424](https://www.pib.gov.in/PressReleaseIframePage.aspx?PRID=2083424) (11 Dec 2024), foggy/misty weather accounted for `34,262` accidents (`~7.4%` of `461,312` total; prior years: `33,602` in 2019, `26,541` in 2020, `28,934` in 2021).
- **Gap in automated road-fog warning networks:** The same PIB release noted IMD had no plans to deploy an advanced road-fog warning system, while NHAI measures focus on passive infrastructure (retro-reflective tapes, delineators, cat's eyes, barriers, patrols, and fixed VMS signs).
- **Reported December 2025 dense-fog pile-ups:** Media reported severe fog chain collisions on the Delhi–Mumbai Expressway (Nuh, Haryana, 15 Dec 2025) and the Yamuna Expressway (Mathura, UP, 16 Dec 2025, [*The Indian Express*](https://indianexpress.com/article/cities/lucknow/four-killed-25-injured-in-massive-pile-up-on-yamuna-expressway-due-to-dense-fog-10422833/)).

### Core Platform Capabilities
- **Upstream speed-collapse detection:** AWS Lambda + DynamoDB deduplication (`≥ 2` cars dropping `≥ 60 → < 10 km/h` within `0.15 km`).
- **Direction-aware 7-gate hazard engine:** Rejects stale, low-confidence, wrong-mode (sim vs. live), behind-driver, and opposite-carriageway (`NB` vs. `SB`) hazards before dispatching alerts.
- **Multi-channel real-time warnings:** Bilingual EN/HI voice (Amazon Polly + browser speech), n8n Cloud → Telegram notifications (driver warning, authority report, safe-stop advisory, patrol dispatch), and live SSE in-app alerts.
- **Keyless real-world navigation + live fog alerts:** Leaflet (`Satellite` / `OSM` / `Streets` / `Dark` / `Schematic`), OSRM routing with alternates & steps, Nominatim search & safe stops, Open-Meteo checkpoint weather alerts, live GPS tracking, and auto-rerouting.
- **3-camera YOLOv8 + OpenCV corridor analysis:** Python FastAPI worker computes relative slowing/queue trends and blur/fog indicators, fed into Groq LLM operational briefs (refuses to fabricate `km/h` on uncalibrated cameras).

---

## 4. System Architecture

```mermaid
flowchart TB
    subgraph Client["Next.js 16 Frontend (App Router · React 19 · Turbopack)"]
        LP["Landing & 3D Demo\n/  ·  /intro  ·  /fog-test"]
        DR["Driver Cockpit\n/driver (Leaflet + HUD)"]
        CR["Control Room & Dashboard\n/dashboard/*"]
        LG["Role-Aware Auth\n/login (RBAC)"]
    end

    subgraph NextAPI["Next.js Server API Layer (frontend/src/app/api/**)"]
        NAV["Navigation, Search & Safe Stops\n/map/search · /map/route · /safety/stops"]
        WX["Weather Routes\n/weather/route · /weather/[zoneId]"]
        ACC["Accident & Voice API\n/accident · /voice · /phone"]
        SIM["Hazard Engine & SSE\n/demo/runs · /delivery/stream"]
        COR["Corridor & CV API\n/corridors · /cameras/[id]/analyze"]
    end

    subgraph FreeAPIs["Free Zero-Key Geo & Weather APIs"]
        OSM["OSM / Esri Tiles"]
        NOM["Nominatim Geocoder"]
        OSRM["OSRM Driving Router\n(steps + alternatives)"]
        OM["Open-Meteo Forecast\n(live fog + 12h hourly)"]
    end

    subgraph Cloud["AWS & External Services"]
        LAM["AWS Lambda\nsygnal-detector"]
        DDB["Amazon DynamoDB\nsygnal-alerts (60s TTL)"]
        RDS["Amazon RDS PostgreSQL\n(18 tables)"]
        S3["Amazon S3\n(aws-winter-hack)"]
        POL["Amazon Polly\n(EN / HI neural voice)"]
        N8N["n8n Cloud Webhooks\n→ Telegram Alerts"]
        GROQ["Groq LLM\n(openai/gpt-oss-120b)"]
        OW["OpenWeather API\n(zone observations)"]
        PY["Python FastAPI Worker\nYOLOv8 + OpenCV"]
    end

    DR --> OSM
    DR --> NAV
    DR --> WX
    DR --> SIM
    NAV --> NOM
    NAV --> OSRM
    WX --> OM
    WX --> OW
    WX --> GROQ
    LP --> ACC
    CR --> ACC
    CR --> COR
    CR --> SIM
    ACC --> LAM
    LAM --> DDB
    LAM --> N8N
    ACC --> POL
    ACC --> N8N
    ACC --> RDS
    COR --> PY
    COR --> S3
    COR --> RDS
    COR --> GROQ
    SIM --> RDS
```

---

## 5. End-to-End Detection & Alert Flow

```mermaid
sequenceDiagram
    participant C as Traffic / Demo Scene
    participant API as Next.js /api/ahead/accident
    participant L as AWS Lambda (sygnal-detector)
    participant DB as DynamoDB (sygnal-alerts)
    participant RDS as Amazon RDS PostgreSQL
    participant P as Amazon Polly (Kajal)
    participant N as n8n → Telegram
    participant D as Driver (/driver) & Control Room

    C->>API: Vehicle readings (km, speedKmh, observedAt)
    API->>L: InvokeCommand (sygnal-detector, ap-south-1)
    L->>L: Check >=2 cars dropping 60+ -> <10 km/h within 0.15 km
    L->>DB: Conditional PutItem (60s cooldown per segmentId)
    DB-->>L: Saved (alertId) or Duplicate blocked
    L-->>API: CRITICAL alert (warnFromKm = tail - 300 m, EN & HI text)
    API->>RDS: Persist incident (simulated or live)
    API->>P: SynthesizeSpeechCommand (EN + HI MP3)
    API-->>D: Push alarm to Control Room & Driver (SSE)
    API->>N: POST driver warning -> authority report -> safe stop
    N-->>D: Real-time Telegram notifications delivered
```

---

## 6. Technology Stack

| Layer | Technologies |
| --- | --- |
| **Web Framework** | Next.js `16.5.2` (App Router, Turbopack, Cache Components), React `19.3.1`, TypeScript `^5` |
| **Styling & Motion** | Tailwind CSS `4.3.3` (`@tailwindcss/turbopack`), GSAP `^3.15.1`, Lenis `^1.3.31`, custom scoped CSS themes (`driver-cockpit.css`, `night.css`, `aws.css`) |
| **3D Graphics** | Three.js `^0.187.0`, `@react-three/fiber` `^9.8.2`, `@react-three/drei` `^10.7.9`, `@react-three/postprocessing` `^3.2.2`, Draco WASM |
| **Maps & Navigation** | Leaflet `^1.9.4`, Esri ArcGIS & OpenStreetMap tiles (keyless), Nominatim, OSRM, Mappls Web SDK v3.0 (optional) |
| **Weather & AI** | Open-Meteo (free live + 12h hourly), OpenWeather API, Groq SDK `^1.6.0` (`openai/gpt-oss-120b`) |
| **Computer Vision** | Python 3, FastAPI `0.115.12`, Uvicorn `0.34.2`, OpenCV `4.10.0.84`, Ultralytics YOLOv8 `8.3.50` |
| **AWS Cloud** | AWS Lambda (`sygnal-detector`), Amazon DynamoDB (`sygnal-alerts`), Amazon RDS PostgreSQL (`pg ^8.23.1`), Amazon S3 (`@aws-sdk/client-s3`), Amazon Polly (`@aws-sdk/client-polly`), AWS IAM (`@aws-sdk/credential-providers`), AWS Amplify |
| **Automation & Realtime** | n8n Cloud webhooks → Telegram Bot API, in-process Server-Sent Events (SSE) with bounded polling fallback |
| **Audio** | Amazon Polly neural MP3s, WebAudio API procedural sound, Browser `speechSynthesis` |

---

## 7. Application Pages & Routes

| Route | Access | Description |
| --- | --- | --- |
| `/` | Public | Editorial hero + scroll-driven 3D fog simulation + cited research + **Built on AWS** diagram |
| `/intro` | Public | Animated SYGNAL title intro cross-fading into `/fog-test/setup` |
| `/fog-test` | Public | Full interactive/auto-play 3D fog-crash film (`?live=1` connects AWS + n8n; press `P`) |
| `/fog-test/setup` | Public | Demo configurator (highway, km, direction, place) + readiness checks |
| `/driver` | Public | Keyless real-map Driver Navigation Cockpit (`Satellite`/`OSM`/`Streets`/`Dark`/`Schematic`, OSRM, live weather, safe stops, `1×/2×/4×` demo) |
| `/login` | Public | Role-aware SYGNAL sign-in & quick-select demo accounts |
| `/dashboard` | Admin | Dark night-highway Control Room live wall & accident alarm overlay |
| `/dashboard/incidents` | Admin / Operator | Incident queue (active, patrol sent, cleared) + video-detected hazards |
| `/dashboard/corridor` | Admin / Operator | 3-camera video upload (S3), YOLOv8/OpenCV analysis, and Groq corridor brief |
| `/dashboard/cameras/[cameraId]` | Scoped | Individual camera playback, detection metrics, and evidence frames |
| `/dashboard/weather` | Admin / Operator | Color-coded OpenWeather gauges, 12h Open-Meteo charts, Groq safety assessment |
| `/dashboard/demo` | Admin / Operator | Coordinated simulation control room synced with `/driver` via SSE |
| `/dashboard/accident` | Admin / Operator | Dedicated accident watch & response timeline screen |
| `/dashboard/map` | Admin / Operator | Mappls highway operations map with custom polygon zone drawing |
| `/dashboard/risk` | Admin / Operator | Corridor risk assessment details |
| `/dashboard/recommendations` | Admin / Operator | Operator-managed action recommendations |
| `/dashboard/history` | Admin / Operator | Audit trail & historical sessions (RDS) |
| `/dashboard/settings` | Admin / Operator | Environment & live AWS integration status overview |
| `/dashboard/zones/[zoneId]` | Scoped | Zone-scoped detail view |
| `/responder` | Legacy | Legacy responder route shell |

---

## 8. API Endpoints Reference

| Group | Endpoint | Methods | Purpose |
| --- | --- | --- | --- |
| **Auth** | `/api/auth/login`, `/logout`, `/session` | `POST`, `GET` | Role-aware demo auth & HMAC cookie session |
| **Maps & Routing** | `/api/ahead/map/search` | `GET` | NH-XX waypoints + Mappls / free Nominatim search (`lat`/`lng` bias) |
| | `/api/ahead/map/route` | `GET` | Driving route, `steps[]`, and `alternatives[]` (Mappls / OSRM / NH-XX graph) |
| | `/api/ahead/safety/stops` | `GET` | Nearest safe pull-over stops (Nominatim live or `demo=true` NH-XX bays) |
| **Weather** | `/api/ahead/weather/route` | `GET`, `POST` | Free Open-Meteo live weather & fog alerts across route checkpoints |
| | `/api/ahead/weather/[zoneId]` | `GET` | OpenWeather current + forecast for a highway zone |
| | `/api/ahead/weather/[zoneId]/analyze` | `GET`, `POST` | Groq highway weather safety assessment |
| **Accident & Alerts** | `/api/ahead/accident` | `POST` | Run sudden-stop detector (**AWS Lambda** or local), save to **RDS**, trigger alerts |
| | `/api/ahead/accident/latest` | `GET` | Latest active detector accident |
| | `/api/ahead/accident/phone` | `POST` | Send driver / safe-stop webhook alert |
| | `/api/ahead/accident/voice` | `GET` | Synthesize EN/HI warning audio (**Amazon Polly `Kajal` neural**) |
| | `/api/ahead/driver/accident` | `GET` | Active accident feed for `/driver` |
| | `/api/ahead/driver/warnings` | `GET` | Published **RDS** driver warnings |
| **Navigation & Sim** | `/api/ahead/navigation/sessions` | `GET`, `POST` | Create/list driver navigation sessions |
| | `/api/ahead/navigation/sessions/[sessionId]` | `GET`, `PATCH` | Read session / update GPS position & re-match hazards |
| | `/api/ahead/navigation/sessions/[sessionId]/end` | `POST` | Close navigation session |
| | `/api/ahead/navigation/warnings` | `GET`, `POST` | Fetch or acknowledge route warnings |
| | `/api/ahead/delivery/stream` | `GET` | Server-Sent Events (SSE) real-time push stream (`60 ms` debounce) |
| | `/api/ahead/demo/scenarios` | `GET` | List 5 simulation scenarios |
| | `/api/ahead/demo/runs` | `GET`, `POST` | Snapshot (`50.9 ms` cached) or start coordinated simulation run (`1×/2×/4×`) |
| | `/api/ahead/demo/runs/[runId]` | `GET` | Specific run status |
| | `/api/ahead/demo/runs/[runId]/[action]` | `POST` | `pause`, `resume`, `stop`, or `reset` run |
| | `/api/ahead/demo/runs/[runId]/timeline` | `GET` | Chronological trace events |
| | `/api/ahead/hazards` | `GET`, `POST` | List/create hazard candidates |
| | `/api/ahead/hazards/[hazardId]/decision` | `POST` | Operator approve/dismiss/resolve decision |
| **Corridor & CV** | `/api/ahead/cameras/[cameraId]/clip` | `GET`, `POST`, `DELETE` | Upload/fetch/delete camera clips (**Amazon S3** or local fallback) |
| | `/api/ahead/cameras/[cameraId]/analyze` | `GET`, `POST`, `PATCH` | Run/check YOLOv8 + OpenCV video analysis |
| | `/api/ahead/cameras/[cameraId]/evidence/[jobId]/[filename]` | `GET` | Serve annotated evidence frame |
| | `/api/ahead/corridors` | `GET`, `POST` | List/create 3-camera corridor sessions |
| | `/api/ahead/corridors/[sessionId]` | `GET`, `POST`, `PATCH` | Fetch report, run Groq reasoning, update action status |
| **Zones & Scope** | `/api/ahead/zones/[zoneId]` | `GET` | Zone metadata |
| | `/api/ahead/zones/custom` | `GET`, `POST` | Create/list custom map-drawn zones |
| | `/api/ahead/scope` | `GET` | Current user's RBAC scope |
| | `/api/ahead/responder/tasks` | `GET` | Legacy responder task route |

---

## 9. Repository Structure

```text
SYGNAL/
├── docs/screenshots/                         # Captured feature screenshots embedded above (main features first)
├── backend/
│   ├── db/
│   │   ├── schema.sql                        # 14 core PostgreSQL tables (Amazon RDS)
│   │   ├── seed.sql                          # NH-XX corridor, zones & cameras seed
│   │   └── migrations/
│   │       └── 001_navigation_simulation.sql # 4 navigation & simulation tables
│   ├── lambda/detector/
│   │   ├── index.mjs                         # AWS Lambda sudden-stop detector + DynamoDB
│   │   ├── setup-own-account.sh              # 4-step CloudShell provisioning script
│   │   └── test.mjs                          # Detector unit tests (5/5 passing)
│   ├── main.py                               # FastAPI service wrapping video_analyzer.py
│   ├── video_analyzer.py                     # OpenCV + YOLOv8 frame sampling & tracking worker
│   ├── requirements.txt                      # Python dependencies
│   └── SETUP_AWS_AND_N8N.md                  # Detailed AWS + n8n + Telegram setup guide
├── frontend/
│   ├── public/
│   │   ├── aws/                              # AWS service SVG icons for AwsStack diagram
│   │   ├── draco/                            # Draco WASM mesh decoders
│   │   ├── models/                           # Third-party 3D assets (GLB)
│   │   └── voice/                            # Pre-generated english.mp3 & hindi.mp3 fallbacks
│   ├── src/
│   │   ├── app/                              # Next.js 16 App Router pages & API routes
│   │   ├── components/
│   │   │   ├── AwsStack.tsx                  # Landing "Built on AWS." animated pipeline
│   │   │   └── ahead/                        # Control room, weather, corridor & driver HUD
│   │   └── lib/ahead/
│   │       ├── accident.ts                   # AWS Lambda invocation + local fallback
│   │       ├── detector-credentials.ts       # Isolated AHEAD_DETECTOR_* credential loader
│   │       ├── db.ts                         # Amazon RDS PostgreSQL SSL pool
│   │       ├── s3.ts                         # Amazon S3 client (Amplify STS-safe)
│   │       ├── repository.ts                 # Durable RDS repository + topology cache
│   │       ├── operations-store.ts           # Async RDS write-through + SSE memory mirror
│   │       ├── simulation-service.ts         # 150 ms tick coordinated simulation engine
│   │       ├── route-matching.ts             # 7-gate direction-aware matcher
│   │       ├── hazard-engine.ts              # Correlation & lifecycle manager
│   │       └── groq-engine.ts                # Groq LLM safety reasoning
│   └── .env.example                          # Environment variable template
├── AWS_SETUP_OWN_ACCOUNT.md                  # Provisioning Lambda/DynamoDB/Polly in your AWS account
├── CREDITS.md                                # 3D asset creators & licences
├── DEMO_FLOW.md                              # Recording flow, live-mode & Amplify notes
├── RECORDING_SETUP.md                        # Recording checklist for another laptop
└── README.md
```

---

## 10. Local Setup & Development

Requires **Node.js 20.9+** (verified on Node `26.13.0`), **npm**, and optionally **Python 3.10+** for video analysis.

```bash
# 1. Install frontend dependencies
cd frontend
npm install

# 2. Create local environment file (never commit .env.local!)
cp .env.example .env.local

# 3. Start development server (use -p 3001 if port 3000 is busy)
npm run dev -- -p 3001
```

Open **http://localhost:3001**.

> **Zero-key quick start:** `/`, `/intro`, `/fog-test`, and `/driver` (real Satellite/OSM maps, Nominatim search, OSRM turn-by-turn routing, Open-Meteo live fog alerts, and safe pull-over stops) work immediately **even without setting any API keys**.

### Demo Accounts (`/login`)
All manual sign-ins use demo password `ahead-demo-login` (or click any quick-select card):
- `admin@ahead.demo` — Highway Control Room Admin (all zones `A, B, C`)
- `zone-a@ahead.demo` — Zone A Operator (Cameras 1–3)
- `zone-b@ahead.demo` — Zone B Operator (Cameras 4–6)
- `driver@ahead.demo` — Driver / Public User

---

## 11. Environment Variables

Configure inside `frontend/.env.local` (gitignored via `.env*`). See [`frontend/.env.example`](frontend/.env.example) for the template.

| Variable | Required? | Purpose |
| --- | --- | --- |
| `AHEAD_SESSION_SECRET` | Prod | HMAC signing secret for HTTP-only session cookies (`>= 16` chars in prod) |
| `NEXT_PUBLIC_AHEAD_DEMO_MODE` | Optional | Set `true` to enable quick-select demo accounts & demo simulation controls |
| `DATABASE_URL` | Optional | **Amazon RDS PostgreSQL** SSL connection string (falls back to in-memory store when unset) |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET` | Optional | **Amazon S3** camera clip storage (`S3_*` / `AHEAD_S3_*` also supported for Amplify isolation) |
| `AHEAD_DETECTOR_FUNCTION`, `AHEAD_DETECTOR_REGION`, `AHEAD_DETECTOR_PROFILE` | Optional | **AWS Lambda** (`sygnal-detector`) & **Amazon Polly** (`ap-south-1`); clear function name to detect in-app |
| `AHEAD_DETECTOR_ACCESS_KEY_ID`, `AHEAD_DETECTOR_SECRET_ACCESS_KEY` | Hosting | Least-privilege IAM keys for `sygnal-recorder` (deliberately non-`AWS_*` for Amplify safety) |
| `ALERTS_TABLE` | Lambda | **Amazon DynamoDB** table name (defaults to `sygnal-alerts`) |
| `N8N_AUTHORITY_WEBHOOK_URL`, `N8N_DRIVER_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET` | Optional | n8n Cloud webhooks sending real-time Telegram alerts |
| `OPENWEATHER_API_KEY`, `AHEAD_WEATHER_TTL_SEC` | Optional | Zone weather observations on `/dashboard/weather` & `/dashboard/corridor` |
| `GROQ_API_KEY`, `GROQ_MODEL` | Optional | Groq LLM reasoning (`openai/gpt-oss-120b`) |
| `NEXT_PUBLIC_MAPPLS_API_KEY`, `MAPPLS_REST_API_KEY` | Optional | Mappls Web Maps SDK v3.0 (`/dashboard/map`) and Mappls REST search/routing |
| `NEXT_PUBLIC_OSM_TILE_URL`, `NEXT_PUBLIC_OSM_API_KEY` | Optional | Custom OSM tile URL override |

---

## 12. AWS, Database & Automation Setup

- **Amazon RDS PostgreSQL Schema & Seed (18 tables):**
  ```bash
  psql "$DATABASE_URL" -f backend/db/schema.sql
  psql "$DATABASE_URL" -f backend/db/seed.sql
  psql "$DATABASE_URL" -f backend/db/migrations/001_navigation_simulation.sql
  ```
- **AWS Lambda (`sygnal-detector`), DynamoDB (`sygnal-alerts`) & Polly (`sygnal-recorder`):** Run [`backend/lambda/detector/setup-own-account.sh`](backend/lambda/detector/setup-own-account.sh) in AWS CloudShell (`ap-south-1`), following [`AWS_SETUP_OWN_ACCOUNT.md`](AWS_SETUP_OWN_ACCOUNT.md).
- **n8n + Telegram Workflows:** Follow [`backend/SETUP_AWS_AND_N8N.md`](backend/SETUP_AWS_AND_N8N.md).
- **Video Recording & Live Demo Flow:** See [`DEMO_FLOW.md`](DEMO_FLOW.md), [`RECORDING_SETUP.md`](RECORDING_SETUP.md), and [`recording-guide.html`](recording-guide.html).

---

## 13. Verification, Performance & Smoke Tests

```bash
# Static checks from frontend/
cd frontend
npx tsc --noEmit   # TypeScript check
npm run lint       # ESLint check
npm run build      # Production build

# Lambda detector unit tests (from repo root)
node backend/lambda/detector/test.mjs
```

### Verified Live Localhost Results (`http://localhost:3001`, branch `main` @ `6e9aec0`)
- **All 17 app routes returned HTTP `200`.**
- **AWS integrations confirmed live in-app (`/dashboard/settings`):** `Amazon RDS PostgreSQL: Connected` (`persistenceMode: "rds_postgresql"`), `Amazon S3 Video Storage: Connected (aws-winter-hack)`.
- **Lambda detector unit tests (`backend/lambda/detector/test.mjs`):** `5/5` passed (`crash` triggers alert; `normal traffic`, `one car stops`, `parked cars`, `stops far apart` ignored).
- **Driver live demo performance upgrade (`6e9aec0`):**
  - `GET /api/ahead/demo/runs`: **`2,498 ms` → `50.9 ms`** (decoupled from synchronous cross-region RDS writes).
  - Live **`4×` simulation speed**: `6.23 s` simulated in `1.5 s` real time with `150 ms` server ticks, `60 ms` SSE debounce, and `requestAnimationFrame` smooth glide.
- **Keyless Geo & Weather APIs:**
  - `/api/ahead/map/search?q=Sakchi` → `nominatim_osm` (`Sakchi`).
  - `/api/ahead/map/route` (Delhi → Sakchi) → `osrm`, `1,231 km`, `51` turn-by-turn steps, `1` alternate route.
  - `/api/ahead/safety/stops` → `6` live Sakchi stops (`demo=false`) & `5` NH-XX demo bays (`demo=true`).
  - `/api/ahead/weather/route` → `Open-Meteo (Live)`.
  - `/api/ahead/demo/scenarios` → `5` scenarios loaded.

---

## 14. Known Limitations & Roadmap

- **Telecom cell-broadcast integration:** Currently simulated visually and delivered via Telegram (`n8n`) for live demos; real cell-tower broadcast requires telecom carrier partnership.
- **Live cluster detection on arbitrary city roads:** Outside the NH-XX simulation corridor and uploaded CCTV clips, live collision/queue detection requires a real-time source (multi-user crowd GPS probes, live traffic/incident API, or RTSP camera feeds).
- **Planned AWS pipeline services:** `AWS IoT Core`, `Amazon Kinesis`, `Amazon EventBridge`, and `Amazon Location Service` are shown as **Planned** for production telemetry scale.
- **Public geo/weather rate limits:** Public OSRM and Nominatim instances suit demos and light usage; production traffic should use self-hosted instances or dedicated routing/geocoding tiers.
- **S3 IAM permissions & local fallback:** When running without `s3:PutObject` permission on an environment, clips gracefully fall back to local `/tmp` storage while metadata stays in RDS.
- **Auth hardening:** `/login` validates demo accounts via HMAC-signed cookies rather than a PostgreSQL `users` table or Amazon Cognito / SSO.
- **3D asset verification:** Confirm the Ferrari 458 Italia Sketchfab licence manually (see [`CREDITS.md`](CREDITS.md)).

---

## 15. Team & Credits

- **Raunak Srivastava** — Team Lead
- **Dev Chalana** — Technical Architect · AWS
- **Saima Akhtar** — Core Designer · Developer
- **Roushan Kumar** — Backend · AWS
- **3D Assets & Licences:** See [`CREDITS.md`](CREDITS.md).
