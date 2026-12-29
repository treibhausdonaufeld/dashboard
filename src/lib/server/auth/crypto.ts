/**
 * Token generation, hashing and authenticated encryption (AES-256-GCM).
 *
 * Ciphertexts are versioned (`v1.<iv>.<tag>.<data>`, base64url) so the key or
 * algorithm can be rotated later without guessing formats.
 */
import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
	timingSafeEqual
} from 'node:crypto';

export function randomToken(bytes = 32): string {
	return randomBytes(bytes).toString('base64url');
}

export function sha256(value: string): string {
	return createHash('sha256').update(value).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
}

export class KeyError extends Error {}

export function parseKey(raw: string): Buffer {
	const value = raw.trim();
	let key: Buffer | undefined;
	if (/^[0-9a-f]{64}$/i.test(value)) key = Buffer.from(value, 'hex');
	else if (value)
		key = Buffer.from(value, value.includes('-') || value.includes('_') ? 'base64url' : 'base64');
	if (!key || key.length !== 32) {
		throw new KeyError('SESSION_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64)');
	}
	return key;
}

export class Encrypter {
	readonly #key: Buffer;

	constructor(key: Buffer) {
		if (key.length !== 32) throw new KeyError('Encryption key must be 32 bytes');
		this.#key = key;
	}

	encrypt(plaintext: string, associatedData = ''): string {
		const iv = randomBytes(12);
		const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
		cipher.setAAD(Buffer.from(associatedData));
		const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
		return ['v1', iv, cipher.getAuthTag(), data]
			.map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
			.join('.');
	}

	decrypt(ciphertext: string, associatedData = ''): string {
		const [version, iv, tag, data] = ciphertext.split('.');
		if (version !== 'v1' || !iv || !tag || data === undefined)
			throw new KeyError('Unknown ciphertext format');
		const decipher = createDecipheriv('aes-256-gcm', this.#key, Buffer.from(iv, 'base64url'));
		decipher.setAAD(Buffer.from(associatedData));
		decipher.setAuthTag(Buffer.from(tag, 'base64url'));
		return Buffer.concat([
			decipher.update(Buffer.from(data, 'base64url')),
			decipher.final()
		]).toString('utf8');
	}
}

let encrypter: Encrypter | undefined;
let devKey: Buffer | undefined;

/** Encrypter for the configured key; development falls back to an ephemeral key. */
export function getEncrypter(rawKey: string, production: boolean): Encrypter {
	if (!encrypter) {
		if (!rawKey && !production) {
			devKey ??= randomBytes(32);
			encrypter = new Encrypter(devKey);
		} else {
			encrypter = new Encrypter(parseKey(rawKey));
		}
	}
	return encrypter;
}

export function resetEncrypterForTests(): void {
	encrypter = undefined;
}
