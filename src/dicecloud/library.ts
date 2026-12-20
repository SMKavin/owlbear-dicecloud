/**
 * Searching DiceCloud's libraries, the way DiceCloud's own "add property"
 * dialog does.
 *
 * DiceCloud (2.0.55) has a `searchLibraryNodes` publication that sends the
 * library nodes of one type matching a search term, from every library the
 * logged-in user can use (owned, shared or subscribed) and the character
 * allows. What to search for isn't a parameter: it's "subscription data" (the
 * peerlibrary:subscription-data package), set after subscribing by calling
 * `_subscriptionDataSet(subscriptionId, key, value)` for `type`, `searchTerm`
 * and `limit`. Matching nodes then arrive in the `libraryNodes` collection,
 * marked `_searchResult`, with their libraries in `libraries`, and the number
 * of matches as `countAll` in `_subscriptionData`.
 */
import type { DdpClient } from "./ddp";

/** How many results DiceCloud sends at first (its dialog asks for 32 at a time). */
export const PAGE_SIZE = 32;

export interface LibraryResult {
  _id: string;
  name: string;
  type: string;
  libraryId: string;
  libraryName: string;
  /** The whole library node, for details such as a spell's level */
  node: Record<string, any>;
}

export interface SearchParams {
  type?: string;
  searchTerm?: string;
  limit?: number;
}

const COLLECTIONS = new Set(["libraryNodes", "libraries", "_subscriptionData"]);

function text(field: unknown): string {
  if (typeof field === "string") return field;
  if (field && typeof field === "object") {
    const f = field as { value?: unknown; text?: unknown };
    if (typeof f.value === "string") return f.value;
    if (typeof f.text === "string") return f.text;
  }
  return "";
}

/** A node's summary or description, for showing before adding it. */
export function nodeText(node: Record<string, any>): { summary: string; description: string } {
  return { summary: text(node.summary), description: text(node.description) };
}

export class LibrarySearch {
  private params: SearchParams = {};
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private stopChanges: () => void;
  private stopReconnect: () => void;
  private stopped = false;
  /** Changes not yet confirmed by DiceCloud, so a result list can show "searching" */
  private inFlight = 0;
  /**
   * Whether the latest search has finished. DiceCloud doesn't say so: it
   * sends the matches and their count (only if the count changed), so a
   * search counts as done once its calls have returned and DiceCloud has gone
   * quiet for a moment, or after a couple of seconds at most.
   */
  private settled = true;
  /** Matches or a new count have come since the last change: DiceCloud is answering */
  private answered = false;
  /** The count when the search last changed, to tell DiceCloud's answer from its echo of the search term */
  private countAtSet?: number;
  private quietTimer?: ReturnType<typeof setTimeout>;
  private maxTimer?: ReturnType<typeof setTimeout>;
  error?: string;

  constructor(
    private ddp: DdpClient,
    readonly subId: string,
  ) {
    this.stopChanges = ddp.onChange((collection, id) => {
      if (!COLLECTIONS.has(collection)) return;
      if (!this.settled) {
        // Matches (or a new count) coming in: done once they stop. DiceCloud
        // also sends back the search term it was given, which isn't an answer
        if (collection === "libraryNodes" || (collection === "_subscriptionData" && id === this.subId && this.countAll !== this.countAtSet)) {
          this.answered = true;
        }
        if (this.inFlight === 0 && this.answered) this.waitForQuiet();
      }
      this.schedule();
    });
    // DiceCloud forgets what was searched for when the connection drops
    this.stopReconnect = ddp.onReconnected(() => {
      const params = this.params;
      this.params = {};
      void this.set(params);
    });
  }

  private waitForQuiet() {
    if (this.quietTimer) clearTimeout(this.quietTimer);
    this.quietTimer = setTimeout(() => this.settle(), 300);
  }

  private settle() {
    this.settled = true;
    if (this.quietTimer) clearTimeout(this.quietTimer);
    if (this.maxTimer) clearTimeout(this.maxTimer);
    this.quietTimer = this.maxTimer = undefined;
    this.schedule();
  }

