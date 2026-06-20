import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ValidationError } from './errors.js';

export interface EncryptedCredentials {
  ciphertext: string;
  iv: string;
  tag: string;
}

function credentialsKey(): Buffer {
  const raw = process.env['AGENTBOARD_CREDENTIALS_KEY'];
  if (!raw) {
    throw new ValidationError(
      'AGENTBOARD_CREDENTIALS_KEY is required to store integration credentials',
      ['AGENTBOARD_CREDENTIALS_KEY is required to store integration credentials']
    );
  }

  const base64 = Buffer.from(raw, 'base64');
  if (base64.length === 32) return base64;

  const hex = Buffer.from(raw, 'hex');
  if (hex.length === 32) return hex;

  const utf8 = Buffer.from(raw, 'utf8');
  if (utf8.length === 32) return utf8;

  throw new ValidationError(
    'AGENTBOARD_CREDENTIALS_KEY must decode to 32 bytes',
    ['AGENTBOARD_CREDENTIALS_KEY must decode to 32 bytes']
  );
}

export function encryptCredentials(credentials: Record<string, unknown>): EncryptedCredentials {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', credentialsKey(), iv);
  const plaintext = JSON.stringify(credentials);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

export function decryptCredentials(encrypted: EncryptedCredentials): Record<string, unknown> {
  const decipher = createDecipheriv(
    'aes-256-gcm',
    credentialsKey(),
    Buffer.from(encrypted.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plaintext) as Record<string, unknown>;
}
