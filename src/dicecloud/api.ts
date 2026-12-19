import type { ApiCreatureResponse } from "./types";

export const DEFAULT_DICECLOUD_URL = "https://dicecloud.com";

export class DiceCloudError extends Error {
  constructor(message: string, public status?: number, public code?: string) {
    super(message);
  }
}

export interface LoginResult {
  userId: string;
  token: string;
  tokenExpires?: string;
}

function baseUrl(url?: string) {
  return (url || DEFAULT_DICECLOUD_URL).replace(/\/+$/, "");
}

async function readError(res: Response): Promise<{ message?: string; code?: string }> {
  try {
    const data = await res.json();
    return { message: data?.reason || data?.message || data?.error, code: data?.error };
  } catch {
    return {};
  }
}

/**
 * Fetch a computed character from DiceCloud's REST API.
 * The token travels as ?access_token= so the request stays a CORS "simple
 * request" (DiceCloud only answers preflight requests for /api/login).
 */
export async function fetchCreature(
  creatureId: string,
  opts: { token?: string; url?: string; signal?: AbortSignal } = {},
): Promise<ApiCreatureResponse> {
  const query = opts.token ? `?access_token=${encodeURIComponent(opts.token)}` : "";
  const url = `${baseUrl(opts.url)}/api/creature/${encodeURIComponent(creatureId)}${query}`;
  let res: Response;
  try {
    res = await fetch(url, { method: "GET", mode: "cors", credentials: "omit", cache: "no-store", signal: opts.signal });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new DiceCloudError(
      "Couldn't reach DiceCloud. Check your internet connection, or try again in a moment.",
      0,
      "network",
    );
  }
  if (!res.ok) {
    const { message, code } = await readError(res);
    if (res.status === 403 || code === "Permission denied" || code === "permission-denied") {
      throw new DiceCloudError(
        opts.token
          ? "Your DiceCloud account can't view this character. Ask its owner to share it with you, or make it viewable by anyone with the link."
          : "This character isn't public. In DiceCloud, open Sharing and choose \u201cAnyone with the link can view\u201d, or log in to DiceCloud in the settings.",
        403,
        code,
      );
    }
    if (res.status === 400) {
      throw new DiceCloudError("That doesn't look like a valid DiceCloud character ID.", 400, code);
    }
    if (res.status === 404) {
      throw new DiceCloudError("DiceCloud couldn't find that character.", 404, code);
    }
    throw new DiceCloudError(message || `DiceCloud returned an error (${res.status}).`, res.status, code);
  }
  const data = (await res.json()) as ApiCreatureResponse;
  if (!data?.creatures?.length) {
    throw new DiceCloudError("DiceCloud couldn't find that character.", 404, "not-found");
  }
  return data;
}

/** Log in with username/email and password, returning a resume token. */
export async function login(usernameOrEmail: string, password: string, url?: string): Promise<LoginResult> {
  const user = usernameOrEmail.trim();
  const body = user.includes("@") ? { email: user, password } : { username: user, password };
  let res: Response;
  try {
    res = await fetch(`${baseUrl(url)}/api/login`, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new DiceCloudError("Couldn't reach DiceCloud to log in.", 0, "network");
  }
  if (!res.ok) {
    const { message, code } = await readError(res);
    if (code === "not-found") throw new DiceCloudError("No DiceCloud account with that username or email.", res.status, code);
    if (/incorrect password/i.test(message || "")) throw new DiceCloudError("Incorrect password.", res.status, code);
    throw new DiceCloudError(message || `Login failed (${res.status}).`, res.status, code);
  }
  const data = await res.json();
  if (!data?.token) throw new DiceCloudError("DiceCloud didn't return a login token.");
  return { userId: data.id, token: data.token, tokenExpires: data.tokenExpires };
}

export function characterUrl(creatureId: string, url?: string) {
  return `${baseUrl(url)}/character/${creatureId}`;
}
