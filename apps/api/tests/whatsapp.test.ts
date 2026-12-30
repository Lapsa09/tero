import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { MESSAGE_TEMPLATES } from '../src/core/messages.js';
import { toWhatsAppNumber } from '../src/core/phone.js';
import { WhatsAppCloudTransport } from '../src/services/notifications.js';

const message = {
  tenantId: 't',
  efectorId: 'e',
  ticketId: 'k',
  stage: 'get_ready' as const,
  channel: 'whatsapp' as const,
  destination: '+54 9 11 0000-0001',
  body: 'unused by templates',
  template: { name: 'scheduled_get_ready', parameters: ['T-AB12', 'Clínica médica'] },
};

describe('WhatsApp transport', () => {
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  const start = async (handler: (request: IncomingMessage, response: ServerResponse) => void) => {
    const server = createServer(handler).listen(0);
    await once(server, 'listening');
    close = () => {
      server.closeAllConnections();
      server.close();
    };
    return new WhatsAppCloudTransport({
      apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      phoneNumberId: '123',
      accessToken: 'secret',
      templatePrefix: 'turnera_',
      language: 'es_AR',
      timeoutMs: 200,
    });
  };

  it('sends the approved template and keeps the provider id', async () => {
    let received: { url?: string; auth?: string; body?: unknown } = {};
    const transport = await start((request, response) => {
      let raw = '';
      request.on('data', (chunk) => (raw += chunk));
      request.on('end', () => {
        received = {
          url: request.url,
          auth: request.headers.authorization,
          body: JSON.parse(raw),
        };
        response.end(JSON.stringify({ messages: [{ id: 'wamid.1' }] }));
      });
    });
    expect(await transport.send(message)).toEqual({ status: 'sent', providerId: 'wamid.1' });
    expect(received).toEqual({
      url: '/123/messages',
      auth: 'Bearer secret',
      body: {
        messaging_product: 'whatsapp',
        to: '5491100000001',
        type: 'template',
        template: {
          name: 'turnera_scheduled_get_ready',
          language: { code: 'es_AR' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: 'T-AB12' },
                { type: 'text', text: 'Clínica médica' },
              ],
            },
          ],
        },
      },
    });
  });

  it('gives up when the provider hangs', async () => {
    const transport = await start(() => {});
    expect(await transport.send(message)).toEqual({
      status: 'failed',
      error: 'whatsapp timed out after 200 ms',
    });
  });

  it('reports a rejection without copying the provider text', async () => {
    const transport = await start((_request, response) => {
      response.statusCode = 400;
      response.end(JSON.stringify({ error: { code: 132001, message: 'to 5491100000001' } }));
    });
    expect(await transport.send(message)).toEqual({
      status: 'failed',
      error: 'whatsapp responded 400 (code 132001)',
    });
  });
});

describe('WhatsApp numbers', () => {
  it.each([
    ['+54 9 11 5555-0001', '5491155550001'],
    ['+54 11 5555-0001', '5491155550001'],
    ['11 5555-0001', '5491155550001'],
    ['011 5555-0001', '5491155550001'],
    ['5491155550001', '5491155550001'],
    ['+598 99 123 456', '59899123456'],
    ['15 5555-0001', null],
    ['5555-0001', null],
    ['011 15 5555-0001', null],
  ])('normalizes %s', (input, expected) => {
    expect(toWhatsAppNumber(input)).toBe(expected);
  });
});

it('documents every template text exactly as the code sends it', async () => {
  const doc = await readFile(
    new URL('../../../docs/whatsapp-plantillas.md', import.meta.url),
    'utf8',
  );
  for (const [mode, stages] of Object.entries(MESSAGE_TEMPLATES)) {
    for (const [stage, text] of Object.entries(stages)) {
      expect(doc).toContain(`turnera_${mode}_${stage}`);
      expect(doc).toContain(text);
    }
  }
});
