# SetuHaul Logistics — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Any unmatched path is strictly denied (`allow read, write: if false`).
2. **Verified Identity**: All mutations require an authenticated, email-verified user (`request.auth.token.email_verified == true`).
3. **Zero Privilege Escalation**: Users cannot self-assign `coordinator` or write to `/admins/{uid}`. Only bootstrapped admin (`sreedhar.badhe@gmail.com`) or existing admins can manage admin records.
4. **PII Isolation**: User email and phone are stored in `/users/{uid}/private/{docId}` and readable/writable only by `uid` or an admin.
5. **Single Active Slot Integrity**: An `appointment_slot` update by a driver can only transition `open -> held` or `held -> confirmed` (with monotonic `version == existing().version + 1` and explicit `affectedKeys().hasOnly(...)`). Already confirmed/blocked/maintenance/breakdown slots cannot be overwritten by non-admins.
6. **Terminal State Locking**: Once an appointment reaches `completed` or `cancelled`, or an escalation reaches `resolved`, non-admins cannot mutate it.
7. **Master Gate Sync**: Writing to `/chat_threads/{threadId}/messages/{messageId}` requires `exists(/databases/$(database)/documents/chat_threads/$(threadId))` and verifies ownership or admin privileges.
8. **Temporal Integrity & Size Bounds**: Every `createdAt` and `updatedAt` must equal `request.time`; `createdAt` is immutable on update; every string field has explicit `.size()` bounds; every document ID matches `^[a-zA-Z0-9_\-]+$` (<= 128 chars).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Admin Spoof**: Sign in with matching admin email where `email_verified: false` -> `PERMISSION_DENIED`.
2. **Self-Assigned Admin Write**: Non-admin writes `/admins/{uid}` -> `PERMISSION_DENIED`.
3. **Role Escalation Update**: Driver updates `/users/{uid}` changing `role` from `"driver"` to `"coordinator"` -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field Injection**: Driver creates `/escalations/ESC999` with extra field `isApproved: true` -> `PERMISSION_DENIED`.
5. **PII Cross-Read**: Authenticated User B attempts `get` on `/users/userA/private/info` -> `PERMISSION_DENIED`.
6. **Slot Double-Book Hijack**: Driver B attempts to update `/appointment_slots/SLT_JPR_D2_1800` when `slot_status == "confirmed"` -> `PERMISSION_DENIED`.
7. **Slot Version Replay**: Driver attempts to update slot without incrementing `version` (`version: existing.version`) -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Creating a document with a 500-character or special-char document ID `../../admin` -> `PERMISSION_DENIED`.
9. **Resource Exhaustion (1MB String)**: Sending a 5000-character chat message `body` exceeding 2000-char limit -> `PERMISSION_DENIED`.
10. **Client Timestamp Spoofing**: Creating a rating with backdated `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
11. **Terminal Escalation Re-open**: Non-admin attempts to update an escalation whose `status == "resolved"` -> `PERMISSION_DENIED`.
12. **Orphaned Chat Message**: Writing to `/chat_threads/NON_EXISTENT/messages/MSG1` when parent thread does not exist -> `PERMISSION_DENIED`.
