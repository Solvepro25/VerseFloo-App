import { urls, useMocks } from '@versefloo/config';
import { ContactResponse, NotConnectedError, apiRequest, type ContactRequest } from '@versefloo/api-types';

export interface SupportService {
  /** POST /v1/support/messages */
  sendMessage(input: ContactRequest): Promise<ContactResponse>;
}

const http: SupportService = {
  sendMessage: (input) => apiRequest(urls.api, '/v1/support/messages', ContactResponse, { method: 'POST', body: input, action: 'Sending a message' }),
};

/** Mock adapter: never pretends a message was delivered. */
const mock: SupportService = {
  async sendMessage() {
    throw new NotConnectedError('Sending a message');
  },
};

export const supportService: SupportService = useMocks || !urls.api ? mock : http;
