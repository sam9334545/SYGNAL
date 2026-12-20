# SYGNAL demo flow (as Dev described it)

## START HERE: where we stopped (19 Dec 2026, evening)
Dev watched it, said it looks good, and will start the rest after coming back. Submission closes Sunday 20 Dec, midnight IST; judges see only the video (under 3 minutes).

**Film it:** start the `fog-app` server (port 4300), open http://localhost:4300/fog-test in a WIDE window and press **P** once on the first screen. It plays the whole film, with sound, and hides the hint and Replay button. Do not touch the scroll wheel while it plays.

**Live mode:** `/fog-test?live=1`, signed in to the control room (admin demo account). The plain `/fog-test` is fully simulated; rehearse there.
- When the coordinates reach the office, the scene sends four cars to the real Lambda. The Lambda and DynamoDB lines show the real answer. No n8n or Telegram message is sent.
- The incident is saved in the team's RDS, marked simulated. The button at the end opens it, highlighted, in the Incident Queue.
- Dev (20 Dec): when the warning reaches the phone in the car behind, it must arrive on Dev's Telegram (replaces the ntfy idea). The app server posts it to the driver workflow in n8n (`N8N_DRIVER_WEBHOOK_URL`). **Every live run sends a real Telegram message.**
- Leave 60 seconds between runs, or DynamoDB blocks the repeat and no new incident is filed.
- Live test on 20 Dec: Lambda detected the crash and Dev received the Telegram warning.
- Built 20 Dec: setup page `/fog-test/setup` (highway, km, direction, place) opens the live film; no Telegram at detection: when the light reaches the car behind, driver goes first, then control room, then safe stop (changed 20 Dec, Dev saw the message too early; later sent 3 s before the light arrives, at shot 0.82, because delivery lags); a pop-up with Polly voice opens on any control room page and reloads it; the Highway Map was taken off the Dashboard (it crashed the page).
- n8n authority text now uses `segment_id`, `vehicles_stopped`, `warning_distance_m` (published 20 Dec). Both messages go to the same Telegram chat.
- Recording order: setup page (default NH-XX km 24 Southbound), Start, press P, Telegram, control room pop-up, Incident Queue, driver map `/driver`, DynamoDB (shows `A1-E-<km>`, not the highway name).
- Driver map: shows the newest detector accident for 15 minutes, only on NH-XX Southbound km 10 to 46 (the map's made-up road). Opening or reloading `/driver` replays a 20 s approach that ends at the safe stop.
- Third Telegram message, about 1.5 s after the driver warning: the safe stop for drivers further back. Same n8n driver webhook, no n8n change. Sent for real on 20 Dec 02:10; ask before sending again.
- Look and checks (20 Dec; full real take run about 03:38, every step marked sent): the control room pop-up is now a full accident screen with a clock, a road strip and a timeline of the real steps (kept in server memory, `response-log.ts`, so a server restart empties it). Setup page shows a milestone and a readiness line; wait for the green "Ready to go" before a take. The phone in the film counts down. The film ends on a SYGNAL title. The Incident Queue shows the newest 3 accidents first and folds the rest.
- Before recording, keep the film window in front and other apps closed. If the film is slow, do not press P: a slow film also delays the messages. Open each page once first, because a freshly started server is slow on the first visit.
- Control room (`/dashboard`) is now one dark wall: the 36 km road at night with simulated traffic, one headline and one main button. When an accident arrives the wall turns red for 3.5 s, then the accident screen opens; close it and press Respond to bring it back. The film's last button opens this wall. All other control room pages and the driver map share the same night colours (`night.css`); the old sidebar links are in the top bar and under More, except Highway Map.
- Recording: the flow, AWS screens and voiceover script are in `recording-guide.html` (2:56 long). Another laptop: see `RECORDING_SETUP.md`. The accident ID is the same in the film, DynamoDB and Incidents. DynamoDB removes expired rows late, so match the `alertId`. Never film the Lambda Configuration tab (secrets). Lambda updated 20 Dec: 512 MB memory, and each detection logs `ACCIDENT DETECTED at km 24.0 | 4 vehicles stopped | saved as acc-...` (Live Tail filter: `ACCIDENT`).
- Full take on 20 Dec about 08:52 IST (after the Lambda update): film, Lambda log, DynamoDB, authority, driver, safe stop, patrol, driver map and road cleared all worked in the app. Dev confirmed all four Telegram messages arrived on the phone.
- The video opens on `/intro` (white title, SYGNAL drawn in red, team names, "Hello, AWS team."). Scroll, Enter, Space or a click cross-fades to `/fog-test/setup`; H opens the homepage; R replays. All full page loads cross-fade (`@view-transition` in `globals.css`).
- Both "Watch the demo" buttons on the homepage open `/intro` (then scroll to the setup page) (changed 20 Dec; they used to scroll to the story, which the "Demo" nav link still does).
- Do not open Highway Map (`/dashboard/map`) while recording: the Mappls map fails to load on this Mac.
- Control room pop-up: Send patrol (Telegram to the nearest police post on the demo road, simulated, same chat) then Road cleared (driver map says road clear). Full take at 02:10 on 20 Dec: all four messages succeeded in n8n.
- Full take on 20 Dec 00:39: film, Lambda and pop-up worked; authority Telegram node succeeded; driver Telegram node failed once ("connection to the server was closed") although the app showed `sent` (that only means n8n took the request). Retry On Fail (3 tries) is now on for both Telegram nodes and published. Second take at 00:48 succeeded for both messages in n8n. Ask before sending again.

**Built:** phases 1 to 4, and the homepage part of phase 5 (unbuilt services marked "Planned", 300 m everywhere, "N" badge off). The tower shot now says "Only the cars behind are warned." Production build passed with `origin/main` merged in (19 Dec night).

**Left:** Dev checks the sound by ear, watches the whole film, then commit, push and record.

**Git:** nothing from this work is committed or pushed. `dev` was 5 commits behind `main` (video analysis and deploy work, no file in common). Ask before pushing; `main` is the team's live site (https://sygnal.amplify.app).

**Live mode on the deployed site** (not set up; the plain scene needs nothing):
1. In the Amplify console add: `AHEAD_DETECTOR_FUNCTION=sygnal-detector`, `AHEAD_DETECTOR_REGION=ap-south-1`, `AHEAD_DETECTOR_ACCESS_KEY_ID`, `AHEAD_DETECTOR_SECRET_ACCESS_KEY`, `N8N_DRIVER_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, and check `AHEAD_SESSION_SECRET`, `NEXT_PUBLIC_AHEAD_DEMO_MODE=true`, `DATABASE_URL`.
2. Amplify does not give these to the server by itself. The build settings must write them to `.env.production` before `npm run build`, for example `env | grep -e AHEAD_ -e N8N_ -e DATABASE_URL >> frontend/.env.production` (match the path to the existing build settings).
3. The access key must belong to a user that may only call `lambda:InvokeFunction` on `sygnal-detector`. Never put it in chat or git.

**Code:** `frontend/src/app/fog-test/` (`story.ts` timing and captions, `page.tsx` scene and live mode, `fog.css`, `sound.ts`), `frontend/src/app/api/ahead/accident/`, `frontend/src/lib/ahead/` (`ring-ticket.ts`, `detector-credentials.ts`). `/fog-test?t=26` holds one moment.

Where older sections below disagree with this one, this one is right.

Demo page: `fog-warning/frontend/src/app/fog-test/` (http://localhost:4300/fog-test)

## The flow the demo must show (these lines can be the voiceover)
1. A car in fog hits a stopped truck. The first driver had no warning. Other cars stop around it.
2. **The cell tower only collects each phone's coordinates.** The telecom partner already knows them.
3. **In a slowdown or an accident, the coordinates barely move or stop completely.**
4. **The coordinates go to our office: SYGNAL on AWS.** The tower does no detection.
5. **AWS Lambda detects the accident.** DynamoDB saves one alert; Polly speaks it in Hindi and English.
6. The warning goes back through the tower.
7. Only phones behind the crash, coming towards it, are warned.
8. The car behind gets the alert, slows and stops in time.

Detector rule in the code: at least 2 vehicles drop from 60+ km/h to under 10 km/h close together.

## Our office in the scene
- Left of the road: a set of 3-4 good-looking buildings named SYGNAL, with its own receiving tower (different from the telecom tower).
- Signals travel there, then our Lambda service does the detection.
- Dev has more steps to add after detection.

## How the scene plays
- "Start the drive": the crash plays as a video from the driver's seat.
- Once the camera leaves the car, scrolling takes over: tower, then the warned car.
- Tower: red and white mast, thin white flat rings spreading from the antennas, red dots from every car going up. Blue dots go on to the SYGNAL office, amber dots come back.

## Next part: two alerts, Telegram, dashboard (PLAN, not built yet)
After detection, two things are triggered together:
- the **driver coming behind** gets a warning;
- the **highway control authority** (their office) gets the accident report.

### How to show it (under 3 minutes)
| Time | On screen | Real or simulated |
|---|---|---|
| 0:00-0:25 | Drive and crash (video) | Simulated |
| 0:25-1:05 | Coordinates to tower, to SYGNAL office, Lambda detects | Scene is simulated; the detector call is real once connected |
| 1:05-1:20 | Screen splits: driver behind, and highway control office | Scene |
| 1:20-1:45 | Real Telegram on a phone: driver message (Hindi and English) and authority message arrive | Real |
| 1:45-2:30 | Ronak's Incident Queue shows the new incident, then his Dashboard | Real app; incident marked simulated |
| 2:30-2:55 | Car behind slows and stops. AWS services named | Scene |

### What has to be built
1. The demo page sends the car readings to our detector at the detection moment, so Telegram arrives only on that trigger. Needs control-room sign-in; Replay must reset the alert (60 s repeat block).
2. Scene shot with two arrows: driver behind and highway control office.
3. A button after the alert that opens the Incident Queue.
4. Fix the authority message in n8n (last seen as only "Accident reported on").

### From DEMO_FEATURES.md, to show
Telegram warnings, Polly voice, Lambda detection, DynamoDB repeat block, incident saved and listed in Incident Queue, Dashboard.
Leave out: Highway Map (page error), camera analysis (not installed here), Responder (empty).

## Say honestly in the video
- Cell broadcast through towers needs a telecom partner. We do not have one yet. Today's working alert goes through Telegram.
- Cars, crash and the coordinates on screen are simulated examples.

## Explain every step on screen (PLAN, not built)
Each step shows a short line of text saying what is happening, with the logo of each service used in it.

| Step | What the text explains | Logo shown | Status of the real service |
|---|---|---|---|
| Crash | Driver in fog had no warning | none | simulated |
| Coordinates to tower | Telecom partner already knows phone locations | none (telecom partner) | not available, simulated |
| Tower to SYGNAL office | Readings reach our detector | AWS | scene not connected yet |
| Detection | Coordinates stopped, so it is an accident | AWS Lambda | built |
| One alert only | Repeats are blocked for 60 s | Amazon DynamoDB | built |
| Voice | Warning spoken in Hindi and English | Amazon Polly | built |
| Messages | Driver behind and highway authority told | n8n, Telegram | built; authority text needs fixing |
| Dashboard | Incident listed for the control room | Amazon RDS | built (Ronak's) |

## For the next (cloud) session
- Read this file first. Dev reviews in phases: build one part, show it, wait.
- Scene code: `frontend/src/app/fog-test/` (page.tsx, story.ts, sound.ts).
- Order: two alerts plan above, then the text and logos. Ask before building; Dev said not yet.
- Ask before sending any Telegram message.
- `frontend/.env.local` (secrets) and the local AWS profile `sygnal` are not in git, so live Lambda, Telegram and database calls will not work in the cloud as is. Never put secrets in chat or git.
- Sound and smoothness not checked by ear or hand.

## Direct phone notification (idea to pick up, not built)
Dev wants the warning to arrive as a normal phone notification, free, and the demo should not mention Telegram (this replaces the Telegram lines above).
- **ntfy** (ntfy.sh): least setup. Install the ntfy app on the phone, subscribe to a topic; n8n or the Lambda sends one HTTP request. Anyone who knows the topic name can read it, so use a long random one and keep it out of git.
- **Firebase Cloud Messaging**: free, but needs an app or web page on the phone that registers for notifications. More work.
- Check current free limits before relying on either. Today's working alert is still Telegram.

## Improvement plan: same fog, two endings (agreed 19 Dec 2026)
The moment to remember: the first driver has no warning (late red lights, crash, black, silence). Then the same road and fog from the car behind, and this time the warning arrives.

| Phase | What | Status |
|---|---|---|
| 1 | Drive and crash, mirrored second drive | Done |
| 2 | Tower and office: depth in trees and road, smoother camera, one line and one logo per step | Built: camera, services section, words, trees, road and ground. Last part waiting for Dev's review |
| 3 | Scene triggers the real Lambda; Telegram warning when the car behind is warned; incident opens in the control room | Done; message received 20 Dec |
| 4 | Sound, and one key that plays the whole film | One key built; sound not checked by ear |
| 5 | Homepage shows built and planned AWS services separately, 300 m everywhere, then record | Homepage done; record left |

Stop adding things Sunday noon. Ask before sending any alert.

Phase 1 timing lives in `story.ts`. Both cars cruise at 72 km/h, because the detector ignores cars that were under 60. `/fog-test?t=6.4` holds one moment; P plays the scroll part by itself.

Look of the words (Dev, 19 Dec: text and boxes did not blend): no cards or pills. The warning shows on a phone mounted in the car, asleep in the first drive and glowing red in the second. Captions come out of the fog. The accident is a red ring on the road. Styles are in `fog.css`; keep its class names starting with `fg-`, because the homepage's global styles leak in.

Dev's changes by voice (19 Dec), built: captions stay at the bottom; the AWS services have their own section on the right with their real logos; after SYGNAL detects the accident, the camera follows the warning dot through the tower and down the road into the car behind; then we sit in that car and its phone rings, then speaks. The Car A/B/C warned list was removed because it covered the flight.
