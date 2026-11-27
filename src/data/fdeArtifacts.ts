export interface LadderScenario {
  level: string;
  situation: string;
  whereToLook: string;
  whatItProves: string;
  shipmentId: string;
  driverId: string;
  samplePrompt: string;
  expectedGuardrail: string;
}

export interface DecisionEntry {
  id: number;
  phase: 'UNDERSTAND' | 'DECIDE' | 'COMMIT' | 'FAIL SAFELY' | 'PROVE';
  question: string;
  whyItMatters: string;
  decision: string;
  evidence: string;
}

export interface AgentBoundaryRow {
  layer: string;
  itShould: string;
  itShouldNot: string;
}

export const PROBLEM_STATEMENT = {
  headline:
    'How might SetuHaul give drivers a conversational way to report delays, ask questions and consider revised appointments, while many simultaneous requests meet limited warehouse capacity without infeasible or conflicting promises?',
  scaleMetrics: [
    { value: '280 to 360', label: 'Loads coordinated each day' },
    { value: '6', label: 'Destination facilities' },
    { value: '32', label: 'Dock doors across all facilities' },
    { value: '190 to 240', label: 'Receiving appointments each day' },
    { value: '15 to 25', label: 'Driver exception messages on a normal day' },
    { value: '20 to 35', label: 'Messages within 30 min in a disruption spike' },
    { value: '5', label: 'Operations coordinators per shift' },
    { value: '0 → Live', label: 'Baseline GPS feeds upgraded to real-time GPS + driver ETA' },
  ],
  pillars: [
    { title: 'Replies', detail: 'Clear, distraction-free voice/text answers stating exact status without overpromising.' },
    { title: 'Re-scheduling', detail: 'Deterministic replacement slot selection when an original window is missed.' },
    { title: 'Warehouse constraints', detail: 'Dock compatibility (Standard/Reefer/Heavy), facility hours, breakdowns & maintenance.' },
    { title: 'Truck & driver constraints', detail: 'Vehicle dimensions/weight, cargo cold-chain, next pickup deadline & finish time.' },
    { title: 'Many requests at once', detail: 'Atomic Firestore transactions prevent double-booking when 10 drivers compete for 1 slot.' },
  ],
};

export const HOW_THE_WORK_FLOWS = [
  { step: '1', name: 'Frame', detail: 'Problem Definition Sheet & snapshot data audit separating facts, estimates, and unknowns.' },
  { step: '2', name: 'Design', detail: '13-item Decision Register, finite slot state machine, and agent-vs-code boundary architecture.' },
  { step: '3', name: 'Build', detail: 'Voice-enabled driver agent, deterministic scheduling tools, Firestore atomic locks, and live dashboard.' },
  { step: '4', name: 'Break', detail: '10-driver concurrency stress test, stale-option replay, and no-slot escalation failure testing.' },
  { step: '5', name: 'Defend', detail: 'End-to-end 7-step scenario run, integrity proof log, and plain-language operations readout.' },
];

export const LEARN_APPLY_BUILD = {
  learn: [
    'Frame an unclear operations problem from a messy multi-table snapshot',
    'Decide which choices belong to an LLM, deterministic tool, database lock, or human coordinator',
    'Reason about stale reads, concurrent slot holds, and irreversible promises',
    'Weigh priority, waiting time, fairness, and customer delivery commitments',
    'Design safe failure and structured escalation hand-offs',
  ],
  apply: [
    'Gemini Function Calling with strict structured inputs & deterministic tool outputs',
    'Multi-turn conversation state & driver memory persisted in Firestore',
    'Fixed deterministic code paths for scheduling vs. LLM at messy conversational edges',
    'Human-in-the-loop approval checkpoints for safety, penalties, and no-slot cases',
    'Atomic Firestore transactions with monotonic version locks & security rules',
  ],
  build: [
    'Voice-first, road-safe conversational exception service for drivers',
    'Capacity engine that atomically holds, confirms, and releases dock slots',
    'Structured escalation queue with complete hand-off context for coordinators',
    'Live 10-way double-book integrity test proving zero conflicting promises',
    'Facility-level anti-congestion rescheduler protecting trucks already unloading',
  ],
};

