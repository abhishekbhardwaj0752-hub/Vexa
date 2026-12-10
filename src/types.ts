export interface CommentRecord {
  id: string;
  author: string;
  text: string;
  created_at: string;
}

export interface JarvisFile {
  file_id: string;
  name: string;
  relative_path: string;
  directory: string;
  extension: string;
  mime_type: string;
  size_bytes: number;
  size_human: string;
  sha256: string;
  permissions_octal: string;
  permissions_symbolic: string;
  created_at: string;
  modified_at: string;
  accessed_at: string;
  indexed_at: string;
  is_text: boolean;
  line_count: number | null;
  preview: string | null;
  tags: string[];
  comments: CommentRecord[];
  comment_count: number;
}

export interface ToolTraceEntry {
  tool: string;
  pythonCommand: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  data?: unknown;
  error?: string;
}

export type JarvisSearchMode = "auto" | "web";

export type JarvisResearchFocus =
  | "all"
  | "news"
  | "education"
  | "technology"
  | "products"
  | "research"
  | "compare";

export type JarvisLanguage = "en" | "hi";

export interface ChatAttachmentPayload {
  kind: "image" | "file";
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64?: string;
  textContent?: string;
}

export interface ChatAttachmentPreview {
  kind: "image" | "file";
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl?: string;
}

export interface GeneratedImageAsset {
  dataUrl: string;
  mimeType: string;
  prompt: string;
  fileName: string;
}

export interface JarvisMessage {
  id: string;
  chatId?: string;
  chatTitle?: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  mode?: JarvisSearchMode;
  focus?: JarvisResearchFocus;
  language?: JarvisLanguage;
  attachment?: ChatAttachmentPreview;
  generatedImages?: GeneratedImageAsset[];
  toolTrace?: ToolTraceEntry[];
  deviceActions?: JarvisDeviceAction[];
  safetyBlocked?: boolean;
  safetyCategory?: string;
  safetyLabel?: string;
  error?: boolean;
}

export interface ChatThread {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: JarvisMessage[];
}

export interface PythonSourcePayload {
  modulePath: string;
  moduleCode: string;
  testPath: string;
  testCode: string;
  pythonVersion: string;
}

export interface PythonTestResult {
  passed: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
}

export type NcertQuizDifficulty = "quick" | "exam" | "challenge";

export interface NcertQuizQuestion {
  id: number;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  conceptTag: string;
}

export interface NcertQuizPayload {
  classLevel: number;
  subject: string;
  chapter: string;
  difficulty: NcertQuizDifficulty;
  language: JarvisLanguage;
  summaryPoints: string[];
  questions: NcertQuizQuestion[];
}

export interface NcertQuizRequest {
  classLevel: number;
  subject: string;
  chapter: string;
  questionCount?: number;
  difficulty?: NcertQuizDifficulty;
  language?: JarvisLanguage;
}

export interface SnapQuizPayload {
  subject: string;
  topic: string;
  questionCount: number;
  durationMinutes: number;
  language: JarvisLanguage;
  questions: NcertQuizQuestion[];
}

export interface SnapQuizRequest {
  attachment: ChatAttachmentPayload;
  questionCount: 5 | 10 | 15;
  language?: JarvisLanguage;
}

export interface QuizHistoryMissedQuestion {
  question: string;
  studentAnswer?: string;
  correctAnswer: string;
  explanation: string;
  conceptTag?: string;
}

export interface QuizHistoryEntry {
  id: string;
  quizType: "ncert" | "snap";
  subject: string;
  topic: string;
  classLevel: number;
  score: number;
  totalQuestions: number;
  percentage: number;
  timeTakenSeconds: number;
  language: JarvisLanguage;
  completedAt: string;
  missedQuestions?: QuizHistoryMissedQuestion[];
}

export interface LiveWeatherSnapshot {
  location: string;
  coordinates: { latitude: number; longitude: number };
  timezone: string;
  observedAt: string;
  current: {
    temperatureC: number;
    feelsLikeC: number;
    humidityPercent: number;
    windSpeedKmh: number;
    condition: string;
  };
  forecast3Days: Array<{
    date: string;
    maxTempC: number;
    minTempC: number;
    rainChancePercent: number | null;
  }>;
  sourceUrl: string;
}

