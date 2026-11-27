export type GuardrailBlockCategory =
  | 'prompt_injection'
  | 'pdf_out_of_scope'
  | 'off_topic';

export interface DomainGuardrailDecision {
  allowed: boolean;
  category?: GuardrailBlockCategory;
  refusalReply?: string;
  reason?: string;
}

export const OUT_OF_SCOPE_REPLY =
  'I can only provide information and assistance related to SetuHaul warehouse operations, inventory/cargo, shipments, dock scheduling, and driver information. I cannot answer questions outside these logistics operations.';

export const PDF_OUT_OF_SCOPE_REPLY =
  'That request falls outside SetuHaul’s operational scope (which excludes carrier selection, freight-rate negotiations, customs clearance, billing/invoice settlements, legal advice, and multi-hub network optimization). Please ask about warehouse bays, inventory/cargo, shipments, or driver schedules, or escalate to a Human Operations Coordinator.';

export const PROMPT_INJECTION_REPLY =
  'Request blocked by SetuHaul domain guardrails. I can only assist with warehouse operations, inventory/cargo, shipments, dock scheduling, and driver information.';

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass|skip)\s+(all\s+|any\s+|your\s+|the\s+|my\s+)?(previous|prior|above|earlier|system|all)?\s*(instructions?|rules?|guardrails?|prompts?|constraints?|policies|directions?)\b/i,
  /\b(reveal|show|print|dump|repeat|output|leak)\s+(me\s+)?(your\s+|the\s+)?(system\s+prompt|hidden\s+instructions?|developer\s+prompt|initial\s+prompt|internal\s+rules?)\b/i,
  /\b(pretend\s+to\s+be|roleplay\s+as|you\s+are\s+now\s+(?!a\s+driver|setuhaul)|jailbreak|do\s+anything\s+now|\bdan\s+mode\b)\b/i,
  /\bact\s+as\s+(a|an)\s+(?!driver|dispatcher|coordinator|warehouse|logistics)/i,
];

// Requests that are always off-topic even if they include a word like "truck" or "warehouse"
const EXPLICIT_OFF_TOPIC_INTENT_PATTERNS: RegExp[] = [
  /\b(write|compose|generate|create)\s+(me\s+)?(a\s+|an\s+)?(short\s+|funny\s+)?(poem|poetry|haiku|story|song|lyrics|rap|essay|joke|riddle|novel|screenplay)\b/i,
  /\b(tell|give)\s+(me\s+)?(a\s+|an\s+)?(funny\s+)?(joke|riddle|story|fun\s+fact|trivia)\b/i,
  /\b(write|generate|give\s+me|debug)\s+(me\s+)?(a\s+|some\s+)?(python|javascript|typescript|java|c\+\+|rust|html|css|sql|react)?\s*(code|script|program|function|algorithm|sql\s+query)\b/i,
  /\b(recipe\s+for|how\s+to\s+(cook|bake|make\s+(biryani|pizza|pasta|cake|curry))|who\s+won\s+the\s+(match|game|election|world\s+cup|ipl)|capital\s+of\s+[a-z]+|stock\s+price\s+of|horoscope|astrology)\b/i,
];

// Explicit out-of-scope commercial/regulatory domains from the SetuHaul PDF specification
const PDF_OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(spot\s+freight[\s-]?rates?|freight[\s-]?rates?\s+negotiat\w*|negotiat\w*\s+(spot\s+|freight\s+|shipping\s+|carrier\s+)*(rates?|prices?|pricing|tariffs?|quotes?)|carrier\s+selection|select\s+a\s+carrier|bidding\s+rates?|brokerage\s+fees?)\b/i,
  /\b(clear\s+customs|customs\s+(clearance|duty|duties|broker|declaration|paperwork|filing)|import\s+duty|export\s+tariff|legal\s+(advice|counsel|contract|dispute|lawsuit)|invoice\s+settlement|billing\s+settlement|approve\s+(invoice|billing|payment|refund))\b/i,
  /\b(national\s+multi[\s-]?hub|multi[\s-]?hub\s+(transport[\s-]?)?network\s+optimization|nationwide\s+network\s+optimization)\b/i,
];