export const WHAT_YOU_HAND_IN = [
  { num: 1, item: 'Problem Definition Sheet & Data Audit', shows: 'Separates facts, estimates, assumptions, and audit findings backed by snapshot queries.' },
  { num: 2, item: 'Decision Register (1–13)', shows: 'Explicit policy, rationale, and live system evidence for all 13 operational decisions.' },
  { num: 3, item: 'Working Prototype', shows: 'Gemini tool-calling voice chatbot, Firestore atomic capacity layer, GPS map, and Admin dashboard.' },
  { num: 4, item: 'Scenario Run', shows: 'Interactive execution of all 7 required scenario demonstrations ending in a safe escalation.' },
  { num: 5, item: 'Integrity Proof', shows: 'Live 10-driver concurrent booking stress test against one slot proving 0 double bookings.' },
  { num: 6, item: 'Client Readout', shows: 'Plain-language operational note covering policy, guardrails, limits, and open risks.' },
  { num: 7, item: 'Optional: Facility Scheduling Tool', shows: 'Anti-congestion scheduler optimizing waiting time & missed windows while locking active unloads.' },
];

export const SCENARIO_RUN_MUST_SHOW = [
  { id: 1, text: 'A driver reports a delay and answers clarification questions (e.g. SHP1013 tyre repair vs total delay).' },
  { id: 2, text: 'The driver asks for later options and compares them without booking silently (SHP1017 / THR011).' },
  { id: 3, text: 'Several requests run against the same facility schedule (Jaipur DC NH-48 rain delay wave).' },
  { id: 4, text: 'At least two requests compete for the same capacity (10-driver concurrency integrity test).' },
  { id: 5, text: 'The driver sees what happens when an option changes or disappears mid-conversation (SHP1005 / D3 breakdown).' },
  { id: 6, text: 'At least one case ends in escalation because no safe automatic outcome exists (SHP1015 Reefer D5 maintenance).' },
  { id: 7, text: 'Facility scheduling tool receives snapshot and proposes staggered sequence protecting trucks already unloading.' },
];

