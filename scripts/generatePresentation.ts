import fs from 'fs';
import path from 'path';
import PptxGenJS from 'pptxgenjs';

const COLORS = {
  navy: '0F172A',       // Slate 900
  slate800: '1E293B',
  slate600: '475569',
  slate500: '64748B',
  slate200: 'E2E8F0',
  slate100: 'F1F5F9',
  bg: 'F8FAFC',         // Slate 50
  white: 'FFFFFF',
  blue: '1D4ED8',       // Blue 700
  blueLight: 'EFF6FF',
  blueBorder: 'BFDBFE',
  emerald: '15803D',    // Emerald 700
  emeraldBg: 'F0FDF4',
  amber: 'B45309',      // Amber 700
  amberBg: 'FFFBEB',
  red: 'B91C1C',        // Red 700
  redBg: 'FEF2F2',
};

const FONT_HEAD = 'Segoe UI';
const FONT_BODY = 'Segoe UI';
const FONT_MONO = 'Consolas';

function addHeader(
  slide: PptxGenJS.Slide,
  sectionTag: string,
  title: string,
  subtitle: string,
  slideNum: number,
  totalSlides: number
) {
  slide.background = { color: COLORS.bg };

  // Top accent bar
  slide.addShape('rect', {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.08,
    fill: { color: COLORS.blue },
    line: { color: COLORS.blue },
  });

  // Section tag
  slide.addText(sectionTag.toUpperCase(), {
    x: 0.65,
    y: 0.28,
    w: 9.0,
    h: 0.26,
    fontFace: FONT_MONO,
    fontSize: 10,
    bold: true,
    color: COLORS.blue,
    charSpacing: 1.2,
  });

  // Slide Title
  slide.addText(title, {
    x: 0.65,
    y: 0.52,
    w: 11.8,
    h: 0.5,
    fontFace: FONT_HEAD,
    fontSize: 24,
    bold: true,
    color: COLORS.navy,
  });

  // Subtitle
  slide.addText(subtitle, {
    x: 0.65,
    y: 1.0,
    w: 11.8,
    h: 0.34,
    fontFace: FONT_BODY,
    fontSize: 12.5,
    color: COLORS.slate600,
  });

  // Divider line
  slide.addShape('line', {
    x: 0.65,
    y: 1.42,
    w: 12.03,
    h: 0,
    line: { color: COLORS.slate200, width: 1 },
  });

  // Footer
  slide.addText('SetuHaul Logistics · Freight Dock Scheduling, Voice Dispatch & Fleet Coordination', {
    x: 0.65,
    y: 7.08,
    w: 9.5,
    h: 0.28,
    fontFace: FONT_BODY,
    fontSize: 9.5,
    color: COLORS.slate500,
  });

  slide.addText(`${String(slideNum).padStart(2, '0')} / ${totalSlides}`, {
    x: 11.5,
    y: 7.08,
    w: 1.18,
    h: 0.28,
    fontFace: FONT_MONO,
    fontSize: 9.5,
    bold: true,
    color: COLORS.slate500,
    align: 'right',
  });
}

function addCard(
  slide: PptxGenJS.Slide,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    title: string;
    body?: string;
    bullets?: string[];
    accent?: string;
    bgColor?: string;
    tag?: string;
  }
) {
  slide.addShape('roundRect', {
    x: opts.x,
    y: opts.y,
    w: opts.w,
    h: opts.h,
    rectRadius: 0.08,
    fill: { color: opts.bgColor || COLORS.white },
    line: { color: COLORS.slate200, width: 1 },
  });

  if (opts.accent) {
    slide.addShape('rect', {
      x: opts.x,
      y: opts.y,
      w: opts.w,
      h: 0.06,
      fill: { color: opts.accent },
      line: { color: opts.accent },
    });
  }

  let textY = opts.y + 0.18;
  if (opts.tag) {
    slide.addText(opts.tag.toUpperCase(), {
      x: opts.x + 0.2,
      y: textY,
      w: opts.w - 0.4,
      h: 0.22,
      fontFace: FONT_MONO,
      fontSize: 9,
      bold: true,
      color: opts.accent || COLORS.blue,
    });
    textY += 0.24;
  }

  slide.addText(opts.title, {
    x: opts.x + 0.2,
    y: textY,
    w: opts.w - 0.4,
    h: 0.34,
    fontFace: FONT_HEAD,
    fontSize: 13.5,
    bold: true,
    color: COLORS.navy,
  });
  textY += 0.36;

  if (opts.body) {
    slide.addText(opts.body, {
      x: opts.x + 0.2,
      y: textY,
      w: opts.w - 0.4,
      h: Math.max(0.4, opts.h - (textY - opts.y) - 0.14),
      fontFace: FONT_BODY,
      fontSize: 10.8,
      color: COLORS.slate600,
      valign: 'top',
      lineSpacingMultiple: 1.2,
    });
  } else if (opts.bullets && opts.bullets.length > 0) {
    slide.addText(
      opts.bullets.map((b) => ({
        text: b,
        options: {
          bullet: { indent: 12 },
          paraSpaceAfter: 5,
        },
      })),
      {
        x: opts.x + 0.2,
        y: textY,
        w: opts.w - 0.36,
        h: Math.max(0.5, opts.h - (textY - opts.y) - 0.14),
        fontFace: FONT_BODY,
        fontSize: 10.5,
        color: COLORS.slate600,
        valign: 'top',
        lineSpacingMultiple: 1.15,
      }
    );
  }
}

