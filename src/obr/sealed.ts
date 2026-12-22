/**
 * Messages only the GM's browser can read. Owlbear broadcasts reach every
 * player, so a roll for the GM's eyes is encrypted for the GM: each GM's
 * browser keeps a private key (in IndexedDB, not extractable) and publishes
 * the public half in its player metadata. A sender encrypts with a fresh
 * key pair each time (ECDH P-256 → AES-256-GCM).
 */
import OBR from "@owlbear-rodeo/sdk";
import { createStore, get, set } from "idb-keyval";
import { inOwlbear, whenReady } from "./env";
import { pluginId } from "./ids";

/** Player metadata: the GM's public key, { kid, jwk }. */
export const GM_KEY = pluginId("gm-key");

const ALG = { name: "ECDH", namedCurve: "P-256" } as const;

export interface PublicKeyInfo {
  kid: string;
  jwk: JsonWebKey;
}

export interface Recipient extends PublicKeyInfo {
  playerId: string;
}

export interface Envelope {
  v: 1;
  kid: string;
  epk: JsonWebKey;
  iv: string;
  ct: string;
}

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("This browser can't encrypt (Web Crypto is missing).");
  return s;
};

function b64(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}

function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const u = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

function publicJwk(jwk: JsonWebKey): JsonWebKey {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
}

async function keyId(jwk: JsonWebKey): Promise<string> {
  const digest = await subtle().digest("SHA-256", new TextEncoder().encode(`${jwk.x}.${jwk.y}`));
  return b64(digest).replace(/[^a-zA-Z0-9]/g, "").slice(0, 16);
}

export interface KeyPair {
  privateKey: CryptoKey;
  pub: PublicKeyInfo;
}

export async function generateKeyPair(): Promise<KeyPair> {
  const pair = (await subtle().generateKey(ALG, false, ["deriveKey"])) as CryptoKeyPair;
  const jwk = publicJwk(await subtle().exportKey("jwk", pair.publicKey));
  return { privateKey: pair.privateKey, pub: { kid: await keyId(jwk), jwk } };
}

function aesKey(privateKey: CryptoKey, publicKey: CryptoKey, usage: KeyUsage[]) {
  return subtle().deriveKey({ name: "ECDH", public: publicKey }, privateKey, { name: "AES-GCM", length: 256 }, false, usage);
}

/** Encrypt some bytes for one key. */
export async function sealBytes(to: PublicKeyInfo, bytes: Uint8Array<ArrayBuffer>): Promise<Envelope> {
  const recipient = await subtle().importKey("jwk", { ...publicJwk(to.jwk), ext: true }, ALG, true, []);
  const eph = (await subtle().generateKey(ALG, true, ["deriveKey"])) as CryptoKeyPair;
  const key = await aesKey(eph.privateKey, recipient, ["encrypt"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(to.kid) }, key, bytes);
  return { v: 1, kid: to.kid, epk: publicJwk(await subtle().exportKey("jwk", eph.publicKey)), iv: b64(iv), ct: b64(ct) };
}

/** Decrypt an envelope with our key; undefined if it isn't ours or was tampered with. */
export async function openBytes(keys: KeyPair, env: Envelope): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (!env || env.v !== 1 || env.kid !== keys.pub.kid) return undefined;
  try {
    const epk = await subtle().importKey("jwk", { ...publicJwk(env.epk), ext: true }, ALG, true, []);
    const key = await aesKey(keys.privateKey, epk, ["decrypt"]);
    return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: unb64(env.iv), additionalData: new TextEncoder().encode(env.kid) }, key, unb64(env.ct)));
  } catch {
    return undefined;
  }
}

/** Encrypt something for one key. */
export async function seal(to: PublicKeyInfo, data: unknown): Promise<Envelope> {
  return sealBytes(to, new TextEncoder().encode(JSON.stringify(data)));
}

/** What's in an envelope sealed for our key. */
export async function open(keys: KeyPair, env: Envelope): Promise<unknown> {
  const bytes = await openBytes(keys, env);
  if (!bytes) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

export function isEnvelope(x: unknown): x is Envelope {
  const e = x as Envelope;
  return !!e && typeof e === "object" && e.v === 1 && typeof e.kid === "string" && typeof e.iv === "string" && typeof e.ct === "string" && !!e.epk;
}

// ---------------------------------------------------------------------------
// The GM's key, kept in this browser
// ---------------------------------------------------------------------------

let keyStore: ReturnType<typeof createStore> | undefined;
let cached: Promise<KeyPair> | undefined;

/** This browser's GM key pair, made the first time it's needed. */
export function myKeys(): Promise<KeyPair> {
  if (!cached) {
    cached = (async () => {
      keyStore ??= createStore("dicecloud-sheets-keys", "keys");
      const saved = await get<KeyPair>("gm", keyStore);
      if (saved?.privateKey && saved.pub?.kid) return saved;
      const fresh = await generateKeyPair();
      await set("gm", fresh, keyStore);
      return fresh;
    })();
    cached.catch(() => (cached = undefined));
  }
  return cached;
}

/**
 * GM: 64 random bytes that only this browser can work out, the same ones each
 * time for the same text. (Encrypted zeros, with a key made from our own key
 * pair, which every tab of the browser shares.)
 */
export async function ownBytes(text: string, keys?: KeyPair): Promise<Uint8Array> {
  const mine = keys ?? (await myKeys());
  const own = await subtle().importKey("jwk", { ...publicJwk(mine.pub.jwk), ext: true }, ALG, true, []);
  const key = await aesKey(mine.privateKey, own, ["encrypt"]);
  const iv = (await subtle().digest("SHA-256", new TextEncoder().encode(text))).slice(0, 12);
  return new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, key, new Uint8Array(64))).slice(0, 64);
}

/** GM: put this browser's public key where players can find it. */
export async function publishGmKey() {
  if (!inOwlbear) return;
  await whenReady();
  const keys = await myKeys();
  const current = (await OBR.player.getMetadata())[GM_KEY] as PublicKeyInfo | undefined;
  if (current?.kid === keys.pub.kid) return;
  await OBR.player.setMetadata({ [GM_KEY]: keys.pub });
}

/** The public key a GM's browser put in its player metadata. */
export function readKey(metadata: Record<string, unknown> | undefined): PublicKeyInfo | undefined {
  const k = metadata?.[GM_KEY] as PublicKeyInfo | undefined;
  return k && typeof k.kid === "string" && k.jwk && typeof k.jwk.x === "string" && typeof k.jwk.y === "string" ? k : undefined;
}

/** The GMs in the room who can receive sealed messages (one entry per key). */
export async function gmRecipients(onlyPlayer?: string): Promise<Recipient[]> {
  if (!inOwlbear) return [];
  await whenReady();
  const players = await OBR.party.getPlayers();
  const out: Recipient[] = [];
  const seen = new Set<string>();
  for (const p of players) {
    if (p.role !== "GM" || (onlyPlayer && p.id !== onlyPlayer)) continue;
    const k = readKey(p.metadata);
    if (!k || seen.has(k.kid)) continue;
    seen.add(k.kid);
    out.push({ playerId: p.id, ...k });
  }
  return out;
}
