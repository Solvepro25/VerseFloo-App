import type {
  Account,
  AudienceLink,
  BibleVersion,
  Billing,
  CheckoutRequest,
  CheckoutResponse,
  ConsoleStatus,
  Contribution,
  DataExport,
  DeviceState,
  PaymentStatus,
  Plan,
  PlanId,
  Receipt,
  SendCodeRequest,
  SendCodeResponse,
  ServiceStats,
  ServiceSummary,
  SetupRequest,
  SettingsUpdate,
  Song,
  SongFollow,
  SongQuery,
  SongSearchResult,
  SongReport,
  SongSubmission,
  SongSummary,
  Subscription,
  TermsStatus,
  VerifyCodeRequest,
  VerifyCodeResponse,
  Verse,
  VerseSuggestion,
  ObsAuthorization,
  ObsConnections,
  ObsDecision,
  ObsRelease,
} from '@versefloo/api-types';

/** GET /v1/usage */
export type Usage = {
  usedSeconds: number;
  allowanceSeconds: number;
  remainingSeconds: number;
  hoursUsed: number;
  hoursIncluded: number;
  cycleStart: string;
  cycleEnd: string;
  warning: 'none' | 'eighty' | 'exhausted';
  canStartSession: boolean;
};

/** Each method maps to one endpoint in docs/BACKEND.md. */
export interface AuthService {
  sendCode(input: SendCodeRequest): Promise<SendCodeResponse>;
  verifyCode(input: VerifyCodeRequest): Promise<VerifyCodeResponse>;
  signOut(): Promise<void>;
}

export interface AccountService {
  getAccount(): Promise<Account>;
  /** POST /v1/auth/signup/start: emails the code; the account is created when the code is verified. */
  setup(input: SetupRequest): Promise<SendCodeResponse>;
  updateSettings(input: SettingsUpdate): Promise<Account>;
  getSubscription(): Promise<Subscription>;
  getDevice(): Promise<DeviceState>;
  switchDevice(code: string): Promise<void>;
  requestEmergencySwitch(): Promise<DeviceState>;
  cancelEmergencySwitch(): Promise<DeviceState>;
  getTerms(): Promise<TermsStatus>;
  acceptTerms(version: string): Promise<void>;
  getExport(): Promise<DataExport>;
  requestExport(): Promise<DataExport>;
  deleteData(code: string): Promise<void>;
  getUsage(): Promise<Usage>;
  sendSupportMessage(message: string): Promise<{ id: string; receivedAt: string }>;
}

export interface ObsService {
  listConnections(): Promise<ObsConnections>;
  disconnect(id: string): Promise<void>;
  disconnectAll(): Promise<void>;
  /** Details of a sign-in request, for the approval page. Reading them never approves anything. */
  getAuthorization(userCode: string): Promise<ObsAuthorization>;
  decide(userCode: string, decision: 'approve' | 'deny'): Promise<ObsDecision>;
  /** Newest supported release, or null while nothing is published. */
  getLatestRelease(): Promise<ObsRelease | null>;
}

export interface BillingService {
  listPlans(): Promise<Plan[]>;
  checkout(input: CheckoutRequest): Promise<CheckoutResponse>;
  getPaymentStatus(reference: string): Promise<PaymentStatus>;
  listReceipts(): Promise<Receipt[]>;
  changePlan(plan: PlanId, billing: Billing): Promise<CheckoutResponse>;
  cancelSubscription(): Promise<Subscription>;
  resumeSubscription(): Promise<Subscription>;
  renew(): Promise<CheckoutResponse>;
  updatePaymentMethod(): Promise<CheckoutResponse>;
}

export interface LibraryService {
  searchSongs(q: SongQuery): Promise<SongSearchResult>;
  getSong(id: string): Promise<Song>;
  addToSet(id: string): Promise<SongSummary>;
  removeFromSet(id: string): Promise<SongSummary>;
  submitSong(input: SongSubmission): Promise<Contribution>;
  updateSong(id: string, input: SongSubmission): Promise<Song>;
  reportSong(id: string, input: SongReport): Promise<void>;
  listContributions(): Promise<Contribution[]>;
  listSet(): Promise<SongSummary[]>;
  listVersions(): Promise<BibleVersion[]>;
  setVersionInUse(code: string, inUse: boolean): Promise<BibleVersion[]>;
  setDefaultVersion(code: string): Promise<BibleVersion[]>;
  getVerse(reference: string, version: string): Promise<Verse>;
  listServices(): Promise<{ stats: ServiceStats; services: ServiceSummary[] }>;
  getServiceItems(id: string): Promise<Array<{ label: string; time: string }>>;
}

export interface ConsoleService {
  /** Current verse suggestions and song-following state from the speech pipeline. */
  getSuggestions(): Promise<VerseSuggestion[]>;
  getSongFollow(): Promise<SongFollow | null>;
  getStatus(): Promise<ConsoleStatus>;
  getAudienceLink(): Promise<AudienceLink>;
  resetAudienceLink(): Promise<AudienceLink>;
}
