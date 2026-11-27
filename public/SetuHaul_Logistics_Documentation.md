# SetuHaul Logistics — Product & Technical Documentation

## 1. Executive Summary

**SetuHaul Logistics** is a real-time freight dock scheduling, voice-activated driver exception handling, carrier visibility, and GPS fleet coordination platform built for high-volume full-truckload (FTL) corridors across North & West India (**Jaipur Distribution Centre `FAC001`** and **Manesar Consolidation Hub `FAC002`**, extensible to additional warehouses).

The platform solves four core operational problems:
1. **Zero Double-Booking Under Contention:** Version-locked Firebase Firestore transactions ensure that even when ten drivers compete for the same loading bay simultaneously, at most one booking succeeds.
2. **Hard Physical & Cold-Chain Rule Enforcement:** Deterministic scheduling code enforces bay compatibility (`Standard`, `Reefer`, `Heavy`), gate check-in buffers, operating-hour cutoffs, breakdown locks, and planned compressor maintenance — preventing AI hallucinations from promising invalid docks.
3. **Road-Safe Hands-Free Driver Coordination:** Drivers use browser voice recognition, spoken readback, large one-tap road commands, and instant Zero-LLM fallbacks to report delays, book bays, update trip stages, and escalate safety/capacity issues.
4. **Shared Real-Time Truth Across Stakeholders:** Operations Coordinators, Partner Carriers, Drivers, and Customers operate from synchronized real-time views backed by Firebase Firestore, Google Maps Platform, and Gemini AI.

---

## 2. User Roles & Access Modes

| Role / Mode | Access Method | Capabilities |
| :--- | :--- | :--- |
| **Operations Coordinator (Admin)** | Verified Google Sign-In (admin allowlist / `admins` collection) | Full access to all 9 workspaces, 1-Click To/From Scheduling, drag-and-drop & timing overrides on Dock Schedule, Add Warehouse, AI Exception Resolution execution, Order Dispatch, Snapshot Reset, and 10-Driver Concurrency Proof. |
| **Driver Account** | Verified Google Sign-In (standard user) | Access to assigned shipments, Driver Voice Cab, live slot holds/confirmations, lifecycle check-ins, photo uploads, and escalations scoped by Firestore security rules. |
| **Standalone Driver Cab Demo** | Direct URL (`?mode=driver-cab`) or **"Launch Standalone Driver Cab Demo"** on Sign-In screen (no login required) | Complete, self-contained Driver Voice Cab running on an isolated local demo session (`sessionStorage`). Ideal for demonstrating the driver experience independently without signing in or altering live Operations Firestore data. |

---

## 3. Feature Guide by Module

### 3.1 Operations Overview (`OperationsOverview.tsx`)
- **Live KPI Strip:** Tracks Active Loads (at gate/dock & delayed counts), Dock Utilisation %, Average Turnaround (minutes), Open Human Escalations, and Fleet Satisfaction Score.
- **Dynamic Warehouse Filter Tabs:** Filter metrics, queues, and schedules by `All Warehouses` or any individual facility (including newly added warehouses).
- **Shipment # & Carrier Name Search:** Searches across **all shipment statuses** (`planned`, `in_transit`, `delayed`, `out_for_delivery`, `at_gate`, `unloading`, `escalated`, `completed`) by `shipment_id`, `carrier_name`, `carrier_id`, `driver_name`, `registration_number`, or `customer_name`, and simultaneously filters the Human Coordinator Hand-Off Queue.
- **Turnaround Lifecycle Controls:** Advance trucks step-by-step (`Mark Out for Delivery` → `Gate Check-In` → `Dock In` → `Complete Unload`) to update dock timers and dispatch automated push alerts.
- **1-Click Schedule All (To & From):** Atomically schedules inbound drop-offs (`TO`), outbound pickups (`FROM`), and inter-warehouse transfers across the selected warehouse or entire network.
- **Human Coordinator Hand-Off Queue & Push Log:** Approve and resolve open escalations inline with coordinator resolution notes and inspect recent automated stakeholder notifications.