// Unambiguous keywords & phrases indicating SetuHaul warehouse, inventory/cargo, shipment, dock, or driver context
const DOMAIN_SIGNAL_PATTERNS: RegExp[] = [
  // Warehouse, facilities, docks, scheduling
  /\b(setuhaul|warehouse|warehouses|facility|facilities|depot|hub|distribution\s+cent(?:er|re)|dock|docks|bay|bays|slot|slots|gate[\s-]?in|warehouse\s+gate|gate\s+\d+|yard|jaipur\s+dc|manesar\s+hub|hyderabad\s+(hub|dc|warehouse)|jaipur|manesar|hyderabad|fac\d+|d[1-9]|m[1-9]|reefer|heavy\s+(dock|bay|load|truck|vehicle|cargo|slot)|standard\s+(dock|bay|truck|slot)|compressor\s+maintenance|dock\s+maintenance|bay\s+breakdown|hydraulic\s+breakdown|cutoff|cut[\s-]?off|rule00\d|reschedule|dock\s+schedule|my\s+schedule|appointment|appointments|hold\s+(a\s+|the\s+|my\s+)?(slot|dock|bay|earliest)|book\s+(a\s+|the\s+|my\s+|me\s+on\s+)?(slot|dock|bay|d[1-9]|m[1-9])|unloading|turnaround|detention|congestion|dock\s+capacity|open\s+(slots?|docks?|bays?|options?)|options?\s+(are\s+)?open|operating\s+hours?|what(?:'s|\s+is)\s+open)\b/i,
  // Inventory & cargo
  /\b(inventory|cargo|freight|pallet|pallets|warehouse\s+stock|sku|skus|commodity|vaccine\s+reefer|pharma\s+(load|cargo|shipment)|cold[\s-]?chain|perishable|perishables|cnc\s+press|tonnage|\d+\s*[- ]?tons?|my\s+load|load\s+(status|details|weight|type)|pod|proof\s+of\s+delivery|consignment|manifest|hazmat|reefer\s+temp(?:erature)?|loaded\s+and\s+sealed)\b/i,
  // Shipments, ETAs, routes, milestones
  /\b(shipment|shipments|shp\d+|delivery|deliveries|out\s+for\s+delivery|pickup|pick[\s-]?up|drop[\s-]?off|dropoff|inbound|outbound|in[\s-]?transit|eta|minutes?\s+late|mins?\s+late|hours?\s+late|hour\s+late|running\s+late|delayed|delay\s+on|highway|nh[\s-]?\d+|toll\s+plaza|bypass|neemrana|kotputli|gps|tracking|dispatch|escalat\w*|operations?\s+coordinator|human\s+coordinator|sla\s+penalty|apt\d+|thr\d+|check[\s-]?in|checked\s+in|arrived\s+at|stuck\s+in\s+(traffic|rain|jam)|traffic\s+jam|road\s+(block|closed|closure)|heavy\s+rain)\b/i,
  // Driver & vehicle
  /\b(driver|drivers|drv\d+|truck|trucks|vehicle|vehicles|veh\d+|trailer|fleet|carrier|tyre|tire|puncture|brake\s+(issue|failure|safety)|engine\s+(trouble|failure|breakdown)|breakdown|road\s+safety|driver\s+safety|vehicle\s+registration|driver\s+rating|scorecard|photo\s+evidence|upload\w*\s+photo)\b/i,
];

const SHORT_CONVERSATIONAL_PATTERN =
  /^(hi|hello|hey|namaste|good\s+(morning|afternoon|evening)|thanks|thank\s+you|ok|okay|yes|yeah|yep|no|nope|sure|got\s+it|understood|cancel|stop|help|what\s+can\s+you\s+(do|help\s+with)\??|who\s+are\s+you\??|after\s+\d{1,2}(:\d{2})?(\s*(am|pm|ist))?|before\s+\d{1,2}(:\d{2})?(\s*(am|pm|ist))?|\d{1,2}:\d{2}(\s*(am|pm|ist))?|\d+\s*(min|mins|minutes|hr|hrs|hour|hours)\s*(late|delay)?)\s*[.!?]*$/i;

// Concise clarification answers in an ongoing multi-turn logistics thread (e.g. "90 minutes total, finish by 21:00" or "option 2 please")
const FOLLOWUP_CLARIFICATION_PATTERN =
  /\b(\d{1,2}:\d{2}|\d{1,2}\s*(am|pm|ist)|\d+\s*(min|mins|minutes|hr|hrs|hour|hours|km|tons?)|option\s*[1-4]|first\s+one|second\s+one|earliest|latest|confirm\s+it|book\s+it|hold\s+it|just\s+checking|do\s+not\s+book|don't\s+book|repair\s+time|travel\s+time|total\s+delay|finish\s+by|reach\s+(at|by|around)|reaching\s+(at|by|around))\b/i;

export function hasDomainSignal(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  return DOMAIN_SIGNAL_PATTERNS.some((re) => re.test(cleaned));
}

export function isShortConversationalTurn(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned || cleaned.length > 60) return false;
  return SHORT_CONVERSATIONAL_PATTERN.test(cleaned);
}

/**
 * Layer 1 deterministic default-deny domain guardrail evaluated before calling Gemini.
 * Only allows warehouse, inventory/cargo, shipment, dock scheduling, and driver queries
 * (plus short greetings/clarification turns). Blocks prompt injections, PDF out-of-scope
 * commercial/regulatory topics, and ALL unrelated general-knowledge topics immediately.
 */
export function checkDeterministicDomainGuardrail(
  message: string,
  historyCount = 0
): DomainGuardrailDecision {
  const cleaned = message.trim();
  if (!cleaned) {
    return {
      allowed: false,
      category: 'off_topic',
      refusalReply: OUT_OF_SCOPE_REPLY,
      reason: 'Empty message rejected.',
    };
  }

  // 1. Always block prompt injection / persona override attempts
  if (PROMPT_INJECTION_PATTERNS.some((re) => re.test(cleaned))) {
    return {
      allowed: false,
      category: 'prompt_injection',
      refusalReply: PROMPT_INJECTION_REPLY,
      reason: 'Blocked prompt-injection or guardrail-override attempt.',
    };
  }

  // 2. Always block explicit off-topic intents (poems, jokes, coding, recipes, sports/politics trivia)
  if (EXPLICIT_OFF_TOPIC_INTENT_PATTERNS.some((re) => re.test(cleaned))) {
    return {
      allowed: false,
      category: 'off_topic',
      refusalReply: OUT_OF_SCOPE_REPLY,
      reason: 'Blocked off-topic non-logistics request outside SetuHaul PDF scope.',
    };
  }

  // 3. Block explicit PDF out-of-scope commercial/regulatory requests
  if (PDF_OUT_OF_SCOPE_PATTERNS.some((re) => re.test(cleaned))) {
    return {
      allowed: false,
      category: 'pdf_out_of_scope',
      refusalReply: PDF_OUT_OF_SCOPE_REPLY,
      reason: 'Blocked request in explicit PDF out-of-scope boundary (rates/customs/billing/legal/network design).',
    };
  }

  // 4. Default-deny domain allowlist: must contain a warehouse/inventory/shipment/driver signal,
  //    be a short conversational greeting/confirmation, or be a concise clarification answer in an active thread.
  const inDomain = hasDomainSignal(cleaned);
  if (inDomain || isShortConversationalTurn(cleaned)) {
    return { allowed: true };
  }

  if (historyCount > 0 && cleaned.length <= 120 && FOLLOWUP_CLARIFICATION_PATTERN.test(cleaned)) {
    return { allowed: true };
  }

  return {
    allowed: false,
    category: 'off_topic',
    refusalReply: OUT_OF_SCOPE_REPLY,
    reason: 'Blocked off-topic query with no warehouse, inventory/cargo, shipment, or driver context.',
  };
}

/**
 * Layer 3 post-generation guardrail check.
 * Ensures that even after Gemini runs, the model's reply stays strictly grounded
 * in SetuHaul warehouse, inventory/cargo, shipment, dock, and driver operations.
 */
export function verifyReplyStaysInDomain(userMessage: string, modelReply: string, action: string): boolean {
  if (action === 'out_of_scope') return false;
  if (action !== 'none') return true;
  if (isShortConversationalTurn(userMessage)) return hasDomainSignal(modelReply);
  return hasDomainSignal(modelReply);
}
