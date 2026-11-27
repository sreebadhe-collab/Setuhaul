export type DockType = 'Standard' | 'Reefer' | 'Heavy';

export type DockStatus = 'active' | 'reduced_capacity' | 'breakdown' | 'maintenance';

export type SlotStatus =
  | 'open'
  | 'held'
  | 'confirmed'
  | 'in_progress'
  | 'completed'
  | 'blocked'
  | 'maintenance'
  | 'breakdown'
  | 'reduced_capacity'
  | 'no_show';

export type OperationDirection = 'inbound' | 'outbound' | 'transfer';

export type PriorityCode = 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW';

export type EtaSource =
  | 'plan'
  | 'driver_declaration'
  | 'gps_telemetry'
  | 'warehouse_estimate'
  | 'ops_override';

export type EtaConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export type ShipmentStatus =
  | 'planned'
  | 'in_transit'
  | 'delayed'
  | 'out_for_delivery'
  | 'at_gate'
  | 'unloading'
  | 'completed'
  | 'escalated'
  | 'no_show'
  | 'cancelled';

export type AppointmentStatus =
  | 'held'
  | 'pending_confirmation'
  | 'confirmed'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export type EscalationReason =
  | 'no_feasible_slot'
  | 'driver_safety'
  | 'penalty_or_commitment'
  | 'contradictory_data'
  | 'regulated_or_hazmat'
  | 'manual_request';

export type NotificationAudience = 'driver' | 'customer' | 'warehouse' | 'admin';

export type NotificationCategory =
  | 'new_assignment'
  | 'schedule_change'
  | 'out_for_delivery'
  | 'delay_alert'
  | 'dock_congestion'
  | 'escalation';

export interface Carrier {
  carrier_id: string;
  carrier_name: string;
  active_flag: boolean;
}

export interface Driver {
  driver_id: string;
  carrier_id: string;
  driver_name: string;
  phone: string;
  driver_status: 'active' | 'on_trip' | 'delayed' | 'off_duty';
}

export interface Vehicle {
  vehicle_id: string;
  carrier_id: string;
  vehicle_type_code: string;
  registration_number: string;
  max_weight_tons: number;
  is_reefer: boolean;
}

export interface Facility {
  facility_id: string;
  facility_name: string;
  city: string;
  open_time: string;
  close_time: string;
  lat: number;
  lng: number;
  timezone: string;
}

export interface Dock {
  dock_id: string;
  facility_id: string;
  dock_code: string;
  dock_type: DockType;
  dock_status: DockStatus;
  max_weight_tons: number;
}

export interface FacilityRule {
  rule_id: string;
  facility_id: string;
  title: string;
  dock_type: DockType | 'ALL';
  rule_summary: string;
  enforcement: 'HARD' | 'SOFT';
}

export interface DockStatusEvent {
  event_id: string;
  facility_id: string;
  dock_id: string;
  dock_code: string;
  event_type: 'breakdown' | 'maintenance' | 'reduced_capacity';
  start_ts: string;
  end_ts: string;
  note: string;
}

export interface AppointmentSlot {
  slot_id: string;
  facility_id: string;
  dock_id: string;
  dock_code: string;
  dock_type: DockType;
  slot_start_ts: string;
  slot_end_ts: string;
  slot_status: SlotStatus;
  active_appointment_id?: string;
  active_shipment_id?: string;
  active_operation_direction?: OperationDirection | '';
  held_by_driver_id?: string;
  hold_expires_ts?: string;
  event_note?: string;
  history_shipment_id?: string;
  version: number;
}

export interface Shipment {
  shipment_id: string;
  carrier_id: string;
  carrier_name?: string;
  driver_id: string;
  driver_name: string;
  driver_uid?: string;
  vehicle_id: string;
  registration_number?: string;
  vehicle_type_code?: string;
  operation_direction?: OperationDirection;
  origin_city?: string;
  origin_facility_id?: string;
  destination_facility_id: string;
  destination_city?: string;
  customer_name?: string;
  cargo_type?: string;
  required_dock_type: DockType;
  priority_code: PriorityCode;
  original_eta_ts: string;
  latest_eta_ts: string;
  eta_source?: EtaSource;
  eta_confidence?: EtaConfidence;
  current_status: ShipmentStatus;
  current_appointment_id?: string;
  current_slot_id?: string;
  current_dock_code?: string;
  outbound_appointment_id?: string;
  outbound_slot_id?: string;
  outbound_dock_code?: string;
  next_pickup_deadline_ts?: string;
  unload_duration_min?: number;
  gate_in_ts?: string;
  dock_in_ts?: string;
  unload_complete_ts?: string;
  gps_lat: number;
  gps_lng: number;
  gps_speed_kmh?: number;
  gps_corridor?: string;
  delay_minutes?: number;
}

export interface Appointment {
  appointment_id: string;
  shipment_id: string;
  slot_id: string;
  facility_id: string;
  dock_code: string;
  slot_start_ts: string;
  slot_end_ts: string;
  replaced_appointment_id?: string;
  appointment_status: AppointmentStatus;
  is_current: boolean;
  booked_by_uid?: string;
}

