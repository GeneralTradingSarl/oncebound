// The four functions of `node:crypto` that AI Connect's approval token uses, for the simulator in a browser.

import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

const bytesOf = (data: string | Uint8Array) => (typeof data === 'string' ? new TextEncoder().encode(data) : data);

// What `digest()` returns, and `randomBytes`: bytes that know how to be written.
class Bytes extends Uint8Array {
  override toString(encoding?: string): string {
    if (encoding === 'utf8') {
      return new TextDecoder().decode(this);
    }
    if (encoding === 'hex') {
      return Array.from(this, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
    return btoa(String.fromCharCode(...this)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  }
}

const hashing = (hash: { update(data: Uint8Array): unknown; digest(): Uint8Array }) => ({
  update(data: string | Uint8Array) {
    hash.update(bytesOf(data));
    return this;
  },
  digest(encoding?: string) {
    const bytes = new Bytes(hash.digest());
    return encoding ? bytes.toString(encoding) : bytes;
  },
});

export const createHash = (_sha256: string) => hashing(sha256.create());
export const createHmac = (_sha256: string, key: string | Uint8Array) => hashing(hmac.create(sha256, bytesOf(key)));
export const randomBytes = (length: number) => crypto.getRandomValues(new Bytes(length));
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array) => (
  a.length === b.length && a.reduce((difference, byte, at) => difference | (byte ^ b[at]!), 0) === 0);

// `Buffer`, as far as the token needs it.
Object.assign(globalThis, { Buffer: {
  byteLength: (text: string) => bytesOf(text).length,
  from: (text: string, encoding: string) => new Bytes(encoding === 'base64url'
    ? Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (character) => character.charCodeAt(0))
    : bytesOf(text)),
} });