export interface LiveWorldClockItem {
  query: string;
  resolvedPlace: string;
  timezone: string;
  localTime: string;
  localDate: string;
  utcIso: string;
}

export interface LiveRateItem {
  kind: "crypto" | "fiat";
  from: string;
  to: string;
  amount: number;
  rate: number;
  converted: number;
  change24hPercent?: number;
  updatedAt: string;
  sourceName: string;
  sourceUrl: string;
}

export interface LiveWorldHeadlineItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publisher?: string;
  publishedAt?: string;
  sourceType: string;
}

export interface LiveWorldPulsePayload {
  fetchedAt: string;
  region: "IN" | "US" | "WORLD";
  language: JarvisLanguage;
  weather: LiveWeatherSnapshot | null;
  weatherError?: string;
  clocks: LiveWorldClockItem[];
  rates: LiveRateItem[];
  headlines: LiveWorldHeadlineItem[];
}

export interface LiveWorldSearchPayload {
  query: string;
  category: "general" | "news" | "education" | "technology" | "products" | "research";
  providersQueried: string[];
  results: LiveWorldHeadlineItem[];
}

export type DevicePlatform = "desktop" | "laptop" | "mobile" | "tablet" | "web";

export interface ConnectedDevice {
  id: string;
  name: string;
  platform: DevicePlatform;
  browser: string;
  os: string;
  status: "online" | "idle" | "offline";
  autoSync: boolean;
  lastSeenAt: string;
  registeredAt: string;
  isCurrentDevice?: boolean;
}

export interface SyncedCloudFile {
  fileId: string;
  name: string;
  relativePath: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  tags: string[];
  textContent: string;
  sourceDeviceId: string;
  sourceDeviceName: string;
  updatedAt: string;
}

export type FileTransferAction = "send-copy" | "open-on-device" | "mirror-sync";
export type FileTransferStatus = "queued" | "completed" | "failed";

export interface FileTransferRecord {
  id: string;
  fileId: string;
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  sha256: string;
  textContent: string;
  sourceDeviceId: string;
  sourceDeviceName: string;
  targetDeviceId: string;
  targetDeviceName: string;
  action: FileTransferAction;
  status: FileTransferStatus;
  createdAt: string;
  completedAt?: string;
}

export type AutomationTriggerType =
  | "on-file-created"
  | "on-tag-added"
  | "manual-command"
  | "scheduled-sync";

export type AutomationActionType =
  | "organize-by-type"
  | "transfer-to-device"
  | "add-tags"
  | "mirror-all-devices";

export interface AutomationRule {
  id: string;
  name: string;
  triggerType: AutomationTriggerType;
  triggerFilter: string;
  actionType: AutomationActionType;
  actionTarget: string;
  enabled: boolean;
  runCount: number;
  lastRunAt?: string;
  lastRunSummary?: string;
  createdAt: string;
}

export interface SyncedTaskRecord {
  id: string;
  title: string;
  priority: "low" | "medium" | "high";
  due_date: string | null;
  linked_file_id: string | null;
  completed: boolean;
  targetDeviceId?: string;
  targetDeviceName?: string;
  sourceDeviceName?: string;
  created_at: string;
}

export interface OrganizeSummary {
  strategy: string;
  moved_count: number;
  moved: Array<{ file_id: string; from_path: string; to_path: string }>;
  skipped_count: number;
}

export interface JarvisDeviceAction {
  type:
    | "transfer_file"
    | "create_task"
    | "create_automation"
    | "refresh_files"
    | "sync_file"
    | "sync_file_comment"
    | "delete_file_comment"
    | "organize_across_devices";
  payload: Record<string, unknown>;
}

export interface JarvisDeviceContextPayload {
  currentDeviceId: string;
  currentDeviceName: string;
  devices: Array<{
    id: string;
    name: string;
    platform: DevicePlatform;
  }>;
}

export interface GoogleDriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: string;
  webViewLink?: string;
  iconLink?: string;
}