### 3.2 Exception Resolution Center (`ExceptionResolver.tsx`)
- **Unified Exception Queue:** Automatically surfaces and prioritizes:
  - Open & Resolved **Human Escalations** (`no_feasible_slot`, `driver_safety`, `penalty_or_commitment`, `manual_request`, etc.)
  - **Missed Drop-Off Slots** (revised ETA > 20 minutes past booked slot start per `RULE002`)
  - **Assigned Bay Disruptions** (breakdown, maintenance, reduced capacity)
  - **Active Transit Delays** (≥ 30 minutes delay or `delayed` status)
- **Filter & Search:** Filter by `Open`, `Critical`, `Escalations`, `Delays`, or `Resolved`, and search by shipment #, carrier name, carrier ID, driver, or bay.
- **Model-Assisted Resolution Workbench (`POST /api/resolve-exception`):**
  - Accepts optional manager constraints (e.g., *"protect 21:00 pickup cutoff, keep cold chain"*).
  - Returns root-cause analysis, action classification (`reassign_slot`, `coordinator_override`, `stagger_arrival`, `reroute_facility`, `notify_and_monitor`), step-by-step execution playbook, `RULE001`–`RULE006` compliance verification, and fallback options.
  - Pre-validates compatible **Open slots** deterministically so the Operations Manager can select a verified bay and commit the reassignment, resolve the linked escalation, and send editable notifications to the **Driver**, **Warehouse**, and **Customer** in one click.

### 3.3 Carrier Portal (`CarrierPortal.tsx`)
- **Carrier Switcher:** Filter across All Carriers or inspect an individual carrier (`SetuHaul Fleet Pvt. Ltd.`, `Aravalli Express Cargo`, `Western Corridor ColdChain`, `Rajputana Heavy Haulage`).
- **Load Schedule Visibility:** Displays every assigned load with route direction (`TO`, `FROM`, `TRANSFER`), pickup time, drop-off window, assigned dock bay, original vs. revised ETA, delay minutes, and priority.
- **Carrier Exceptions & Delay Watchlist:** Highlights delays, missed slots, bay disruptions, and escalations specific to the selected carrier, with quick links to inspect the relevant warehouse Dock Board or open the Driver Voice Cab.

### 3.4 Flexible Warehouse Dock Schedule (`DockScheduleBoard.tsx`)
- **Interactive Bay-by-Hour Gantt Grid:** Visualizes every bay (`Standard`, `Reefer`, `Heavy`) across operating hours (IST) with distinct states: In Progress/Fixed, Confirmed Inbound (`TO`), Confirmed Outbound (`FROM`), Held, Breakdown, Maintenance, and Open.
- **Drag-and-Drop & Click-to-Move onto Open Slots:**
  - Drag any booked slot directly onto a compatible Open slot, or click a booked slot to highlight all compatible green Open targets and click one to relocate immediately.
  - Enforces `RULE001` dock-type matching (`Standard → Standard`, `Reefer → Reefer`, `Heavy → Heavy`).
- **Inline Dock Action Bar:** Directly above the Gantt grid for rapid Move-to-Open dropdown selection, custom start/end minute overrides (`Save Time`), or `Release to Open`.
- **Pickup & Drop-Off Timing Editor:** Filterable by `All`, `Drop-Off (TO)`, or `Pickup (FROM)`. Expanding **Edit Timing** on any row provides quick time nudges (`-30m`, `-15m`, `+15m`, `+30m`, `+60m`), optional cutoff deadline edits, exact bay window minute tuning, or bay reassignment.
- **Shipment # & Carrier Search:** Highlights matching booked slots on the Gantt grid, filters Pickup/Drop-Off rows, and displays a 1-click **Switch Warehouse** link when matches belong to another facility.
- **Preview Proposal & 1-Click Scheduling:** Preview proposed anti-congestion moves and detention savings before committing atomically, or run 1-Click Scheduling for one warehouse or all warehouses.
- **Add Warehouse (`AddWarehouseModal.tsx`):** Dynamically provisions new facilities with custom dock bay counts, operating windows, coordinates, and optional sample operations.

### 3.5 Live GPS Fleet Tracking (`LiveFleetMap.tsx`)
- **Google Maps Platform Integration:** Renders warehouse markers and status-coded truck markers (`On-Time Transit`, `At Gate / Unloading`, `Delayed / Escalated`).
- **Live GPS Telemetry Stream:** Advances moving trucks smoothly along their regional corridors in Firestore every 5 seconds (auto-repairing any out-of-corridor coordinates).
- **Live Vehicle Telemetry Roster:** Searchable by shipment #, carrier name, carrier ID, driver, or vehicle registration; click any row to focus the map camera and open its InfoWindow with a 1-click **Send Live ETA Alert to Customer** action.

