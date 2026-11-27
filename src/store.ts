// Manifest on the Sprite's persistent disk + optional passphrase encryption.
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomBytes, scryptSync, createCipheriv, createDecipheriv } from "node:crypto";

export interface Entry {
  name: string;
  size: number;          // plaintext bytes
  sha256: string;        // of plaintext
  encrypted: boolean;    // true unless cipher is "none"
  cipher?: "none" | "vault" | "custom"; // vault = encrypted with the vault key, custom = ENCRYPT WITH
  games: { id: string; url: string; plies: number }[];
  created: string;
}

export interface Manifest { entries: Record<string, Entry> }

const DATA_DIR = process.env.CHESSQL_DATA ?? path.join(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "manifest.json");

export async function loadManifest(): Promise<Manifest> {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8")) as Manifest;
  } catch {
    return { entries: {} };
  }
}

export async function saveManifest(m: Manifest): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(m, null, 2));
}

export function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

// AES-256-GCM, key from scrypt. Layout: salt(16) | iv(12) | tag(16) | ciphertext
export function encrypt(data: Uint8Array, passphrase: string): Uint8Array {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([salt, iv, c.getAuthTag(), ct]);
}

export function decrypt(blob: Uint8Array, passphrase: string): Uint8Array {
  const b = Buffer.from(blob);
  const salt = b.subarray(0, 16), iv = b.subarray(16, 28), tag = b.subarray(28, 44), ct = b.subarray(44);
  const key = scryptSync(passphrase, salt, 32);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}
