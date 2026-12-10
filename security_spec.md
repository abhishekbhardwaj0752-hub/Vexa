# Jarvis Firestore Security Specification

## 1. Data Invariants

1. **Strict Single-Owner Isolation**: Every user profile (`/users/{userId}`), synced file (`/users/{userId}/files/{fileId}`), comment (`/users/{userId}/files/{fileId}/comments/{commentId}`), and daily task (`/users/{userId}/tasks/{taskId}`) belongs exclusively to `userId`. Cross-user read or write access is denied at all paths.
2. **Verified Identity Mandate**: All read/write operations require an authenticated user whose identity is verified via either `request.auth.token.email_verified == true` (Google/Gmail or verified Email/Password) or Firebase Phone OTP (`request.auth.token.phone_number is string && request.auth.token.phone_number.size() >= 7`). Unverified email-only accounts are denied.
3. **Master Gate Parent Integrity**: A comment under `/users/{userId}/files/{fileId}/comments/{commentId}` cannot be created unless the parent `/users/{userId}/files/{fileId}` document exists and its `ownerId` matches `request.auth.uid`.
4. **Strict Schema & No Shadow Fields**: Every `create` enforces both `hasAll(...)` and `hasOnly(...)`. Every `update` invokes the full `isValid[Entity](incoming())` helper first and constrains mutated keys via `affectedKeys().hasOnly(...)`.
5. **Temporal & Identity Immutability**: `createdAt` must equal `request.time` on create and remain immutable on update. `updatedAt` must equal `request.time` on create and update. `ownerId`, `uid`, `fileId`, `commentId`, and `taskId` are immutable after creation.
6. **Path & Volumetric Hardening**: All document IDs (`userId`, `fileId`, `commentId`, `taskId`) must match `^[a-zA-Z0-9_\-]+$` and stay `<= 128` characters. Every string has an explicit `.size()` bound and `tags` is bounded to `<= 20` entries.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Malicious Payload / Condition | Expected Result |
|---|---------------|-------------|-------------------------------|-----------------|
| 1 | Unauthenticated Read | `/users/u1/files/JRV-1001` | `auth = null` | `PERMISSION_DENIED` |
| 2 | Cross-User PII Read | `/users/victimUid` | `auth.uid = "attackerUid"` | `PERMISSION_DENIED` |
| 3 | Unverified Email Write | `/users/u1/tasks/TSK-1` | `email_verified = false` | `PERMISSION_DENIED` |
| 4 | Identity Spoofing | `/users/u1/files/JRV-1001` | `ownerId: "victimUid"` | `PERMISSION_DENIED` |
| 5 | Shadow Field Injection | `/users/u1/files/JRV-1001` | Extra field `isAdmin: true` | `PERMISSION_DENIED` |
| 6 | Client Timestamp Forgery | `/users/u1/tasks/TSK-1` | `createdAt: "2020-01-01T00:00:00Z"` | `PERMISSION_DENIED` |
| 7 | Path ID Poisoning | `/users/u1/files/bad..id!` | Invalid chars or >128 char doc ID | `PERMISSION_DENIED` |
| 8 | Orphaned Comment Write | `/users/u1/files/JRV-9999/comments/c1` | Parent file does not exist | `PERMISSION_DENIED` |
| 9 | Array Overflow (DoW) | `/users/u1/files/JRV-1001` | `tags` array with 25 items | `PERMISSION_DENIED` |
| 10 | Value Poisoning on Update | `/users/u1/tasks/TSK-1` | Update `priority: "critical-root"` | `PERMISSION_DENIED` |
| 11 | Immutable Field Tampering | `/users/u1/files/JRV-1001` | Modify `createdAt` or `ownerId` | `PERMISSION_DENIED` |
| 12 | Cross-User Collection Scrape | `/users/victimUid/tasks` | `list` query as `attackerUid` | `PERMISSION_DENIED` |
| 13 | Cross-User 24h Chat Read | `/users/victimUid/chatMessages` | `list` query as `attackerUid` | `PERMISSION_DENIED` |
| 14 | 24h TTL Bypass (>24h `expiresAt`) | `/users/u1/chatMessages/msg-1` | `expiresAt = request.time + 72h` | `PERMISSION_DENIED` |
| 15 | Chat History Mutation Attempt | `/users/u1/chatMessages/msg-1` | `update` existing chat message | `PERMISSION_DENIED` |

