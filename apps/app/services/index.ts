import { urls, useMocks } from '@versefloo/config';
import { httpAccount, httpAuth, httpBilling, httpConsole, httpLibrary, httpObs } from './http';
import { mockAccount, mockAuth, mockBilling, mockConsole, mockLibrary, mockObs } from './mock';

/** Mock adapters are used when NEXT_PUBLIC_USE_MOCKS=true or no API URL is configured. */
export const isDemo = useMocks || !urls.api;

export const authService = isDemo ? mockAuth : httpAuth;
export const accountService = isDemo ? mockAccount : httpAccount;
export const billingService = isDemo ? mockBilling : httpBilling;
export const libraryService = isDemo ? mockLibrary : httpLibrary;
export const consoleService = isDemo ? mockConsole : httpConsole;
export const obsService = isDemo ? mockObs : httpObs;

export type * from './types';
