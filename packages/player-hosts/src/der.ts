// A bounded DER reader for X.509 certificates, without node's crypto, so that the
// browser's hosts can check a certificate's shape as node's do. From the player's main
// entry, which a page's import map already names, not its certificates subpath.
import { MAX_CERTIFICATE_BYTES } from "@swf2es/player";

export interface Field {
  tag: number;
  bytes: Uint8Array;
}

/** Definite, bounded DER lengths only. No recursive walk through arbitrary input. */
export function fields(bytes: Uint8Array): Field[] {
  const result: Field[] = [];
  let at = 0;
  while (at < bytes.length) {
    const tag = bytes[at++];
    if ((tag & 31) === 31 || at >= bytes.length) {
      throw new Error("Invalid certificate DER");
    }

    let length = bytes[at++];
    if (length & 128) {
      const count = length & 127;
      if (count === 0 || count > 4 || at + count > bytes.length || bytes[at] === 0) {
        throw new Error("Invalid certificate DER length");
      }

      length = 0;
      for (let i = 0; i < count; i++) {
        length = length * 256 + bytes[at++];
      }
      if (length < 128) {
        throw new Error("Non-minimal certificate DER length");
      }
    }

    if (length > bytes.length - at) {
      throw new Error("Truncated certificate DER");
    }

    result.push({ tag, bytes: bytes.subarray(at, at + length) });
    at += length;
  }

  return result;
}

export function content(field: Field | undefined, tag: number): Uint8Array {
  if (!field || field.tag !== tag) {
    throw new Error("Unexpected certificate DER field");
  }

  return field.bytes;
}

export function sequence(field: Field | undefined): Field[] {
  return fields(content(field, 48));
}

/**
 * Longer than any registered OID. OpenSSL keeps an OID's bytes as they came, so a
 * certificate it accepts can hold one of any length; decoding a long arc as one
 * number grew with the square of its length (a second for 100 KB).
 */
const MAX_OID_BYTES = 128;

/** 140 bits: room for a UUID's arc (2.25.x, 128 bits); plain numbers up to 7 bytes. */
const MAX_ARC_BYTES = 20;

function arc(bytes: Uint8Array, start: number, end: number): number | bigint {
  if (end - start > MAX_ARC_BYTES) {
    throw new Error("Invalid certificate OID");
  }

  if (end - start <= 7) {
    let value = 0;
    for (let i = start; i < end; i++) {
      value = value * 128 + (bytes[i] & 127);
    }
    return value;
  }

  let value = 0n;
  for (let i = start; i < end; i++) {
    value = value * 128n + BigInt(bytes[i] & 127);
  }

  return value;
}

export function oid(field: Field | undefined): string {
  const bytes = content(field, 6);
  if (bytes.length === 0 || bytes.length > MAX_OID_BYTES || bytes[bytes.length - 1] & 128) {
    throw new Error("Invalid certificate OID");
  }

  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] & 128) {
      continue;
    }

    const value = arc(bytes, start, i + 1);
    if (parts.length === 0) {
      const first = value < 40 ? 0 : value < 80 ? 1 : 2;
      const rest = typeof value === "bigint" ? value - BigInt(first * 40) : value - first * 40;
      parts.push(String(first), String(rest));
    } else {
      parts.push(String(value));
    }
    start = i + 1;
  }

  return parts.join(".");
}

/**
 * Far more attributes than any real name has. OpenSSL takes any number, each costing it and
 * this reader time; a certificate past it is refused before either reads all of them.
 */
export const MAX_NAME_ATTRIBUTES = 256;

/** A name's attributes, walked as readCertificate walks them, their text left undecoded. */
function checkName(field: Field | undefined): void {
  let count = 0;
  for (const set of sequence(field)) {
    const entries = fields(content(set, 49));
    count += entries.length;
    if (count > MAX_NAME_ATTRIBUTES) {
      throw new Error("Too many certificate name attributes");
    }

    for (let i = 0; i < entries.length; i++) {
      const entry = sequence(entries[i]);
      oid(entry[0]);
      if (!entry[1]) {
        throw new Error("Missing certificate name value");
      }
    }
  }
}

/** UTCTime or GeneralizedTime, the two a validity's dates may be. */
function isTime(field: Field): boolean {
  return field.tag === 23 || field.tag === 24;
}

/**
 * Whether `bytes` is one DER certificate in shape: the fields readCertificate reads, where it
 * reads them. Without OpenSSL, the signature and the dates' text go unchecked, which node's
 * validCertificate also checks; a host that never applies the certificate needs no more.
 */
export function isCertificateDer(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.length > MAX_CERTIFICATE_BYTES) {
    return false;
  }

  try {
    const top = fields(bytes);
    if (top.length !== 1) {
      return false;
    }

    const certificate = sequence(top[0]);
    if (certificate.length !== 3) {
      return false;
    }

    oid(sequence(certificate[1])[0]);
    content(certificate[2], 3);
    const tbs = sequence(certificate[0]);
    let at = 0;
    if (tbs[0]?.tag === 160) {
      const version = content(fields(tbs[at++].bytes)[0], 2);
      if (version.length !== 1 || version[0] > 2) {
        return false;
      }
    }

    content(tbs[at++], 2);
    oid(sequence(tbs[at++])[0]);
    checkName(tbs[at++]);
    const validity = sequence(tbs[at++]);
    if (validity.length !== 2 || !isTime(validity[0]) || !isTime(validity[1])) {
      return false;
    }

    checkName(tbs[at++]);
    const publicKey = sequence(tbs[at++]);
    oid(sequence(publicKey[0])[0]);
    content(publicKey[1], 3);

    return true;
  } catch {
    return false;
  }
}
