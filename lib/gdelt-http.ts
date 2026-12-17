import { get } from 'node:https';
import { createGdeltConnector, type GdeltTransport } from '@/lib/connectors/gdelt';

// GDELT's TLS handshake can exceed Node fetch's connection deadline.
const requestGdelt: GdeltTransport = (url) => new Promise((resolve, reject) => {
  get(url, { signal: AbortSignal.timeout(25_000), headers: { Accept: 'application/json' } }, async (response) => {
    const chunks: Buffer[] = [];
    let length = 0;
    try {
      for await (const chunk of response) {
        const buffer = Buffer.from(chunk);
        length += buffer.length;
        if (length > 1024 * 1024) throw new Error('GDELT article response was too large.');
        chunks.push(buffer);
      }
      resolve({
        status: response.statusCode ?? 0,
        retryAfter: response.headers['retry-after'] ?? null,
        text: Buffer.concat(chunks).toString('utf8'),
      });
    } catch (error) {
      reject(error);
    }
  }).on('error', reject);
});

export const gdeltHttp = createGdeltConnector(requestGdelt);