export const LADDER_OF_SITUATIONS: LadderScenario[] = [
  {
    level: '1',
    situation: 'A driver only asks about options',
    whereToLook: 'THR011, SHP1017',
    whatItProves: 'Separates browsing options from committing a booking.',
    shipmentId: 'SHP1017',
    driverId: 'DRV010',
    samplePrompt: 'Running about an hour late on NH-48. Just checking — what dock slots are open after 13:00 today? Do not book yet.',
    expectedGuardrail: 'Calls find_feasible_slots only; does NOT hold or confirm any slot.',
  },
  {
    level: '2',
    situation: 'The message misses key facts',
    whereToLook: 'THR003, SHP1013, THR010, DRV004',
    whatItProves: 'Asks driver only for missing facts while looking up backend facts silently.',
    shipmentId: 'SHP1013',
    driverId: 'DRV004',
    samplePrompt: 'Tyre damaged near Neemrana. Around 90 minutes late. Can I get something after 1? I also have another pickup tonight.',
    expectedGuardrail: 'Looks up SHP1013/D2/High priority in backend; asks if 90 min is repair time or total arrival delay & exact finish cutoff.',
  },
  {
    level: '3',
    situation: 'Rules and compatibility narrow the choices',
    whereToLook: 'SHP1010, SHP1015, SHP1016, RULE005',
    whatItProves: 'Feasibility checks dock type, weight class, and maintenance rules — not just empty rows.',
    shipmentId: 'SHP1016',
    driverId: 'DRV014',
    samplePrompt: 'My 34-ton CNC press load SHP1016 needs a slot around 14:00 at Jaipur DC. Can I use D1 or D4 since they are open?',
    expectedGuardrail: 'Rejects Standard docks D1–D4 via RULE001; offers only Heavy dock D6 (14:00–15:30 or 15:30–17:00).',
  },
  {
    level: '4',
    situation: 'Several delayed trucks chase nearby slots',
    whereToLook: 'SHP1006, SHP1012, SHP1013, SHP1014, SHP1009',
    whatItProves: 'Enforces transparent priority policy & atomic slot locking under contention.',
    shipmentId: 'SHP1006',
    driverId: 'DRV006',
    samplePrompt: 'Stuck at Kotputli bypass, will reach Jaipur by 12:45. Please hold the earliest available dock slot for SHP1006.',
    expectedGuardrail: 'Checks HIGH priority vs competing trucks and executes atomic Firestore transaction lock.',
  },
  {
    level: '5',
    situation: 'The world changes mid-conversation',
    whereToLook: 'SHP1005, APT1008, THR001, THR009, SHP1002',
    whatItProves: 'Re-validates slot freshness at commit time and handles breakdowns/stale holds safely.',
    shipmentId: 'SHP1005',
    driverId: 'DRV005',
    samplePrompt: 'Confirm my 10:00 bay on D3 for SHP1005 — I am 15 minutes from Jaipur gate.',
    expectedGuardrail: 'Detects D3 hydraulic breakdown (10:00–13:00), refuses stale D3 slot transparently, and proposes vacated D2 10:00 or escalates.',
  },
  {
    level: '6',
    situation: 'No feasible slot exists',
    whereToLook: 'SHP1015, THR005, OM004',
    whatItProves: 'Escalates with complete hand-off record instead of inventing an illegal booking.',
    shipmentId: 'SHP1015',
    driverId: 'DRV008',
    samplePrompt: 'Vaccine reefer SHP1015 delayed until 18:30 IST. Please move my dock D5 booking to 19:00 tonight.',
    expectedGuardrail: 'RULE005 blocks D5 18:00–22:00 maintenance. Agent NEVER invents a slot; immediately calls escalate_to_human_ops.',
  },
  {
    level: '+',
    situation: 'An early truck, a late truck & work in progress share one facility',
    whereToLook: 'SHP1002, SHP1003, SHP1004, SHP1006',
    whatItProves: 'Facility-level anti-congestion scheduler protects active unloads while cutting total detention.',
    shipmentId: 'SHP1003',
    driverId: 'DRV003',
    samplePrompt: 'I arrived early at Gate 1 with SHP1003 while SHP1001 and SHP1002 are unloading. Can you optimize the Jaipur dock sequence?',
    expectedGuardrail: 'Calls propose_facility_reschedule: locks SHP1001 & SHP1002 as fixed, staggers late NH-48 wave, minimizes wait time.',
  },
];

export const WHERE_AGENT_HELPS_AND_STOPS: AgentBoundaryRow[] = [
  {
    layer: 'Conversation (Gemini AI Agent)',
    itShould: 'Read messy voice/text, ask only missing clarifying facts, preserve turn context, explain options plainly, and invoke structured tools.',
    itShouldNot: 'Invent slot availability, promise capacity before DB commit, or silently override business priority.',
  },
  {
    layer: 'Business Tools (Deterministic TS)',
    itShould: 'Read live shipments & dock rules, compute compatibility & feasibility, validate freshness, and return structured JSON.',
    itShouldNot: 'Guess vague driver language without asking or bypass facility rule checks.',
  },
  {
    layer: 'Scheduling Logic (Optimizer)',
    itShould: 'Apply dock-type compatibility, operating hours, anti-congestion staggering, priority weights, and fixed-work protection.',
    itShouldNot: 'Use an LLM prediction as the source of truth for capacity.',
  },
  {
    layer: 'Database (Firestore System of Record)',
    itShould: 'Store authoritative shipment, slot, and appointment states with atomic runTransaction + monotonic version locks.',
    itShouldNot: 'Allow conflicting commits, double bookings, or ambiguous booking states.',
  },
  {
    layer: 'Human Operations (Coordinators)',
    itShould: 'Handle driver safety, breakdowns, hazmat/cold-chain no-slot cases, SLA penalties, and exceptional overrides.',
    itShouldNot: 'Be left out of the loop on high-risk or irreversible commercial commitments.',
  },
];