  private schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.stopped) this.listeners.forEach((l) => l());
    }, 40);
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Change what's searched for; only what changed is sent. */
  async set(next: SearchParams) {
    // No search term and an empty one are the same to DiceCloud
    const same = (a: unknown, b: unknown) => (a === "" ? undefined : a) === (b === "" ? undefined : b);
    const changes = (Object.keys(next) as (keyof SearchParams)[]).filter((k) => !same(next[k], this.params[k]));
    if (!changes.length || this.stopped) return;
    this.params = { ...this.params, ...next };
    this.settled = false;
    this.answered = false;
    this.countAtSet = this.countAll;
    if (this.quietTimer) clearTimeout(this.quietTimer);
    if (this.maxTimer) clearTimeout(this.maxTimer);
    this.quietTimer = this.maxTimer = undefined;
    this.inFlight++;
    this.error = undefined;
    this.schedule();
    try {
      // The type first: without one DiceCloud sends nothing
      changes.sort((a, b) => (a === "type" ? -1 : b === "type" ? 1 : 0));
      for (const key of changes) {
        const value = next[key];
        // As the package's own client does: no value means "unset"
        if (value === undefined || value === "") await this.ddp.call("_subscriptionDataSet", this.subId, key);
        else await this.ddp.call("_subscriptionDataSet", this.subId, key, value);
      }
    } catch (err) {
      this.error = (err as Error)?.message || String(err);
    } finally {
      this.inFlight--;
      if (this.inFlight === 0 && !this.settled) {
        if (this.error) this.settle();
        else {
          // The first answer always brings a count; until it comes, DiceCloud
          // may just be slow (a big library), so "nothing found" would be wrong
          this.maxTimer = setTimeout(() => this.settle(), this.countAll === undefined ? 10000 : 2000);
          if (this.answered) this.waitForQuiet();
        }
      }
      this.schedule();
    }
  }

  get current(): SearchParams {
    return { ...this.params };
  }

  /** Whether DiceCloud is still working on the latest search. */
  get searching(): boolean {
    return !this.stopped && !this.error && !this.settled;
  }

  /** How many nodes match in all, of which `results` holds up to `limit`. */
  get countAll(): number | undefined {
    const data = this.ddp.collection("_subscriptionData").get(this.subId);
    return typeof data?.countAll === "number" ? data.countAll : undefined;
  }

  /**
   * The matches DiceCloud has sent, sorted by library and name. Filtered here
   * too, so results from a previous search don't flash up while DiceCloud
   * swaps them for the new ones.
   */
  get results(): LibraryResult[] {
    return this.matching(this.params.type, this.params.searchTerm);
  }

  /**
   * What DiceCloud has sent that matches this type and term: while someone is
   * typing, the list narrows at once and DiceCloud fills in the rest.
   */
  matching(type?: string, searchTerm?: string): LibraryResult[] {
    if (!type) return [];
    const term = (searchTerm ?? "").trim().toLowerCase();
    const libraries = this.ddp.collection("libraries");
    const out: LibraryResult[] = [];
    for (const node of this.ddp.collection("libraryNodes").values()) {
      if (!node._searchResult || node.removed) continue;
      if (node.type !== type && node.slotFillerType !== type) continue;
      const name = typeof node.name === "string" ? node.name : "";
      if (term) {
        const tags: unknown[] = Array.isArray(node.libraryTags) ? node.libraryTags : [];
        if (!name.toLowerCase().includes(term) && !tags.some((t) => String(t).toLowerCase() === term)) continue;
      }
      const libraryId = node.ancestors?.[0]?.id ?? "";
      out.push({
        _id: node._id,
        name: name || "(no name)",
        type: node.type,
        libraryId,
        libraryName: (libraries.get(libraryId)?.name as string) || "Library",
        node,
      });
    }
    out.sort((a, b) => a.libraryName.localeCompare(b.libraryName) || a.name.localeCompare(b.name) || (a.node.order ?? 0) - (b.node.order ?? 0));
    return out;
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.quietTimer) clearTimeout(this.quietTimer);
    if (this.maxTimer) clearTimeout(this.maxTimer);
    this.stopChanges();
    this.stopReconnect();
    this.listeners.clear();
    this.ddp.unsubscribe(this.subId);
  }
}