async function generate() {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
  pptx.author = 'SetuHaul Logistics';
  pptx.company = 'SetuHaul Logistics Pvt. Ltd.';
  pptx.subject = 'SetuHaul Logistics Platform Overview & Feature Architecture';
  pptx.title = 'SetuHaul Logistics — Product & Architecture Deck';

  const TOTAL = 12;

  // =========================================================================
  // SLIDE 1: COVER SLIDE
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLORS.navy };

    // Right geometric accent block
    s.addShape('rect', {
      x: 9.2,
      y: 0,
      w: 4.133,
      h: 7.5,
      fill: { color: COLORS.slate800 },
      line: { color: COLORS.slate800 },
    });
    s.addShape('rect', {
      x: 9.2,
      y: 0,
      w: 0.08,
      h: 7.5,
      fill: { color: COLORS.blue },
      line: { color: COLORS.blue },
    });

    s.addText('PRODUCT OVERVIEW & ARCHITECTURE', {
      x: 0.85,
      y: 1.1,
      w: 7.8,
      h: 0.35,
      fontFace: FONT_MONO,
      fontSize: 11.5,
      bold: true,
      color: '60A5FA',
      charSpacing: 1.8,
    });

    s.addText('SetuHaul Logistics', {
      x: 0.85,
      y: 1.55,
      w: 7.9,
      h: 0.9,
      fontFace: FONT_HEAD,
      fontSize: 44,
      bold: true,
      color: COLORS.white,
    });

    s.addText(
      'Real-Time Dock Scheduling, Voice-Activated Driver Exception Handling, Carrier Visibility & Concurrency-Safe Warehouse Operations',
      {
        x: 0.85,
        y: 2.55,
        w: 7.8,
        h: 1.25,
        fontFace: FONT_BODY,
        fontSize: 17,
        color: 'CBD5E1',
        lineSpacingMultiple: 1.3,
      }
    );

    // Key metrics strip on cover
    const coverStats = [
      { value: '0', label: 'Double Bookings\nAtomic Slot Locks' },
      { value: '9', label: 'Integrated Modules\nOps · Carrier · Driver' },
      { value: '6', label: 'Facility Rules\nHard & Soft Enforced' },
      { value: '4 Aug 2026', label: 'Live Baseline\nIST Corridor Network' },
    ];

    coverStats.forEach((st, idx) => {
      const yPos = 1.15 + idx * 1.38;
      s.addShape('roundRect', {
        x: 9.7,
        y: yPos,
        w: 3.1,
        h: 1.12,
        rectRadius: 0.08,
        fill: { color: COLORS.navy },
        line: { color: '334155', width: 1 },
      });
      s.addText(st.value, {
        x: 9.9,
        y: yPos + 0.14,
        w: 2.7,
        h: 0.42,
        fontFace: FONT_MONO,
        fontSize: 21,
        bold: true,
        color: '60A5FA',
      });
      s.addText(st.label, {
        x: 9.9,
        y: yPos + 0.58,
        w: 2.7,
        h: 0.46,
        fontFace: FONT_BODY,
        fontSize: 10.5,
        color: 'CBD5E1',
      });
    });

    s.addText('North & West India Freight Network · Jaipur DC (FAC001) & Manesar Hub (FAC002)', {
      x: 0.85,
      y: 6.45,
      w: 8.0,
      h: 0.35,
      fontFace: FONT_BODY,
      fontSize: 11,
      color: '94A3B8',
    });
    s.addText('Powered by React + TypeScript · Express · Gemini AI · Firebase Firestore · Google Maps Platform', {
      x: 0.85,
      y: 6.78,
      w: 8.0,
      h: 0.3,
      fontFace: FONT_MONO,
      fontSize: 9.5,
      color: '64748B',
    });
  }

  // =========================================================================
  // SLIDE 2: OPERATIONAL PROBLEM & CHALLENGE
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '01 · Problem Context',
      'Why High-Volume Warehouse Docks Break Down Under Real-World Delays',
      'Coordinating full-truckload arrivals across NH-48 corridors fails when spreadsheets and ad-hoc phone calls meet live disruptions.',
      2,
      TOTAL
    );

    addCard(s, {
      x: 0.65,
      y: 1.65,
      w: 5.85,
      h: 2.45,
      tag: 'Capacity Race Conditions',
      title: 'Ten Drivers Competing for One Open Bay',
      accent: COLORS.red,
      bullets: [
        'Highway congestion or tyre delays push multiple FTL trucks into the same afternoon window.',
        'Manual rebooking causes double-booked docks, yard spillovers, and costly truck detention.',
        'Without atomic version locks, simultaneous bookings silently overwrite each other.',
      ],
    });

    addCard(s, {
      x: 6.83,
      y: 1.65,
      w: 5.85,
      h: 2.45,
      tag: 'Hard Physical & Cold-Chain Constraints',
      title: 'Not Every Truck Fits Every Loading Bay',
      accent: COLORS.amber,
      bullets: [
        'Reefer cargo (vaccines, dairy) requires Reefer bay D5; 34T CNC loads require Heavy bay D6.',
        'Unplanned leveller breakdowns (D3: 10:00–13:00) and compressor maintenance (D5: 18:00–22:00) invalidate bookings mid-trip.',
        'AI assistants without deterministic guardrails hallucinate unavailable or incompatible slots.',
      ],
    });

    addCard(s, {
      x: 0.65,
      y: 4.35,
      w: 5.85,
      h: 2.45,
      tag: 'Road Safety & Driver Experience',
      title: 'Drivers Need Hands-Free Help, Not Forms',
      accent: COLORS.blue,
      bullets: [
        'Drivers on NH-48 cannot type long updates or answer repeated questions about load IDs already in backend systems.',
        'Missed slot cutoffs threaten downstream 21:00 pickup deadlines if exceptions are not escalated fast.',
        'Voice interactions must remain strictly scoped to warehouse, cargo, shipment, and driver operations.',
      ],
    });

    addCard(s, {
      x: 6.83,
      y: 4.35,
      w: 5.85,
      h: 2.45,
      tag: 'Siloed Stakeholders',
      title: 'Ops, Carriers & Customers Lack Shared Truth',
      accent: COLORS.emerald,
      bullets: [
        'Carriers struggle to see live pickup times, drop-off windows, and delay exceptions across their fleet.',
        'Operations managers spend hours manually diagnosing root causes and drafting stakeholder alerts.',
        'SetuHaul unifies live dock scheduling, AI exception resolution, carrier visibility, and GPS tracking.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 3: PLATFORM OVERVIEW & ROLE WORKSPACES
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '02 · Platform Architecture',
      'Nine Integrated Workspaces Serving Operations, Carriers & Drivers',
      'One real-time platform backed by Firebase Firestore, Google Maps Platform, and guardrail-bound Gemini AI.',
      3,
      TOTAL
    );

    const modules = [
      {
        tag: 'Operations',
        title: 'Operations Overview',
        desc: 'Live KPIs, turnaround queue, stage advancement, 1-click To/From scheduling, escalation hand-offs, and Shipment # / Carrier search.',
        accent: COLORS.blue,
      },
      {
        tag: 'Operations · AI',
        title: 'Exception Resolution Center',
        desc: 'Model-assisted root-cause analysis, verified RULE001 open-bay options, execution playbooks, and 1-click multi-stakeholder alerts.',
        accent: COLORS.red,
      },
      {
        tag: 'Operations',
        title: 'Flexible Dock Schedule',
        desc: 'Interactive bay-by-hour Gantt grid with drag-and-drop moves to Open slots, inline timing overrides, and cross-warehouse search.',
        accent: COLORS.blue,
      },
      {
        tag: 'Carrier View',
        title: 'Carrier Portal',
        desc: 'Dedicated carrier workspace showing all loads, pickup & drop-off times, assigned dock bays, exceptions, and delay watchlists.',
        accent: COLORS.emerald,
      },
      {
        tag: 'Fleet Telemetry',
        title: 'Live GPS Fleet Map',
        desc: 'Google Maps Platform truck markers, real-time corridor streaming, status filters, carrier/shipment search, and customer ETA alerts.',
        accent: COLORS.blue,
      },
      {
        tag: 'Driver Experience',
        title: 'Driver Voice Cab (Live)',
        desc: 'Hands-free voice & chat cab synced to Firestore with atomic slot locking, photo uploads, and Zero-LLM Direct Road Actions.',
        accent: COLORS.amber,
      },
      {
        tag: 'Standalone Demo',
        title: 'Standalone Cab Demo',
        desc: 'Login-free independent Driver Voice Cab (?mode=driver-cab) with isolated session state, copyable link, and 1-click Reset.',
        accent: COLORS.amber,
      },
      {
        tag: 'Dispatch & Quality',
        title: 'Orders & Ratings',
        desc: 'Dispatch Inbound (TO), Outbound (FROM), and Hub-to-Hub Transfers; search by shipment/carrier; weighted Driver CSAT scorecards.',
        accent: COLORS.navy,
      },
      {
        tag: 'Verification',
        title: 'Concurrency & FDE Lab',
        desc: 'Live 10-driver simultaneous booking stress test, Ladder of Situations (Levels 1–6), Decision Register (1–13), and Audit Proofs.',
        accent: COLORS.navy,
      },
    ];

    modules.forEach((m, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      addCard(s, {
        x: 0.65 + col * 4.11,
        y: 1.62 + row * 1.78,
        w: 3.81,
        h: 1.62,
        tag: m.tag,
        title: m.title,
        body: m.desc,
        accent: m.accent,
      });
    });
  }

  // =========================================================================
  // SLIDE 4: OPERATIONS OVERVIEW & SEARCH
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '03 · Operations Control Tower',
      'Live Operations Monitor & Cross-Workspace Shipment / Carrier Search',
      'Operations Coordinators track turnaround KPIs, advance truck stages, and locate any shipment or carrier in seconds.',
      4,
      TOTAL
    );

    // KPI strip visual mockup
    const kpis = [
      { label: 'Active Loads', val: '21', sub: 'At gate, dock & transit', color: COLORS.navy },
      { label: 'Dock Utilisation', val: 'Live %', sub: 'Against usable bays', color: COLORS.blue },
      { label: 'Avg Turnaround', val: '58 min', sub: 'Gate-in to release', color: COLORS.navy },
      { label: 'Human Escalations', val: 'Tracked', sub: 'Guardrail hand-offs', color: COLORS.red },
      { label: 'Fleet Satisfaction', val: '4.68 / 5', sub: 'Weighted driver CSAT', color: COLORS.emerald },
    ];

    kpis.forEach((k, idx) => {
      const x = 0.65 + idx * 2.45;
      s.addShape('roundRect', {
        x,
        y: 1.62,
        w: 2.25,
        h: 1.15,
        rectRadius: 0.08,
        fill: { color: COLORS.white },
        line: { color: COLORS.slate200, width: 1 },
      });
      s.addText(k.label, {
        x: x + 0.16,
        y: 1.72,
        w: 1.95,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 9.5,
        color: COLORS.slate500,
      });
      s.addText(k.val, {
        x: x + 0.16,
        y: 1.96,
        w: 1.95,
        h: 0.38,
        fontFace: FONT_MONO,
        fontSize: 18,
        bold: true,
        color: k.color,
      });
      s.addText(k.sub, {
        x: x + 0.16,
        y: 2.42,
        w: 1.95,
        h: 0.24,
        fontFace: FONT_BODY,
        fontSize: 8.8,
        color: COLORS.slate500,
      });
    });

    addCard(s, {
      x: 0.65,
      y: 3.02,
      w: 5.85,
      h: 3.78,
      tag: 'Unified Search Experience',
      title: 'Instant Search by Shipment # or Carrier Name',
      accent: COLORS.blue,
      bullets: [
        'Operations Overview: Searches across ALL shipment statuses (scheduled, in transit, delayed, unloading, completed) and filters the Human Coordinator Hand-Off Queue simultaneously.',
        'Dock Schedule: Highlights matching booked slots directly on the Gantt grid, filters Pickup/Drop-Off rows, and provides a 1-click jump button if a match is at another warehouse.',
        'Orders & Ratings, Exception Resolution & Live GPS Fleet: Consistent search matching shipment_id, carrier_name, carrier_id, driver_name, and registration number.',
        'Carrier names are displayed directly alongside shipment IDs and drivers in every operational table.',
      ],
    });

    addCard(s, {
      x: 6.83,
      y: 3.02,
      w: 5.85,
      h: 3.78,
      tag: 'Turnaround Lifecycle & Actions',
      title: 'Real-Time Stage Progression & Multi-Warehouse Control',
      accent: COLORS.emerald,
      bullets: [
        'Dynamic Warehouse Tabs: Filter KPIs, turnaround tables, and dock slots across All Warehouses or individual hubs (including newly added warehouses via Add Warehouse modal).',
        '1-Click Schedule All (To & From): Atomically schedules both inbound drop-offs (TO) and outbound pickups (FROM) respecting dock compatibility and priority.',
        'One-Tap Stage Controls: Advance loads through Out for Delivery → Gate Check-In → Dock In → Complete Unload, triggering automated customer push notifications.',
        'In-App Push Toast Stack & Notification Center: Live audio chime and unread counter for schedule changes, delays, and escalations.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 5: FLEXIBLE DOCK SCHEDULE
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '04 · Dock Scheduling Engine',
      'Flexible Pickup & Drop-Off Timing Control with Drag-and-Drop Slot Moves',
      'Operations Managers dynamically adjust timings and relocate bookings to compatible Open slots with atomic version locking.',
      5,
      TOTAL
    );

    addCard(s, {
      x: 0.65,
      y: 1.65,
      w: 4.0,
      h: 5.15,
      tag: 'Visual Gantt Control',
      title: 'Drag-and-Drop & Click-to-Move onto Open Slots',
      accent: COLORS.blue,
      bullets: [
        'Color-coded bay-by-hour grid: In Progress (Slate), Confirmed Inbound TO (Blue), Confirmed Outbound FROM (Emerald), Held (Amber), Breakdown/Maint (Hatched), Open (White).',
        'Drag any booked slot onto a compatible Open slot, or click a booked slot to highlight all valid green Open targets and click one to move immediately.',
        'Enforces RULE001 strictly: Standard → Standard, Reefer → Reefer, Heavy → Heavy.',
        'Inline slot action bar sits directly above the Gantt grid for instant Move, Custom Time Edit, or Release to Open.',
      ],
    });

    addCard(s, {
      x: 4.88,
      y: 1.65,
      w: 3.85,
      h: 5.15,
      tag: 'Flexible Timings',
      title: 'Pickup & Drop-Off Timing Editor',
      accent: COLORS.emerald,
      bullets: [
        'Dedicated Pickup (FROM) & Drop-Off (TO) schedule table per warehouse with direction tabs.',
        'Inline Edit Timing drawer lets Operations adjust target pickup/drop-off timestamps with quick nudge buttons (-30m, -15m, +15m, +30m, +60m).',
        'Update optional cutoff / next-pickup deadlines and fine-tune exact bay start/end minutes without changing bays.',
        'Choose to Keep Bay, Auto-Book Best Open Bay, Move to Specific Open Bay, or Release Bay back to Open.',
      ],
    });

    addCard(s, {
      x: 8.96,
      y: 1.65,
      w: 3.72,
      h: 5.15,
      tag: 'Anti-Congestion Optimizer',
      title: '1-Click To/From Scheduling & Proposal Preview',
      accent: COLORS.navy,
      bullets: [
        'Preview To & From Proposal First: Inspect proposed bay moves, detention savings, and escalations before committing.',
        '1-Click Schedule This Warehouse or Schedule All Warehouses atomically commits inbound, outbound, and transfer legs.',
        'Add New Warehouse modal provisions a full facility with custom bays, operating hours, and sample operations in seconds.',
        'Search bar highlights matching slots on the grid and suggests switching warehouses when matches live at another hub.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 6: EXCEPTION RESOLUTION CENTER
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '05 · AI Operations Workbench',
      'Model-Assisted Exception Resolution Center',
      'Diagnoses active escalations, missed slots, bay disruptions, and transit delays with verified open-bay plans and stakeholder comms.',
      6,
      TOTAL
    );

    // 4-step workflow bar
    const steps = [
      { n: '01', title: 'Unified Queue', desc: 'Aggregates Escalations, Missed Slots (>20m), Bay Disruptions & Transit Delays' },
      { n: '02', title: 'Grounded AI Analysis', desc: 'Gemini evaluates RULE001–006, open bays, cutoffs & manager notes' },
      { n: '03', title: 'Verified Open Slots', desc: 'Deterministic engine pre-filters RULE001-compliant open bays & wait times' },
      { n: '04', title: 'One-Click Execution', desc: 'Atomically books bay, resolves escalation & pushes Driver/Warehouse/Customer alerts' },
    ];

    steps.forEach((st, idx) => {
      const x = 0.65 + idx * 3.06;
      s.addShape('roundRect', {
        x,
        y: 1.62,
        w: 2.86,
        h: 1.48,
        rectRadius: 0.08,
        fill: { color: COLORS.white },
        line: { color: COLORS.blueBorder, width: 1.2 },
      });
      s.addText(st.n, {
        x: x + 0.16,
        y: 1.72,
        w: 0.5,
        h: 0.28,
        fontFace: FONT_MONO,
        fontSize: 12,
        bold: true,
        color: COLORS.blue,
      });
      s.addText(st.title, {
        x: x + 0.16,
        y: 2.0,
        w: 2.54,
        h: 0.28,
        fontFace: FONT_HEAD,
        fontSize: 12,
        bold: true,
        color: COLORS.navy,
      });
      s.addText(st.desc, {
        x: x + 0.16,
        y: 2.32,
        w: 2.54,
        h: 0.68,
        fontFace: FONT_BODY,
        fontSize: 9.5,
        color: COLORS.slate600,
      });
    });

    addCard(s, {
      x: 0.65,
      y: 3.34,
      w: 6.2,
      h: 3.45,
      tag: 'Structured Resolution Output',
      title: 'What Every Generated Resolution Plan Delivers',
      accent: COLORS.red,
      bullets: [
        'Action Classification: Reassign Slot, Coordinator Override, Stagger Arrival, Alternate Hub Reroute, or Notify & Monitor.',
        'Root-Cause Summary & Step-by-Step Execution Playbook tailored to the exact shipment, cargo, and warehouse.',
        'Rule Compliance Verification checklist confirming RULE001–RULE006 adherence plus Alternative Fallbacks.',
        'Editable Stakeholder Messages pre-drafted for Driver, Warehouse Dock Team, and Customer before dispatch.',
      ],
    });

    addCard(s, {
      x: 7.1,
      y: 3.34,
      w: 5.58,
      h: 3.45,
      tag: 'Production Resilience',
      title: 'Zero-Downtime Multi-Model Failover Architecture',
      accent: COLORS.emerald,
      bullets: [
        'Hedged failover across multiple Gemini & Gemma pools with separate 429 quota and 503 overload cooldown tracking.',
        'Flattened JSON response schema reduces upstream latency and prevents transient 503 timeouts.',
        '60-second server-side plan caching plus polite client auto-retry eliminates repetitive wait times.',
        'Optional Manager Constraints input (e.g., "protect 21:00 pickup cutoff") guides bespoke resolutions.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 7: CARRIER PORTAL
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '06 · Carrier Visibility',
      'Carrier Portal: Clear View of Loads, Pickup/Drop-Off Times & Delays',
      'Empowers partner carriers to monitor every assigned load, bay window, and exception without calling warehouse dispatch.',
      7,
      TOTAL
    );

    addCard(s, {
      x: 0.65,
      y: 1.65,
      w: 5.85,
      h: 2.48,
      tag: 'Multi-Carrier Selector',
      title: 'Dedicated Carrier Views Across the Network',
      accent: COLORS.blue,
      bullets: [
        'Switch seamlessly between All Carriers or specific partners: SetuHaul Fleet Pvt. Ltd. (CAR001), Aravalli Express Cargo (CAR002), Western Corridor ColdChain (CAR003), Rajputana Heavy Haulage (CAR004).',
        'Live Carrier KPI Strip: Total Loads, Active In-Transit, On-Time Rate, Delayed/Exceptions count, and Completed trips.',
      ],
    });

    addCard(s, {
      x: 6.83,
      y: 1.65,
      w: 5.85,
      h: 2.48,
      tag: 'Schedule Transparency',
      title: 'Exact Pickup Times, Drop-Off Windows & Bays',
      accent: COLORS.emerald,
      bullets: [
        'Shows origin-to-destination route, cargo class (Standard / Reefer / Heavy), assigned dock bay, and confirmed slot windows in IST.',
        'Tracks Original ETA vs. Revised ETA with exact delay delta (+min) and downstream pickup cutoff deadlines.',
      ],
    });

    addCard(s, {
      x: 0.65,
      y: 4.35,
      w: 12.03,
      h: 2.45,
      tag: 'Proactive Exception Management',
      title: 'Carrier Exceptions & Delay Watchlist with Direct Drill-Downs',
      accent: COLORS.amber,
      bullets: [
        'Automatically surfaces missed dock windows, bay breakdowns/maintenance impacts, active transit delays, and open escalations affecting that carrier.',
        'Filter loads by All, Delayed/Exceptions, Active/At Dock, or Completed, plus quick search by shipment ID, driver, or customer.',
        'One-click deep links open the relevant warehouse Dock Schedule or launch the Driver Voice Cab for rapid coordination.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 8: DRIVER VOICE CAB + STANDALONE DEMO
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '07 · Hands-Free Driver Experience',
      'Live Driver Voice Cab & Independent Standalone Demo Mode',
      'Two purpose-built versions: a Firestore-synced operational cab and a login-free Standalone Cab for separate live demonstrations.',
      8,
      TOTAL
    );

    addCard(s, {
      x: 0.65,
      y: 1.65,
      w: 5.85,
      h: 5.15,
      tag: 'Production Driver Cab (Authenticated)',
      title: 'Driver Voice Cab — Live Firestore Sync',
      accent: COLORS.blue,
      bullets: [
        'Push-to-Talk SpeechRecognition (en-IN) and spoken SpeechSynthesis voice readback keep eyes on the highway.',
        '6 large road-safe quick commands: Report 90m Delay, Check Open Docks, Confirm Pickup, Gate Check-In, Confirm Delivery, Emergency Escalate.',
        'One-tap slot confirmation buttons execute atomic Firestore version-locked bookings directly from chat suggestions.',
        'Direct Road Actions (Zero-LLM · Instant): Log +30m/+60m/+90m/+120m delays, find feasible open slots, update lifecycle, or escalate even during upstream AI spikes.',
        'Breakdown & Proof-of-Delivery photo uploads + live guardrail tool execution traces visible under every reply.',
      ],
    });

    addCard(s, {
      x: 6.83,
      y: 1.65,
      w: 5.85,
      h: 5.15,
      tag: 'Independent Presentation Version (No Sign-In)',
      title: 'Standalone Driver Voice Cab (?mode=driver-cab)',
      accent: COLORS.emerald,
      bullets: [
        '100% independent of the logged-in user: launch directly from the Sign-In screen or visit ?mode=driver-cab with zero Google/Firebase login required.',
        'Also accessible inside the Operations sidebar ("Standalone Cab Demo") with Fullscreen Demo and Copy Standalone Link buttons.',
        'Runs on an isolated local session (sessionStorage) — test real Gemini dispatch, guardrails, slot bookings, photo previews, delays, and escalations without altering live Operations Firestore data.',
        'Includes Shipment # / Driver / Carrier search picker, Live Cab Session Activity Log, Key Boundary Tests, and 1-click Reset Cab Demo.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 9: LIVE GPS FLEET, ORDERS & DRIVER RATINGS
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '08 · Fleet Telemetry & Performance',
      'Real-Time Google Maps GPS Fleet Tracking, Orders & Driver Ratings',
      'End-to-end visibility from highway corridor telemetry to weighted post-delivery performance scorecards.',
      9,
      TOTAL
    );

    addCard(s, {
      x: 0.65,
      y: 1.65,
      w: 5.85,
      h: 5.15,
      tag: 'Google Maps Platform',
      title: 'Live GPS Fleet Tracking & Telemetry Stream',
      accent: COLORS.blue,
      bullets: [
        'Interactive map plotting Jaipur DC, Manesar Hub, custom warehouses, and all active truck markers with status colors (Blue: On-Time, Green: At Gate/Unloading, Red: Delayed/Escalated).',
        'Start/Stop Live GPS Stream advances moving trucks smoothly along their NH-48 / regional corridors in Firestore every 5 seconds.',
        'Side Live Vehicle Telemetry roster with Shipment # & Carrier Name search, speed (km/h), IST ETA, and click-to-focus camera panning.',
        'Truck InfoWindows display driver, carrier, vehicle reg, bay, delay, coordinates, and a 1-click "Send Live ETA Alert to Customer" button.',
      ],
    });

    addCard(s, {
      x: 6.83,
      y: 1.65,
      w: 5.85,
      h: 5.15,
      tag: 'Dispatch Ledger & Quality',
      title: 'Orders Management & Weighted Driver Scorecards',
      accent: COLORS.navy,
      bullets: [
        'Dispatch new Inbound (TO Hub), Outbound (FROM Hub), or Hub → Hub Transfer orders with automatic driver assignment and push alerts.',
        'Full order ledger filterable by status and searchable by shipment #, carrier name, carrier ID, driver, customer, or cargo.',
        'Weighted Driver Performance Scorecards: 35% Delivery Timeliness · 25% Cargo & Dock Accuracy · 15% Voice/Chat Clarity · 25% Customer CSAT.',
        'Interactive Rate Trip modal saves evaluations to Firestore and updates fleet-wide satisfaction KPIs in real time.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 10: GUARDRAILS, FACILITY RULES & CONCURRENCY PROOF
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '09 · Governance & Safety Boundaries',
      'Strict Operational Guardrails, Facility Rules & Concurrency Proof',
      'AI handles unstructured driver language; deterministic code owns physical constraints; Firestore transactions own slot commits.',
      10,
      TOTAL
    );

    // Rules Table
    const ruleRows: PptxGenJS.TableRow[] = [
      [
        { text: 'Rule', options: { bold: true, color: COLORS.white, fill: { color: COLORS.navy } } },
        { text: 'Scope', options: { bold: true, color: COLORS.white, fill: { color: COLORS.navy } } },
        { text: 'Enforcement & Operational Constraint', options: { bold: true, color: COLORS.white, fill: { color: COLORS.navy } } },
      ],
      [
        { text: 'RULE001', options: { bold: true, fontFace: FONT_MONO, color: COLORS.navy } },
        { text: 'HARD · ALL', options: { bold: true, color: COLORS.red } },
        { text: 'Strict dock-type matching: Reefer → D5/M2, Heavy (>24T) → D6/M3, Standard → Standard bays.' },
      ],
      [
        { text: 'RULE002', options: { bold: true, fontFace: FONT_MONO, color: COLORS.navy } },
        { text: 'HARD · ALL', options: { bold: true, color: COLORS.red } },
        { text: 'Gate check-in buffer: ETA ≥10m before slot start; >20m late forfeits automatic check-in.' },
      ],
      [
        { text: 'RULE003', options: { bold: true, fontFace: FONT_MONO, color: COLORS.navy } },
        { text: 'HARD · FAC001', options: { bold: true, color: COLORS.red } },
        { text: 'Operating window cut-off: Jaipur DC closes 22:00 IST; unloading past 22:00 requires Ops approval.' },
      ],
      [
        { text: 'RULE004', options: { bold: true, fontFace: FONT_MONO, color: COLORS.navy } },
        { text: 'HARD · ALL', options: { bold: true, color: COLORS.red } },
        { text: 'Single-slot atomic concurrency lock: max 1 active booking per slot; holds expire after 8 min.' },
      ],
      [
        { text: 'RULE005', options: { bold: true, fontFace: FONT_MONO, color: COLORS.navy } },
        { text: 'HARD · Reefer', options: { bold: true, color: COLORS.red } },
        { text: 'Reefer bay D5 compressor maintenance 18:00–22:00 IST: zero reefer unloads; auto-escalate.' },
      ],
      [
        { text: 'RULE006', options: { bold: true, fontFace: FONT_MONO, color: COLORS.navy } },
        { text: 'SOFT · FAC002', options: { bold: true, color: COLORS.amber } },
        { text: 'Manesar anti-bunching cap: max 2 trucks arriving within the same 30-minute gate wave.' },
      ],
    ];

    s.addTable(ruleRows, {
      x: 0.65,
      y: 1.62,
      w: 12.03,
      colW: [1.3, 1.85, 8.88],
      fontFace: FONT_BODY,
      fontSize: 10.2,
      color: COLORS.slate800,
      border: { type: 'solid', color: COLORS.slate200, pt: 0.75 },
      fill: { color: COLORS.white },
      rowH: 0.42,
      valign: 'middle',
    });

    addCard(s, {
      x: 0.65,
      y: 4.85,
      w: 5.85,
      h: 1.98,
      tag: '4-Domain Operational Guardrail',
      title: 'Deterministic Pre-Check + Output Verification',
      accent: COLORS.red,
      bullets: [
        'Strictly limits AI responses to: (1) Warehouses & Docks, (2) Inventory & Cargo, (3) Shipments & Scheduling, and (4) Drivers & Fleet.',
        'Blocks off-topic queries and prompt-injection attempts deterministically before reaching the LLM.',
      ],
    });

    addCard(s, {
      x: 6.83,
      y: 4.85,
      w: 5.85,
      h: 1.98,
      tag: 'Concurrency & FDE Lab',
      title: 'Live 10-Driver Stress Test & Ladder of Situations',
      accent: COLORS.emerald,
      bullets: [
        'Fires 10 concurrent Firestore booking transactions at one slot — proving exactly 1 winner and 9 safe rejections (0 double bookings).',
        'Interactive Levels 1–6 scenario launcher, 7-point checklist, Decision Register (1–13), and Snapshot Data Audit proofs.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 11: TECHNICAL ARCHITECTURE & SECURITY
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '10 · Technical Architecture & Security',
      'Full-Stack React, Express, Gemini Failover & Hardened Firestore',
      'Production-grade architecture balancing real-time responsiveness, strict RBAC security, and resilient AI orchestration.',
      11,
      TOTAL
    );

    addCard(s, {
      x: 0.65,
      y: 1.65,
      w: 3.8,
      h: 5.15,
      tag: 'Frontend SPA',
      title: 'React 19 · TypeScript · Tailwind',
      accent: COLORS.blue,
      bullets: [
        'Vite SPA served via Express middleware on port 3000 with clean single-elevation dashboard styling.',
        'Real-time Firestore onSnapshot listeners keep Operations, Dock Gantt, Carrier Portal, and GPS Map synchronized live.',
        'Browser Web Speech API (SpeechRecognition & SpeechSynthesis) powers hands-free driver voice commands.',
        '@vis.gl/react-google-maps renders AdvancedMarkers and live telemetry InfoWindows.',
        'Standalone ?mode=driver-cab bypasses AuthGate safely using isolated local session state.',
      ],
    });

    addCard(s, {
      x: 4.76,
      y: 1.65,
      w: 3.8,
      h: 5.15,
      tag: 'Backend Server & AI Layer',
      title: 'Express API + Gemini Orchestration',
      accent: COLORS.amber,
      bullets: [
        'POST /api/driver-chat: Pre-computes deterministic feasibility & domain guardrails, then invokes Gemini structured JSON output.',
        'POST /api/resolve-exception: Generates grounded root-cause, playbook, verified slots, and 3 stakeholder alerts with 60s cache.',
        'Multi-pool failover (Gemini 3.5 / 3.6 / 4-Hydrogen / Gemma 4) with separate 429 & 503 cooldown windows inside a 28s budget.',
        'Server-side GEMINI_API_KEY never exposed to browser clients.',
      ],
    });

    addCard(s, {
      x: 8.87,
      y: 1.65,
      w: 3.81,
      h: 5.15,
      tag: 'Data & Security',
      title: 'Firebase Auth & Hardened Firestore',
      accent: COLORS.emerald,
      bullets: [
        'Verified Google Sign-In isolates Operations Coordinator (admin) privileges from Driver accounts.',
        'Eight-Pillar firestore.rules: Default-deny safety net, strict field allowlists, immutable audit fields, and split user PII.',
        'Atomic transactions with monotonic slot version checks prevent double-booking under concurrency.',
        '10 collections: facilities, docks, appointment_slots, shipments, appointments, chat_threads, escalations, notifications, driver_ratings, users.',
      ],
    });
  }

  // =========================================================================
  // SLIDE 12: LIVE DEMO WALKTHROUGH
  // =========================================================================
  {
    const s = pptx.addSlide();
    addHeader(
      s,
      '11 · Presenter Walkthrough',
      '5-Minute Live Demonstration Script',
      'A crisp end-to-end flow to showcase SetuHaul Logistics to operations leaders, carriers, and technical reviewers.',
      12,
      TOTAL
    );

    const demoSteps = [
      {
        num: 'STEP 1',
        title: 'Operations Control & Search',
        body: 'Open Operations Overview, search "SHP1015" or "Western Corridor ColdChain" to filter shipments & escalations instantly, then trigger 1-Click Schedule All (To & From).',
        accent: COLORS.blue,
      },
      {
        num: 'STEP 2',
        title: 'Flexible Dock Schedule Moves',
        body: 'Switch to Dock Schedule, drag a booked slot onto a green Open compatible bay (or click Edit Timing on any Pickup/Drop-Off row) to demonstrate real-time flexibility.',
        accent: COLORS.emerald,
      },
      {
        num: 'STEP 3',
        title: 'AI Exception Resolution',
        body: 'Open Exception Resolution, pick a missed slot or SHP1015 escalation, click Generate Resolution Plan, review verified open bays & playbook, and apply with stakeholder alerts.',
        accent: COLORS.red,
      },
      {
        num: 'STEP 4',
        title: 'Carrier Portal & Live GPS',
        body: 'Inspect a carrier’s loads, pickup/drop-off windows, and delay watchlist in Carrier Portal; then start the Live GPS Stream on the Google Maps Fleet view.',
        accent: COLORS.navy,
      },
      {
        num: 'STEP 5',
        title: 'Standalone Driver Voice Cab (?mode=driver-cab)',
        body: 'Open Standalone Cab Demo in Fullscreen (or copy the link into an incognito window — zero sign-in). Test voice/chat delay reporting, Off-Topic Guardrail block, SHP1015 RULE005 escalation, and 1-click Reset.',
        accent: COLORS.amber,
      },
      {
        num: 'STEP 6',
        title: '10-Driver Concurrency Proof',
        body: 'Visit Concurrency & FDE Lab and click Run Live 10-Driver Concurrency Test to prove Firestore atomic locking guarantees 1 winner, 9 safe rejections, and 0 double-bookings.',
        accent: COLORS.blue,
      },
    ];

    demoSteps.forEach((d, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      addCard(s, {
        x: 0.65 + col * 6.18,
        y: 1.62 + row * 1.78,
        w: 5.85,
        h: 1.62,
        tag: d.num,
        title: d.title,
        body: d.body,
        accent: d.accent,
      });
    });
  }

  const outPaths = [
    path.resolve(process.cwd(), 'docs/SetuHaul_Logistics_Presentation.pptx'),
    path.resolve(process.cwd(), 'public/SetuHaul_Logistics_Presentation.pptx'),
  ];

  for (const outPath of outPaths) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    await pptx.writeFile({ fileName: outPath });
    console.log(`Generated PPTX: ${outPath}`);
  }
}

generate().catch((err) => {
  console.error('Failed to generate PPTX:', err);
  process.exit(1);
});