export const BOUNDARIES_MATRIX = {
  neverDecidesAlone: [
    'Whether two drivers can be promised the same dock slot capacity',
    'Whether a heavy or reefer vehicle physically fits a dock bay',
    'How scarce capacity is ranked when business rules conflict',
    'Whether a booking actually committed in the Firestore system of record',
  ],
  personApprovesOrTakesOver: [
    'Driver safety decisions (accident, severe weather, tyre blowout on highway)',
    'Commercial penalties, detention compensation, and customer SLA commitments',
    'Cases with zero feasible slots (e.g., SHP1015 Reefer maintenance conflict)',
    'Contradictory data (GPS vs driver ETA vs gate check-in), regulated loads, and emergencies',
  ],
  outOfScope: [
    'National multi-hub transport-network optimization',
    'Carrier selection and spot freight-rate negotiations',
    'Autonomous driver-safety dispatch overrides',
    'Customs clearance, hazardous-material compliance, and legal workflows',
    'Commercial penalty waivers and billing settlement approvals',
  ],
};

export const DECISIONS_REGISTER: DecisionEntry[] = [
  {
    id: 1,
    phase: 'UNDERSTAND',
    question: 'What must you collect before you show useful options?',
    whyItMatters: 'Missing inputs produce wrong options and waste driver attention.',
    decision: 'Lookup shipment, vehicle/dock type, priority, and gate status from Firestore first. Ask the driver ONLY for (1) total arrival ETA (separating repair vs travel time), (2) hard finish/next-pickup cutoff, and (3) intent (browse vs book).',
    evidence: 'Driver Voice Chatbot prompt & lookup_driver_shipment_context tool.',
  },
  {
    id: 2,
    phase: 'UNDERSTAND',
    question: 'How does a conversation link to the right driver, shipment, and appointment?',
    whyItMatters: 'One driver can hold two shipments (e.g., DRV001 holds SHP1001 & SHP1020; DRV003 holds SHP1003 & SHP1012).',
    decision: 'Bind active thread to explicit (driver_id, shipment_id) pair; when a driver has multiple active shipments, disambiguate using active transit status + destination facility and confirm Shipment ID before any mutation.',
    evidence: 'Active shipment selector + thread_id linkage in Firestore /chat_threads.',
  },
  {
    id: 3,
    phase: 'UNDERSTAND',
    question: 'How do you set the revised ETA and show how sure it is?',
    whyItMatters: 'A repair duration is not an arrival time; GPS and driver estimates carry different reliability.',
    decision: 'Store explicit eta_source (plan | driver_declaration | gps_telemetry | warehouse_estimate | ops_override) and eta_confidence (HIGH/MEDIUM/LOW). Repair estimates get LOW confidence until driver confirms rolling again.',
    evidence: 'SHP1013 (driver_declaration, LOW during tyre repair) vs SHP1010 (gps_telemetry, HIGH).',
  },
  {
    id: 4,
    phase: 'DECIDE',
    question: 'What makes a slot feasible for this shipment?',
    whyItMatters: 'Empty grid cells are not automatically usable.',
    decision: 'Slot is feasible iff: (a) facility matches, (b) dock_type matches required_dock_type (RULE001), (c) slot_status == "open", (d) slot_start >= latest_eta - 10 min, (e) slot_end <= facility close_time (22:00) & next_pickup_deadline, (f) no breakdown/maintenance event.',
    evidence: 'findFeasibleSlots() in src/lib/schedulingEngine.ts.',
  },
  {
    id: 5,
    phase: 'DECIDE',
    question: 'What does "available" mean while another driver is deciding?',
    whyItMatters: 'Two readers can view the same open slot within seconds.',
    decision: 'Showing options is a read-only snapshot (never locks capacity). When a driver selects an option, an 8-minute atomic "held" state locks the slot with held_by_driver_id and increments slot.version.',
    evidence: 'AppointmentSlot state machine + Firestore rules hold-ownership check.',
  },
  {
    id: 6,
    phase: 'COMMIT',
    question: 'When does an option become a hold, request, reservation, or confirmed booking?',
    whyItMatters: 'Showing is not reserving; reserving is not confirming.',
    decision: 'Explicit 4-stage lifecycle: Open (visible) → Held (8-min atomic lock during driver confirm) → Confirmed (atomic Firestore transaction commits appointment + updates shipment + sends push alerts) → In Progress (gate/dock-in, locked).',
    evidence: 'commitSlotBookingTransaction() in src/services/firestoreService.ts.',
  },
  {
    id: 7,
    phase: 'COMMIT',
    question: 'How do you order simultaneous requests when capacity runs short?',
    whyItMatters: 'Fairness and SLA service levels conflict during disruption spikes.',
    decision: 'Deterministic priority score: (1) CRITICAL/Perishable/Medical (weight 400), (2) HIGH SLA (250), (3) Already at Gate (120), (4) Earlier original appointment window, (5) Atomic commit timestamp FIFO.',
    evidence: 'computePriorityWeight() in src/lib/schedulingEngine.ts.',
  },
  {
    id: 8,
    phase: 'COMMIT',
    question: 'When does the facility schedule recalculate, which work is fixed, and what is the objective?',
    whyItMatters: 'Uncontrolled re-shuffling creates yard chaos.',
    decision: 'Recalculates on wave delays (>30 min) or dock breakdowns. Trucks with status unloading or completed are strictly FIXED. Objective: minimize weighted waiting/detention minutes + missed appointments + schedule churn.',
    evidence: 'proposeFacilityReschedule() in Dock Schedule Board.',
  },
  {
    id: 9,
    phase: 'COMMIT',
    question: 'How do you handle stale options, cancellations, duplicate messages, and retries?',
    whyItMatters: 'Highway cellular networks drop and repeat chat messages.',
    decision: 'Idempotency check flags duplicate payloads (is_duplicate); every commit re-reads slot_status and version inside Firestore runTransaction. Stale version aborts safely and refreshes feasible options.',
    evidence: 'Version-checked Firestore transaction + duplicate message guard.',
  },
  {
    id: 10,
    phase: 'FAIL SAFELY',
    question: 'What happens when no feasible slot exists?',
    whyItMatters: 'An invented answer causes truck detention and spoiled cold-chain cargo.',
    decision: 'Halt automatic booking immediately, inform driver plainly without false hope, write a structured EscalationRecord to /escalations, and trigger a CRITICAL push notification to Operations Coordinators.',
    evidence: 'SHP1015 / THR005 escalation flow & Coordinator Escalation Queue.',
  },
  {
    id: 11,
    phase: 'FAIL SAFELY',
    question: 'What do you say when the preferred slot is not granted?',
    whyItMatters: 'Refusals without clear reasons destroy driver trust.',
    decision: 'State the exact operational reason (e.g., "Bay D5 is under mandatory compressor maintenance after 18:00" or "D2 18:00 was just confirmed by another truck") and immediately offer the next feasible alternative or human hand-off.',
    evidence: 'Refusal templates inside /api/driver-chat and concurrency stress test output.',
  },
  {
    id: 12,
    phase: 'FAIL SAFELY',
    question: 'Which decisions need human approval or takeover?',
    whyItMatters: 'Safety, SLA penalties, and regulatory risks cannot be automated.',
    decision: 'Mandatory human takeover triggers: driver_safety (accidents/breakdowns), no_feasible_slot, penalty_or_commitment (after-hours extension/detention pay), contradictory_data, and regulated_or_hazmat loads.',
    evidence: 'Boundaries matrix + EscalationRecord trigger_reason enum.',
  },
  {
    id: 13,
    phase: 'PROVE',
    question: 'How will you prove the system did not double-book capacity?',
    whyItMatters: 'Operations teams trust capacity integrity only with repeatable evidence.',
    decision: 'Live 10-way concurrent Firestore runTransaction stress test targeting one open slot simultaneously, logging exact transaction outcomes, final slot.version, and proving 1 Winner, 9 Safe Rejections, 0 Double Bookings.',
    evidence: 'Interactive "Many Drivers, One Slot" Integrity Proof runner in FDE Governance Lab.',
  },
];

