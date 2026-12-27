/**
 * A stand-in for DiceCloud in tests: the made-up character, with the spells
 * and features a test gives it. Asked for a buff, it puts a copy of it on the
 * character; it takes one off or brings it back, and works the numbers out
 * again. It can also be late, say no, or not answer at all.
 */
import { vi } from "vitest";
import { ScriptedRoller, rawFixture } from "./helpers";
import { DiceCloudLive } from "../src/dicecloud/live";
import { makeRoll } from "../src/obr/makeRoll";
import type { RollJob } from "../src/sheet/rollJobs";
import { CharacterStore } from "../src/sheet/store";
import { type Account, DEFAULT_SETTINGS, type Settings } from "../src/storage";
import { followOf, putSelf } from "../src/ui/effects/after";

type Raw = Record<string, any>;

export const ID = "TestCreature12345";
const PLAYER: Account = { userId: "ownerUserIdxxxxxx", token: "t" };
const root = { id: ID, collection: "creatures" };

/** What a buff adds to the character's numbers, by their variable names. */
type Adds = Record<string, number>;

/** A buff, with what it adds and what else is in it. */
export function buff(name: string, { adds = {}, inside = [], ...more }: { adds?: Adds; inside?: Raw[]; [key: string]: unknown } = {}): Raw[] {
  const _id = `buff ${name}`;
  const effects = Object.entries(adds).map(([stat, n]) => ({ _id: `${_id} ${stat}`, type: "effect", name, operation: "add", stats: [stat], amount: { calculation: String(n), value: n }, parentId: _id }));
  return [{ _id, type: "buff", name, target: "self", ...more }, ...effects, ...inside.map((p) => ({ parentId: _id, ...p }))];
}
/** What's in something that's used only comes with it: DiceCloud keeps it inactive there. */
const waiting = (props: Raw[], parentId: string) => props.map((p, i) => ({ ...p, ...(i ? {} : { parentId }), inactive: true }));

/** A spell on the character's list, with buffs in it. */
export const spell = (name: string, level: number, buffs: Raw[] = [], more: Raw = {}): Raw[] => [
  { _id: `spell ${name}`, type: "spell", name, level, actionType: "action", target: "self", prepared: true, parentId: "p0059xxxxxxxxxxx", ...more },
  ...waiting(buffs, `spell ${name}`),
];
export const concentration = { concentration: true };
/** A feature to use, with buffs in it. */
export const action = (name: string, buffs: Raw[] = [], more: Raw = {}): Raw[] => [{ _id: `action ${name}`, type: "action", name, actionType: "bonus", target: "self", ...more }, ...waiting(buffs, `action ${name}`)];
/** A switch in a buff, and what it adds while it's on. */
export const switchFor = (name: string, on: boolean, stat: string, n: number): Raw[] => [
  { _id: `switch ${name}`, type: "toggle", name, ...(on ? { enabled: true } : { disabled: true, deactivatedBySelf: true }) },
  { _id: `switch ${name} ${stat}`, type: "effect", name, operation: "add", stats: [stat], amount: { calculation: String(n), value: n }, parentId: `switch ${name}` },
];
/** A button in a buff that takes the buff off once it has done something. */
export const lastButton = (name: string): Raw[] => [
  { _id: `button ${name}`, type: "action", name, actionType: "action", target: "singleTarget" },
  { _id: `remover ${name}`, type: "buffRemover", target: "self", targetParentBuff: true, parentId: `button ${name}`, inactive: true },
];

const ASKED: Record<string, string> = { "creatureProperties.doAction": "on", "creatureProperties.softRemove": "off", "creatureProperties.restore": "back" };

export class FakeDiceCloud {
  /** What it was asked for: "on Shield", "off Shield", "back Shield". */
  readonly asked: string[] = [];
  /** Why it does nothing it's asked for, while it doesn't. */
  trouble?: string;
  /** What it puts on somebody is only sent with `deliver()`. */
  late = false;
  private readonly raw = rawFixture() as unknown as { creatureProperties: Raw[] };
  private paused = false;
  private onItsWay: string[] = [];
  private copies = 0;

  constructor(...things: Raw[][]) {
    const more = things.flat();
    // (Its own Shield has nothing in it, and there's a buff on it already)
    this.raw.creatureProperties = this.props.filter((p) => p.type !== "buff" && !more.some((m) => m.type === p.type && m.name === p.name));
    more.forEach((p, i) => this.props.push({ tags: [], root, left: 200 + i, right: 200.5 + i, ...p }));
    this.count();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(this.raw), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
    vi.spyOn(DiceCloudLive.prototype, "call").mockImplementation(async (method, params) => {
      const what = ASKED[method];
      if (!what) return;
      const id = (params.actionId ?? params._id) as string;
      this.asked.push(`${what} ${this.prop(id).name}`);
      await Promise.resolve();
      if (this.trouble) throw new Error(this.trouble);
      if (this.paused) return new Promise(() => undefined);
      if (what !== "on") this.remove(id, what === "off");
      else if (this.late) this.onItsWay.push(id);
      else this.putOn(id);
    });
  }

