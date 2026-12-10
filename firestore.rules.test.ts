/**
 * Phase 0 Security Rules Verification Specification for Jarvis Firestore Rules.
 *
 * Documents and verifies all "Dirty Dozen" adversarial payloads against the
 * security invariants enforced in firestore.rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: "get" | "list" | "create" | "update" | "delete";
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: "PERMISSION_DENIED";
  enforcedBy: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: "Unauthenticated file read",
    operation: "get",
    path: "/users/user_a/files/JRV-1001",
    auth: null,
    expected: "PERMISSION_DENIED",
    enforcedBy: "isVerifiedOwner(userId)",
  },
  {
    id: 2,
    name: "Cross-user PII profile read",
    operation: "get",
    path: "/users/user_victim",
    auth: { uid: "user_attacker", email_verified: true },
    expected: "PERMISSION_DENIED",
    enforcedBy: "isVerifiedOwner(userId)",
  },
  {
    id: 3,
    name: "Unverified email task creation",
    operation: "create",
    path: "/users/user_a/tasks/TSK-100",
    auth: { uid: "user_a", email_verified: false },
    payload: { taskId: "TSK-100", ownerId: "user_a", title: "Test", priority: "low" },
    expected: "PERMISSION_DENIED",
    enforcedBy: "isVerifiedOwner(userId) requires email_verified == true",
  },
  {
    id: 4,
    name: "Owner identity spoofing on file create",
    operation: "create",
    path: "/users/user_a/files/JRV-1001",
    auth: { uid: "user_a", email_verified: true },
    payload: { fileId: "JRV-1001", ownerId: "user_victim" },
    expected: "PERMISSION_DENIED",
    enforcedBy: "isValidSyncedFile checks data.ownerId == request.auth.uid",
  },
  {
    id: 5,
    name: "Shadow field injection on file create",
    operation: "create",
    path: "/users/user_a/files/JRV-1001",
    auth: { uid: "user_a", email_verified: true },
    payload: { fileId: "JRV-1001", ownerId: "user_a", isAdmin: true },
    expected: "PERMISSION_DENIED",
    enforcedBy: "data.keys().hasOnly([...]) rejects unknown keys",
  },
  {
    id: 6,
    name: "Forged client timestamp on task create",
    operation: "create",
    path: "/users/user_a/tasks/TSK-101",
    auth: { uid: "user_a", email_verified: true },
    payload: { taskId: "TSK-101", createdAt: "2020-01-01T00:00:00Z" },
    expected: "PERMISSION_DENIED",
    enforcedBy: "incoming().createdAt == request.time",
  },
  {
    id: 7,
    name: "Path ID poisoning with invalid characters",
    operation: "create",
    path: "/users/user_a/files/bad..id!",
    auth: { uid: "user_a", email_verified: true },
    payload: { fileId: "bad..id!" },
    expected: "PERMISSION_DENIED",
    enforcedBy: "isValidId(fileId) regex ^[a-zA-Z0-9_\\-]+$",
  },
  {
    id: 8,
    name: "Orphaned comment on non-existent parent file",
    operation: "create",
    path: "/users/user_a/files/JRV-9999/comments/cmt-1",
    auth: { uid: "user_a", email_verified: true },
    payload: { commentId: "cmt-1", fileId: "JRV-9999", ownerId: "user_a", text: "Orphan" },
    expected: "PERMISSION_DENIED",
    enforcedBy: "Master Gate exists(/databases/$(database)/documents/users/$(userId)/files/$(fileId))",
  },
  {
    id: 9,
    name: "Tag array overflow Denial-of-Wallet attack",
    operation: "update",
    path: "/users/user_a/files/JRV-1001",
    auth: { uid: "user_a", email_verified: true },
    payload: { tags: Array.from({ length: 25 }, (_, i) => `tag-${i}`) },
    expected: "PERMISSION_DENIED",
    enforcedBy: "isValidSyncedFile enforces data.tags.size() <= 20",
  },
  {
    id: 10,
    name: "Value poisoning on allowlisted task priority field",
    operation: "update",
    path: "/users/user_a/tasks/TSK-100",
    auth: { uid: "user_a", email_verified: true },
    payload: { priority: "super-critical-invalid" },
    expected: "PERMISSION_DENIED",
    enforcedBy: "isValidDailyTask enforces priority in ['low', 'medium', 'high']",
  },
  {
    id: 11,
    name: "Immutable createdAt tampering on update",
    operation: "update",
    path: "/users/user_a/files/JRV-1001",
    auth: { uid: "user_a", email_verified: true },
    payload: { createdAt: "request.time" },
    expected: "PERMISSION_DENIED",
    enforcedBy: "incoming().createdAt == existing().createdAt && affectedKeys().hasOnly(...)",
  },
  {
    id: 12,
    name: "Cross-user collection scrape via list",
    operation: "list",
    path: "/users/user_victim/tasks",
    auth: { uid: "user_attacker", email_verified: true },
    expected: "PERMISSION_DENIED",
    enforcedBy: "isVerifiedOwner(userId) && resource.data.ownerId == request.auth.uid",
  },
  {
    id: 13,
    name: "Cross-user 24-hour chat history scrape via list",
    operation: "list",
    path: "/users/user_victim/chatMessages",
    auth: { uid: "user_attacker", email_verified: true },
    expected: "PERMISSION_DENIED",
    enforcedBy: "isVerifiedOwner(userId) && existing().ownerId == request.auth.uid",
  },
  {
    id: 14,
    name: "Chat history TTL forgery beyond 24 hours",
    operation: "create",
    path: "/users/user_a/chatMessages/msg-1",
    auth: { uid: "user_a", email_verified: true },
    payload: {
      messageId: "msg-1",
      ownerId: "user_a",
      role: "user",
      text: "Hello",
      language: "en",
      mode: "auto",
      deviceLabel: "Honor Phone",
      safetyBlocked: false,
      expiresAt: "2030-01-01T00:00:00Z",
    },
    expected: "PERMISSION_DENIED",
    enforcedBy: "incoming().expiresAt <= request.time + duration.value(24, 'h') + duration.value(5, 'm')",
  },
  {
    id: 15,
    name: "Immutable chat history mutation attempt",
    operation: "update",
    path: "/users/user_a/chatMessages/msg-1",
    auth: { uid: "user_a", email_verified: true },
    payload: { text: "Tampered history" },
    expected: "PERMISSION_DENIED",
    enforcedBy: "allow update: if false on chatMessages",
  },
];