### 3.6 Driver Voice Cab (`DriverVoiceChatbot.tsx`) — Live Firestore Version
- **Hands-Free Voice Interface:** Web Speech API `SpeechRecognition` (`en-IN`) for push-to-talk input and `SpeechSynthesis` for spoken dispatch readback.
- **Road-Safe One-Tap Commands:** `Report 90m Delay`, `Check Open Docks`, `Confirm Pickup`, `Gate Check-In`, `Confirm Delivery`, and `Emergency Escalate`.
- **AI Dispatch + Deterministic Tool Traces (`POST /api/driver-chat`):** Gemini parses natural driver updates while deterministic server code supplies authoritative shipment context and feasible open slots; one-tap booking buttons execute atomic Firestore commits.
- **Direct Road Actions (Zero-LLM · Instant):** Deterministic Firestore controls for logging `+30m/+60m/+90m/+120m` delays with finish cutoffs, checking feasible slots, advancing lifecycle stages, and escalating immediately even during upstream AI spikes.
- **Photo Evidence & Boundary Tests:** Attach breakdown/POD photos and test key scenarios (Off-Topic Guardrail block, `SHP1015` Reefer `RULE005`, `SHP1016` Heavy `RULE001`, `SHP1005` D3 breakdown).

### 3.7 Standalone Driver Voice Cab (`StandaloneDriverVoiceCab.tsx`) — Independent Demo Version
- **Completely Independent of Logged-In User:** Accessible without signing in via the **Launch Standalone Driver Cab Demo** button on the Sign-In page, via direct URL (`?mode=driver-cab`), or from the **Standalone Cab Demo** sidebar tab.
- **Isolated Local Demo Session:** Bootstraps from the 4 Aug 2026 baseline (`SEED_FACILITIES`, `SEED_SHIPMENTS`, `buildSeedSlots()`) and persists session changes in `sessionStorage` without touching live Operations Firestore collections.
- **Full Feature Parity for Demos:** Real `/api/driver-chat` Gemini voice/text dispatch with strict 4-domain guardrails, local atomic-style slot locking (with version increments and prior-slot release), local photo attachment previews, Shipment # / Driver / Carrier lookup, **Cab Session Activity Log**, **Fullscreen Demo** toggle, **Copy Standalone Link**, and **1-Click Reset Cab Demo**.

### 3.8 Orders & Ratings (`OrdersAndRatings.tsx`)
- **Dispatch To/From Orders:** Create new Inbound (`TO Hub`), Outbound (`FROM Hub`), or `Hub → Hub Transfer` shipments with priority, dock class, driver, and target ETA.
- **Searchable Order Ledger:** Filter by status and search by shipment #, carrier name, carrier ID, driver, registration, customer, cargo, or corridor.
- **Weighted Driver Performance Scorecards:** Computes composite scores using `35% Timeliness + 25% Delivery Accuracy + 15% Voice/Chat Clarity + 25% Customer CSAT` with live evaluation history.

### 3.9 Concurrency & FDE Governance Lab (`FdeGovernanceLab.tsx`)
- **Live 10-Driver Concurrency Stress Test:** Fires 10 parallel Firestore booking transactions against one open slot to prove atomic version locking yields **exactly 1 winner, 9 safe rejections, and 0 double bookings**.
- **Ladder of Situations (Levels 1–6):** One-click scenario launcher deep-linking into Driver Voice Cab to test each complexity tier.
- **Governance & Audit Artifacts:** Live system judgment metrics, 7-point scenario checklist, "Where the Agent Helps and Where It Stops" boundary table, complete Decision Register (1–13), and Snapshot Data Audit proofs.

---

## 4. Facility Rules & Guardrails