  private get props() {
    return this.raw.creatureProperties;
  }
  private prop(id: string): Raw {
    const p = this.props.find((x) => x._id === id);
    if (!p) throw new Error(`No property ${id}`);
    return p;
  }
  private inside(id: string): Raw[] {
    return this.props.filter((p) => p.parentId === id).flatMap((p) => [p, ...this.inside(p._id)]);
  }

  private putOn(id: string) {
    const all = [this.prop(id), ...this.inside(id)];
    const n = ++this.copies;
    // What's in a button only comes with using it, and a switch that's off keeps what's in it off as well
    const off = all.filter((p) => p.type === "toggle" && p.disabled);
    const still = [...off, ...[...off, ...all.filter((p) => p.type === "action")].flatMap((p) => this.inside(p._id))];
    for (const p of all) {
      this.props.push({ ...structuredClone(p), _id: `${p._id} ${n}`, parentId: p._id === id ? undefined : `${p.parentId} ${n}`, inactive: still.includes(p) || undefined, left: 1000 * n + all.indexOf(p), right: 1000 * n + all.indexOf(p) + 0.5 });
    }
    this.count();
  }
  private remove(id: string, removed: boolean) {
    for (const p of [this.prop(id), ...this.inside(id)]) p.removed = removed || undefined;
    this.count();
  }

  /** The numbers, with what's on the character. */
  private count() {
    for (const a of this.props) {
      const on = this.props.filter((e) => e.type === "effect" && !e.inactive && !e.removed && e.stats.includes(a.variableName));
      if (a.type !== "attribute" || (!on.length && !a.effects)) continue;
      const own = Number(a.baseValue.calculation);
      a.baseValue = { ...a.baseValue, value: own };
      a.effects = on.map(({ _id, name, operation, amount }) => ({ _id, name, operation, amount: { value: amount.value } }));
      a.total = own + on.reduce((sum, e) => sum + e.amount.value, 0);
      a.value = a.total - (a.damage ?? 0);
    }
  }

  /** The buffs on the character. */
  on(): string[] {
    return this.props.filter((p) => p.type === "buff" && !p.parentId && !p.removed).map((p) => p.name);
  }
  /** Somebody puts one on in DiceCloud itself... */
  add(name: string) {
    this.putOn(`buff ${name}`);
  }
  /** ...or takes it off there. */
  takeOff(name: string) {
    this.remove(this.props.find((p) => p.type === "buff" && !p.parentId && !p.removed && p.name === name)!._id, true);
  }
  /** It does nothing until the function that's returned is called, and then it's too late for what it was asked for meanwhile. */
  pause(): () => void {
    this.paused = true;
    return () => void (this.paused = false);
  }
  /** What was late is there. */
  deliver() {
    this.late = false;
    this.onItsWay.splice(0).forEach((id) => this.putOn(id));
  }

  /** The character's sheet, as its player has it open. */
  async sheet({ settings = {}, account = PLAYER }: { settings?: Partial<Settings>; account?: Account | null } = {}): Promise<CharacterStore> {
    const store = new CharacterStore(ID, { settings: { ...DEFAULT_SETTINGS, writeBack: true, ...settings }, account: account ?? undefined });
    open.add(store);
    await store.load({ live: false });
    return store;
  }
  /** It has done what it was asked for, and these sheets have heard of it. */
  async answers(...sheets: CharacterStore[]) {
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 12));
      for (const s of sheets) await s.refresh();
    }
  }
}

/** Sheets that are open: one that's left open goes on looking after the character in the next test. */
const open = new Set<CharacterStore>();
export function closeSheets() {
  for (const s of open) s.dispose();
  open.clear();
}

/** The player logs in. */
export const logIn = (store: CharacterStore) => store.updateAccount(PLAYER);

/**
 * Cast a spell or use a feature, as the sheet's page does it. `on`: what the
 * player says when the window asks who it's on ("us": the character too, and
 * the turn order has it for all of them). Left out, nobody says it.
 */
export async function cast(store: CharacterStore, name: string, on?: "me" | "a friend" | "us") {
  const found = store.char!.props.filter((p) => p.name === name && (p.type === "spell" || p.type === "action"));
  const prop = found.find((p) => !p.inactive) ?? found[0];
  const job: RollJob = prop.type === "spell" ? { kind: "cast", propId: prop._id, options: { withoutSlot: true } } : { kind: "action", propId: prop._id };
  const done = await makeRoll({ store, player: { id: "p1", name: "Pim", color: "#f00" }, job, chosen: 0, visibility: "public", situation: store.counted(), roller: new ScriptedRoller({}), choose: async (o) => [o[0].id] });
  const follow = followOf(done.after, done.card, store);
  if (follow && (on === "a friend" || on === "us")) store.putOnSomebody({ name: follow.def.name, pick: follow.start.pick }, on === "us");
  else if (follow && (on || follow.how !== "ask")) await putSelf(follow, { character: ID, name: "Thorin" }, { role: "PLAYER", store });
  else store.keepTime();
}