export interface ChatThread {
  thread_id: string;
  driver_id: string;
  driver_name?: string;
  shipment_id: string;
  owner_uid: string;
  thread_status: 'open' | 'awaiting_driver' | 'resolved' | 'escalated';
  thread_intent: string;
  last_message?: string;
}

export interface ChatMessage {
  chat_message_id: string;
  thread_id: string;
  sender_type: 'driver' | 'agent' | 'coordinator' | 'system';
  sender_uid?: string;
  thread_owner_uid: string;
  body: string;
  attachment_url?: string;
  is_duplicate: boolean;
  createdAt?: unknown;
}

export interface EscalationRecord {
  escalation_id: string;
  shipment_id: string;
  driver_id: string;
  thread_id?: string;
  trigger_reason: EscalationReason;
  severity: 'HIGH' | 'CRITICAL' | 'MEDIUM';
  summary: string;
  recommended_action?: string;
  status: 'open' | 'in_review' | 'resolved';
  resolution_note?: string;
  created_by_uid: string;
  createdAt?: unknown;
}

export interface PushNotification {
  notification_id: string;
  audience: NotificationAudience;
  recipient_id: string;
  shipment_id?: string;
  category: NotificationCategory;
  title: string;
  message: string;
  is_read: boolean;
  created_by_uid: string;
  createdAt?: unknown;
}

export interface DriverRating {
  rating_id: string;
  shipment_id: string;
  driver_id: string;
  driver_name: string;
  customer_name?: string;
  timeliness_score: number;
  accuracy_score: number;
  communication_score: number;
  customer_satisfaction: number;
  overall_score: number;
  comment?: string;
  rated_by_uid: string;
  createdAt?: unknown;
}

export interface OperationalMessage {
  message_id: string;
  facility_id: string;
  shipment_id?: string;
  sender_role: string;
  body: string;
  timestamp: string;
}

export interface FacilityContact {
  contact_id: string;
  facility_id: string;
  name: string;
  role: string;
  shift: string;
}

export interface FeasibleSlotOption {
  slot: AppointmentSlot;
  score: number;
  wait_minutes: number;
  reason: string;
  warnings: string[];
}

export interface RescheduleProposalItem {
  shipment_id: string;
  driver_name: string;
  priority_code: PriorityCode;
  operation_direction: OperationDirection;
  leg: 'inbound' | 'outbound';
  facility_id: string;
  facility_name?: string;
  locked: boolean;
  lock_reason?: string;
  previous_slot_label: string;
  proposed_slot_id: string;
  proposed_slot_label: string;
  wait_before_min: number;
  wait_after_min: number;
  action: 'keep_fixed' | 'keep_unchanged' | 'reassigned' | 'escalate';
}

export interface FacilityReschedulePlan {
  facility_id: string;
  facility_name?: string;
  objective: string;
  congestion_detected: string[];
  total_wait_before_min: number;
  total_wait_after_min: number;
  wait_saved_min: number;
  schedule_changes: number;
  items: RescheduleProposalItem[];
}

export interface OneClickScheduleSummary {
  scope: string;
  facilitiesProcessed: number;
  inboundScheduled: number;
  outboundScheduled: number;
  unchangedCount: number;
  lockedCount: number;
  escalatedCount: number;
  waitSavedMin: number;
  details: Array<{
    shipment_id: string;
    driver_name: string;
    facility_id: string;
    facility_name: string;
    leg: 'inbound' | 'outbound';
    direction: OperationDirection;
    slot_label: string;
    action: 'scheduled' | 'unchanged' | 'locked' | 'escalated';
  }>;
}

export interface AgentToolTrace {
  toolName: string;
  args: Record<string, unknown>;
  resultSummary: string;
  guardrailNote: string;
}

export interface DriverChatResponse {
  reply: string;
  toolTraces: AgentToolTrace[];
  suggestedSlots?: FeasibleSlotOption[];
  escalationCreated?: {
    trigger_reason: EscalationReason;
    severity: 'HIGH' | 'CRITICAL' | 'MEDIUM';
    summary: string;
    recommended_action: string;
  };
  bookingAction?: {
    type: 'hold' | 'confirm' | 'pickup' | 'delivery' | 'gate_in';
    slot_id?: string;
    shipment_id: string;
    new_eta_ts?: string;
    delay_minutes?: number;
  };
}

export interface ExceptionResolutionAlternative {
  option_title: string;
  slot_id?: string;
  tradeoff: string;
}

export interface ExceptionResolutionPlan {
  root_cause: string;
  recommended_strategy: string;
  action_type:
    | 'reassign_slot'
    | 'coordinator_override'
    | 'stagger_arrival'
    | 'notify_and_monitor'
    | 'reroute_facility';
  recommended_slot_id?: string;
  recommended_slot?: AppointmentSlot;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  estimated_wait_reduction_min: number;
  step_by_step_plan: string[];
  stakeholder_comms: {
    driver_message: string;
    warehouse_message: string;
    customer_message: string;
  };
  rule_compliance_notes: string[];
  alternative_options: ExceptionResolutionAlternative[];
  verified_feasible_slots: FeasibleSlotOption[];
  model_used: string;
  generated_at_iso: string;
}