### 4.1 Facility Rules (`RULE001`–`RULE006`)
- **`RULE001` (HARD · ALL):** Strict dock-type matching (`Standard`, `Reefer`, `Heavy`). Reefer loads require Reefer bays (`D5`/`M2`); Heavy loads (>24T) require Heavy bays (`D6`/`M3`).
- **`RULE002` (HARD · ALL):** Gate check-in buffer — ETA must be ≥10 minutes before slot start; arrivals >20 minutes late forfeit automatic check-in.
- **`RULE003` (HARD · FAC001):** Jaipur DC operating cutoff at `22:00 IST`. No unloading may finish after `22:00` without Operations Head approval.
- **`RULE004` (HARD · ALL):** Single-slot concurrency lock — maximum one active booking (`held`, `confirmed`, `in_progress`) per slot; holds expire after 8 minutes.
- **`RULE005` (HARD · Reefer):** Reefer bay `D5` enters planned compressor maintenance `18:00–22:00 IST`. Zero reefer unloads permitted after `18:00`; late reefers must escalate.
- **`RULE006` (SOFT · FAC002):** Manesar anti-bunching cap — maximum 2 trucks scheduled within the same 30-minute gate wave.

### 4.2 Strict 4-Domain Operational Guardrail (`src/lib/domainGuardrail.ts`)
- Every driver chat message is verified **deterministically before calling the LLM** and **verified again on model output**.
- Only topics directly related to **(1) Warehouses & Docks**, **(2) Inventory & Cargo**, **(3) Shipments & Scheduling**, and **(4) Drivers & Fleet Operations** are allowed.
- Prompt injections and off-topic questions (e.g., recipes, sports, trivia, general coding) are blocked cleanly with a standardized operational scope response.

---

## 5. Technical Architecture & API Reference

### 5.1 Technology Stack
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, `lucide-react`, `@vis.gl/react-google-maps`.
- **Backend Server (`server.ts`):** Express 4 serving Vite middleware in development (`npm run dev`) and static `dist/` in production (`npm run start`), exposing JSON API routes under `/api/*`.
- **AI Orchestration (`@google/genai`):** Server-side `GEMINI_API_KEY` with multi-model hedged failover across Gemini (`gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-4-hydrogen`, `gemini-3.6-flash`, `gemini-3.7-flash`, `gemini-3.8-flash`, `gemini-3.1-flash-lite`) and Gemma (`gemma-4-31b-it`), separate `429` quota and `503` overload cooldown tracking, 28s wall-clock budget, and 60s response caching for exception plans.
- **Database & Auth:** Firebase Authentication (Google Sign-In) + Cloud Firestore Enterprise (`ai-studio-66c750f7-0466-48b6-97ea-cbd726b4e531`).

### 5.2 Server API Endpoints
| Endpoint | Method | Purpose | Auth Dependency |
| :--- | :--- | :--- | :--- |
| `/api/driver-chat` | `POST` | Guardrail-bound driver voice/text assistant returning structured reply, deterministic tool traces, feasible open slots, optional booking/lifecycle intent, and escalation trigger. | Stateless (works for both Live Cab and Standalone Cab Demo) |
| `/api/resolve-exception` | `POST` | Generates structured exception resolution plans (root cause, strategy, verified open slots, execution playbook, rule compliance checks, and editable stakeholder alerts) with 60s caching. | Stateless JSON API |

### 5.3 Firestore Collections & Security (`firestore.rules`)
- **Collections:** `facilities`, `docks`, `appointment_slots`, `shipments`, `appointments`, `chat_threads` (`messages` subcollection), `escalations`, `notifications`, `driver_ratings`, `users` (`private` PII subcollection), `admins`.
- **Security Posture:** Default-deny root rule, verified email checks (`isVerified()`), strict schema validation (`hasAll`/`hasOnly`, type & length bounds), monotonic `version == existing().version + 1` concurrency checks on `appointment_slots`, and split PII storage under `/users/{uid}/private/{docId}`.

---

## 6. Quick-Start & Demo URLs

- **Operations Platform:** Open the app URL and sign in with Google.
- **Standalone Driver Voice Cab (No Sign-In Required):** Append `?mode=driver-cab` to the app URL (or click **Launch Standalone Driver Cab Demo** on the Sign-In screen).
- **Downloadable Artifacts:**
  - Presentation Deck (`.pptx`): `/docs/SetuHaul_Logistics_Presentation.pptx` (also downloadable from `/SetuHaul_Logistics_Presentation.pptx`)
  - Full Documentation (`.md`): `/docs/SetuHaul_Logistics_Documentation.md` (also downloadable from `/SetuHaul_Logistics_Documentation.md`)