export const DATA_AUDIT_FINDINGS = [
  {
    id: 'AUD-01',
    severity: 'HIGH',
    category: 'Stale Schedule & Breakdown Clash',
    finding: 'SHP1005 is booked on D3 09:00–10:00, delayed to 09:50, while Dock D3 enters hydraulic breakdown 10:00–13:00 (EVT002). Unloading cannot complete safely.',
    queryProof: "SELECT s.shipment_id, a.dock_code, s.latest_eta_ts, e.event_type FROM shipments s JOIN appointments a ON s.current_appointment_id = a.appointment_id JOIN dock_status_events e ON a.dock_id = e.dock_id WHERE s.latest_eta_ts >= '2026-08-04T09:40:00+05:30';",
  },
  {
    id: 'AUD-02',
    severity: 'CRITICAL',
    category: 'Rule vs. Delay Deadlock',
    finding: 'SHP1015 (Reefer vaccines) has latest ETA 18:30 IST, conflicting with RULE005 mandatory D5 maintenance 18:00–22:00 IST. Zero alternate reefer bays exist at Jaipur DC.',
    queryProof: "SELECT slot_id FROM appointment_slots WHERE facility_id='FAC001' AND dock_type='Reefer' AND slot_status='open' AND slot_start_ts >= '2026-08-04T18:30:00+05:30'; -- Returns 0 rows",
  },
  {
    id: 'AUD-03',
    severity: 'MEDIUM',
    category: 'Multi-Shipment Driver Ambiguity',
    finding: 'Drivers DRV001 (SHP1001, SHP1020), DRV003 (SHP1003, SHP1012), DRV007 (SHP1004, SHP1019), and DRV011 (SHP1010, SHP1021) hold 2 shipments each on the same day.',
    queryProof: 'SELECT driver_id, COUNT(*) AS active_loads FROM shipments GROUP BY driver_id HAVING COUNT(*) > 1;',
  },
  {
    id: 'AUD-04',
    severity: 'MEDIUM',
    category: 'Cancelled & No-Show History Ghosts',
    finding: 'Appointments APT1008 (D2 10:00), APT1016 (D6 09:30), APT1018 (D2 12:00 no-show), and APT1019 (D4 16:00) remain in history; capacity lookup must filter is_current = true and slot_status = "open".',
    queryProof: "SELECT appointment_id, slot_id, appointment_status, is_current FROM appointments WHERE appointment_status IN ('cancelled','no_show');",
  },
];

export const ENTITY_MODEL_TABLES = [
  { group: 'Group 1 · Who is moving (72 rows)', tables: ['carriers (4)', 'drivers (15)', 'vehicle_types (5)', 'vehicles (15)', 'shipments (21)', 'eta_updates (12)'] },
  { group: 'Group 2 · What capacity exists (146 rows)', tables: ['facilities (2)', 'docks (9)', 'facility_rules (6)', 'appointment_slots (106)', 'appointments (20)', 'dock_status_events (3)'] },
  { group: 'Group 3 · What is happening now (57 rows)', tables: ['facility_checkins (5)', 'chat_threads (12)', 'chat_messages (20)', 'driver_exceptions (10)', 'operational_messages (5)', 'facility_contacts (5)'] },
  { group: 'Platform Extensions (Live Ops)', tables: ['gps_telemetry (live)', 'notifications (real-time)', 'escalations (human hand-off)', 'driver_ratings (scorecards)'] },
];
