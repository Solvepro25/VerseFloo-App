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
} from '@versefloo/api-types';

/** Each method maps to one endpoint in docs/BACKEND.md. */
export interface AuthService {
  sendCode(input: SendCodeRequest): Promise<SendCodeResponse>;
  verifyCode(input: VerifyCodeRequest): Promise<VerifyCodeResponse>;
  signOut(): Promise<void>;
}

export interface AccountService {
  getAccount(): Promise<Account>;
  setup(input: SetupRequest): Promise<Account>;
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
}

export interface BillingService {
  listPlans(): Promise<Plan[]>;
  checkout(input: CheckoutRequest): Promise<CheckoutResponse>;
  getPaymentStatus(reference: string): Promise<PaymentStatus>;
  listReceipts(): Promise<Receipt[]>;
  changePlan(plan: PlanId, billing: Billing): Promise<CheckoutResponse>;
  cancelSubscription(): Promise<Subscription>;
}

export interface LibraryService {
  searchSongs(q: SongQuery): Promise<SongSearchResult>;
  getSong(id: string): Promise<Song>;
  addToSet(id: string): Promise<SongSummary>;
  removeFromSet(id: string): Promise<SongSummary>;
  submitSong(input: SongSubmission): Promise<Contribution>;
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
