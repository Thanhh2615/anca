import crypto from 'node:crypto';

/**
 * Strict RFC 8785 canonical JSON serializer for cryptographic transcripts and AAD bindings.
 * Guarantees deterministic representation across Node.js, WebCrypto, and Safari runtimes.
 */
export function canonicalPhoneTranscript(input: unknown): string {
  if (input === null) {
    return 'null';
  }

  const type = typeof input;

  if (type === 'boolean') {
    return input ? 'true' : 'false';
  }

  if (type === 'number') {
    if (!Number.isFinite(input)) {
      throw new Error('VALIDATION_ERROR: Canonical JSON does not support non-finite numbers');
    }
    // ECMAScript Number::toString conforms to RFC 8785 Section 3.2.2.3
    return JSON.stringify(input);
  }

  if (type === 'string') {
    // Check for lone surrogates
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(input as string)) {
      throw new Error('VALIDATION_ERROR: Lone surrogates are invalid in canonical JSON');
    }
    return JSON.stringify(input);
  }

  if (Array.isArray(input)) {
    const serializedItems = input.map((item) => canonicalPhoneTranscript(item));
    return `[${serializedItems.join(',')}]`;
  }

  if (type === 'object') {
    const obj = input as Record<string, unknown>;
    // RFC 8785 UTF-16 code unit ordering is strictly standard Array.prototype.sort()
    const sortedKeys = Object.keys(obj).sort();
    const parts = sortedKeys.map((key) => {
      const val = obj[key];
      if (val === undefined) {
        throw new Error(`VALIDATION_ERROR: Undefined property "${key}" in canonical transcript`);
      }
      return `${JSON.stringify(key)}:${canonicalPhoneTranscript(val)}`;
    });
    return `{${parts.join(',')}}`;
  }

  throw new Error(`VALIDATION_ERROR: Unsupported type "${type}" in canonical transcript`);
}

/**
 * Computes deterministic challenge buffer from descriptor:
 * SHA-256(UTF8(domainTag) || 4-byte BE length || canonicalBytes)
 */
export function computePhoneChallenge(
  descriptor: unknown,
  domainTag = 'anca-phone-challenge-v1'
): Buffer {
  const canonical = canonicalPhoneTranscript(descriptor);
  const canonicalBytes = Buffer.from(canonical, 'utf8');
  const tagBytes = Buffer.from(domainTag, 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(canonicalBytes.byteLength, 0);

  return crypto
    .createHash('sha256')
    .update(Buffer.concat([tagBytes, lenBuf, canonicalBytes]))
    .digest();
}
