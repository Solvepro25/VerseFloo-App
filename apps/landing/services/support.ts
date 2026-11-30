import { urls, useMocks } from '@versefloo/config';
import { NotConnectedError, apiRequest } from '@versefloo/api-types/client';
import { ContactResponse, type ContactRequest } from '@versefloo/api-types/support';

export interface SupportService {
  /** POST /v1/public/contact (appears in the admin support inbox) */
  sendMessage(input: ContactRequest): Promise<ContactResponse>;
}

const http: SupportService = {
  sendMessage: (input) => apiRequest(urls.api, '/v1/public/contact', ContactResponse, { method: 'POST', body: input, action: 'Sending a message' }),
};

/** Mock adapter: never pretends a message was delivered. */
const mock: SupportService = {
  async sendMessage() {
    throw new NotConnectedError('Sending a message');
  },
};

export const supportService: SupportService = useMocks || !urls.api ? mock : http;
