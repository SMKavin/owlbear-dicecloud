import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, WebSocket as WsSocket } from "ws";
import { rawFixture } from "./helpers";
import { DdpClient } from "../src/dicecloud/ddp";
import { DiceCloudLive } from "../src/dicecloud/live";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import type { ApiCreatureResponse } from "../src/dicecloud/types";

/** Libraries the logged-in player can use, for the library search. */
const LIBRARIES = [
  { _id: "libTLoE00000000001", name: "Tameran's Library of Everything" },
  { _id: "libHomebrew0000001", name: "Homebrew" },
];
const inLib = (lib: number, ...parents: string[]) => [
  { collection: "libraries", id: LIBRARIES[lib]._id },
  ...parents.map((id) => ({ collection: "libraryNodes", id })),
];
const NODES: any[] = [
  { _id: "nodeFireball00001", type: "spell", name: "Fireball", level: 3, school: "evocation", searchable: true, ancestors: inLib(0), parent: inLib(0)[0], order: 1, description: { text: "A bright streak flashes..." } },
  { _id: "nodeFbDamage00001", type: "damage", amount: { calculation: "8d6" }, ancestors: inLib(0, "nodeFireball00001"), parent: { collection: "libraryNodes", id: "nodeFireball00001" }, order: 2 },
  { _id: "nodeFireBolt00001", type: "spell", name: "Fire Bolt", level: 0, school: "evocation", searchable: true, ancestors: inLib(0), parent: inLib(0)[0], order: 3 },
  { _id: "nodeShield0000001", type: "spell", name: "Shield", level: 1, school: "abjuration", searchable: true, ancestors: inLib(0), parent: inLib(0)[0], order: 4 },
  { _id: "nodeRope000000001", type: "item", name: "Rope, hempen (50 feet)", weight: 10, value: 1, searchable: true, ancestors: inLib(0), parent: inLib(0)[0], order: 5 },
  // Not opted in to search
  { _id: "nodeSecret0000001", type: "spell", name: "Fire Secret", searchable: false, ancestors: inLib(0), parent: inLib(0)[0], order: 6 },
  { _id: "nodeSlowFall00001", type: "spell", name: "Slow Fall", level: 1, searchable: true, ancestors: inLib(0), parent: inLib(0)[0], order: 8 },
  { _id: "nodeFirestorm0001", type: "spell", name: "Firestorm", level: 7, searchable: true, libraryTags: ["fire"], ancestors: inLib(1), parent: inLib(1)[0], order: 7 },
];

/** A tiny stand-in for DiceCloud's Meteor server speaking DDP. */
function startMockDiceCloud() {
  const data = rawFixture();
  const props = new Map<string, any>(data.creatureProperties.map((p: any) => [p._id, p]));
  const calls: { method: string; params: any[]; userId?: string }[] = [];
  let rateLimitOnce = true;
  const wss = new WebSocketServer({ port: 0 });
  const sockets = new Set<WsSocket>();

  wss.on("connection", (ws) => {
    sockets.add(ws);
    let userId: string | undefined;
    const send = (msg: unknown) => ws.send(JSON.stringify(msg));
    /** searchLibraryNodes subscriptions on this connection, with their subscription data */
    const searches = new Map<string, { data: Record<string, any>; published: Set<string>; countAll?: number; libraries: boolean }>();
    const runSearch = (subId: string) => {
      const search = searches.get(subId)!;
      const { type, searchTerm, limit } = search.data;
      let matches = type && userId ? NODES.filter((n) => n.searchable && (n.type === type || n.slotFillerType === type) && !n.removed) : [];
      if (searchTerm) {
        const re = new RegExp(String(searchTerm).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        matches = matches.filter((n) => re.test(n.name) || (n.libraryTags ?? []).includes(searchTerm));
      }
      matches.sort((a, b) => a.ancestors[0].id.localeCompare(b.ancestors[0].id) || a.name.localeCompare(b.name) || a.order - b.order);
      const shown = matches.slice(0, limit || 32);
      if (type && !search.libraries) {
        search.libraries = true;
        for (const { _id, ...lib } of LIBRARIES) send({ msg: "added", collection: "libraries", id: _id, fields: lib });
      }
      // The real publication sets countAll first, and only sends it when it changed
      if (type && search.countAll !== matches.length) {
        search.countAll = matches.length;
        send({ msg: "changed", collection: "_subscriptionData", id: subId, fields: { countAll: matches.length } });
      }
      const keep = new Set(shown.map((n) => n._id));
      for (const id of [...search.published]) {
        if (keep.has(id)) continue;
        search.published.delete(id);
        send({ msg: "removed", collection: "libraryNodes", id });
      }
      for (const { _id, ...fields } of shown) {
        if (search.published.has(_id)) continue;
        search.published.add(_id);
        send({ msg: "added", collection: "libraryNodes", id: _id, fields: { ...fields, _searchResult: true } });
      }
    };
    const changed = (prop: any, fields: Record<string, unknown>) => {
      Object.assign(prop, fields);
      send({ msg: "changed", collection: "creatureProperties", id: prop._id, fields });
    };
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.msg === "connect") send({ msg: "connected", session: "s1" });
      if (msg.msg === "ping") send({ msg: "pong" });
      if (msg.msg === "sub" && msg.name === "singleCharacter") {
        const creature = data.creatures[0];
        const { _id, ...cfields } = creature;
        send({ msg: "added", collection: "creatures", id: _id, fields: { ...cfields, lastComputedAt: { $date: 1700000000000 } } });
        const { _id: vid, ...vfields } = data.creatureVariables;
        send({ msg: "added", collection: "creatureVariables", id: vid, fields: vfields });
        for (const p of props.values()) {
          const { _id: pid, ...pfields } = p;
          send({ msg: "added", collection: "creatureProperties", id: pid, fields: pfields });
        }
        send({ msg: "ready", subs: [msg.id] });
      }
      if (msg.msg === "sub" && msg.name === "searchLibraryNodes") {
        searches.set(msg.id, { data: {}, published: new Set(), libraries: false });
        send({ msg: "added", collection: "_subscriptionData", id: msg.id, fields: {} });
        // Like the real one: nothing, not even "ready", until a type is set
      }
      if (msg.msg === "unsub" && searches.has(msg.id)) {
        for (const id of searches.get(msg.id)!.published) send({ msg: "removed", collection: "libraryNodes", id });
        searches.delete(msg.id);
        send({ msg: "removed", collection: "_subscriptionData", id: msg.id });
        send({ msg: "nosub", id: msg.id });
      }
      if (msg.msg === "method") {
        calls.push({ method: msg.method, params: msg.params, userId });
        const reply = (result: unknown) => {
          send({ msg: "result", id: msg.id, result });
          send({ msg: "updated", methods: [msg.id] });
        };
        const fail = (error: string, reason: string, details?: unknown) =>
          send({ msg: "result", id: msg.id, error: { error, reason, details, message: reason } });
        switch (msg.method) {
          case "login":
            if (msg.params[0]?.resume === "good-token") {
              userId = "ownerUserIdxxxxxx";
              reply({ id: userId, token: "good-token", tokenExpires: { $date: 1900000000000 } });
            } else fail("403", "You've been logged out by the server. Please log in again.");
            break;
          // The methods dicecloud.com (DiceCloud 2.0.55) has, with its rules
          case "creatureProperties.damage": {
            if (!userId) return fail("403", "Permission denied");
            const { _id, operation, value } = msg.params[0];
            const prop = props.get(_id);
            if (!prop) return fail("Damage property failed", "Property doesn't exist");
            const total = prop.total || 0;
            let damage: number;
            if (operation === "set") {
              damage = Math.min(Math.max(total - value, 0), total);
            } else {
              let increment = value;
              if (increment > (prop.value || 0)) increment = prop.value || 0;
              if (-increment > (prop.damage || 0)) increment = -(prop.damage || 0);
              damage = (prop.damage || 0) + increment;
            }
            changed(prop, { damage, value: total - damage });
            reply(undefined);
            break;
          }
          case "creature.methods.rest": {
            if (!userId) return fail("403", "Permission denied");
            const { restType } = msg.params[0];
            const resets = restType === "longRest" ? ["shortRest", "longRest"] : ["shortRest"];
            for (const prop of props.values()) {
              if (prop.inactive || !resets.includes(prop.reset)) continue;
              if (prop.type === "attribute" && prop.damage) changed(prop, { damage: 0, value: prop.total });
              if ((prop.type === "action" || prop.type === "spell") && prop.usesUsed) changed(prop, { usesUsed: 0 });
            }
            reply(undefined);
            break;
          }
          case "creatureProperties.doAction": {
            if (!userId) return fail("403", "Permission denied");
            const { actionId } = msg.params[0];
            const prop = props.get(actionId);
            if (!prop) return fail("500", "Internal server error");
            if (prop.type === "buff") {
              // DiceCloud copies the buff onto the character as an active property
              const copy = { ...prop, _id: `applied${prop._id}`.slice(0, 17), inactive: false, deactivatedByAncestor: false, parentId: undefined, parent: { collection: "creatures", id: "TestCreature12345" } };
              props.set(copy._id, copy);
              const { _id: cid, ...cfields } = copy;
              send({ msg: "added", collection: "creatureProperties", id: cid, fields: cfields });
            }
            reply(undefined);
            break;
          }
          case "creatureProperties.flipToggle": {
            const prop = props.get(msg.params[0]._id);
            if (!prop || (!prop.enabled && !prop.disabled)) return fail("Computed toggle", "Can't flip a toggle that is computed");
            changed(prop, { enabled: !prop.enabled, disabled: !prop.disabled });
            reply(undefined);
            break;
          }
          case "_subscriptionDataSet": {
            // peerlibrary:subscription-data: [subscriptionId, path, value]; no value unsets it.
            // The id must look like Meteor's Random.id(), or check() fails
            const [subId, path, ...rest] = msg.params;
            if (!/^[23456789ABCDEFGHJKLMNPQRSTWXYZabcdefghijkmnopqrstuvwxyz]{17}$/.test(subId)) {
              send({ msg: "result", id: msg.id, error: { isClientSafe: true, error: 400, reason: "Match failed", message: "Match failed [400]", errorType: "Meteor.Error" } });
              break;
            }
            const search = searches.get(subId);
            if (search) {
              if (!rest.length) {
                delete search.data[path];
                send({ msg: "changed", collection: "_subscriptionData", id: subId, cleared: [path] });
              } else {
                search.data[path] = rest[0];
                send({ msg: "changed", collection: "_subscriptionData", id: subId, fields: { [path]: rest[0] } });
              }
              // A slow search (a big library): the matches come a while after the reply
              if (/slow/i.test(String(search.data.searchTerm ?? ""))) setTimeout(() => searches.has(subId) && runSearch(subId), 800);
              else runSearch(subId);
            }
            reply(undefined);
            break;
          }
          case "creatureProperties.insertPropertyFromLibraryNode": {
            if (!userId) return fail("403", "Permission denied");
            const { nodeIds, parentRef, order } = msg.params[0];
            const parentAncestors =
              parentRef.collection === "creatures" ? [parentRef] : [...(props.get(parentRef.id)?.ancestors ?? [{ collection: "creatures", id: "TestCreature12345" }]), parentRef];
            let rootId: string | undefined;
            for (const nodeId of nodeIds) {
              const node = NODES.find((n) => n._id === nodeId);
              if (!node) return fail("Insert property from library failed", `No library document with id '${nodeId}' was found`);
              const tree = [node, ...NODES.filter((n) => n.ancestors.some((a: any) => a.id === nodeId))];
              const ids = new Map(tree.map((n, i) => [n._id, `cp${props.size}${i}${nodeId}`.slice(0, 17)]));
              for (const n of tree) {
                const { searchable: _s, ...rest } = n;
                const inner = n.ancestors.filter((a: any) => a.collection === "libraryNodes" && ids.has(a.id)).map((a: any) => ({ collection: "creatureProperties", id: ids.get(a.id) }));
                const copy = {
                  ...rest,
                  _id: ids.get(n._id),
                  libraryNodeId: n._id,
                  parent: n === node ? parentRef : { collection: "creatureProperties", id: ids.get(n.parent.id) },
                  ancestors: [...parentAncestors, ...inner],
                  order: n === node ? (order ?? 999) : n.order,
                  dirty: true,
                };
                props.set(copy._id!, copy);
                const { _id: cid, ...cfields } = copy;
                send({ msg: "added", collection: "creatureProperties", id: cid, fields: cfields });
              }
              rootId = ids.get(nodeId);
            }
            reply(rootId);
            break;
          }
          case "creatureProperties.insert": {
            if (!userId) return fail("403", "Permission denied");
            const { creatureProperty, parentRef } = msg.params[0];
            // The schema requires a type and an order
            if (!creatureProperty?.type) return fail("validation-error", "Type is required");
            if (typeof creatureProperty.order !== "number") return fail("validation-error", "Order is required");
            const id = `new${props.size}`.padEnd(17, "x");
            const ancestorsOf = parentRef.collection === "creatures" ? [parentRef] : [...(props.get(parentRef.id)?.ancestors ?? []), parentRef];
            const copy = { ...creatureProperty, _id: id, parent: parentRef, ancestors: ancestorsOf, dirty: true };
            props.set(id, copy);
            const { _id: nid, ...nfields } = copy;
            send({ msg: "added", collection: "creatureProperties", id: nid, fields: nfields });
            reply(id);
            break;
          }
          case "creatureProperties.restore": {
            const prop = props.get(msg.params[0]._id);
            delete prop.removed;
            send({ msg: "changed", collection: "creatureProperties", id: prop._id, cleared: ["removed"] });
            reply(undefined);
            break;
          }
          case "creatures.update": {
            const { _id, path, value } = msg.params[0];
            if (!["name", "alignment", "gender", "picture", "avatarPicture", "color", "settings"].includes(path[0])) {
              return fail("Creatures.methods.update.denied", "This field can't be updated using this method");
            }
            const creature = data.creatures[0] as any;
            if (value === null || value === undefined) {
              delete creature[path[0]];
              send({ msg: "changed", collection: "creatures", id: _id, cleared: [path[0]] });
            } else {
              creature[path[0]] = value;
              send({ msg: "changed", collection: "creatures", id: _id, fields: { [path[0]]: value } });
            }
            reply(undefined);
            break;
          }
          case "creatureProperties.softRemove": {
            const prop = props.get(msg.params[0]._id);
            changed(prop, { removed: true });
            reply(undefined);
            break;
          }
          case "creatureProperties.update": {
            const { _id, path, value } = msg.params[0];
            if (["type", "order", "parent", "ancestors", "damage"].includes(path[0])) {
              return fail("Permission denied", "This property can't be updated directly");
            }
            const prop = props.get(_id);
            // A path like ["summary", "text"] sets inside the field; no value unsets it
            if (path.length === 2) {
              const field = { ...(prop[path[0]] ?? {}) };
              if (value === null || value === undefined) delete field[path[1]];
              else field[path[1]] = value;
              changed(prop, { [path[0]]: field });
            } else if (value === null || value === undefined) {
              delete prop[path[0]];
              send({ msg: "changed", collection: "creatureProperties", id: _id, cleared: [path[0]] });
            } else {
              changed(prop, { [path[0]]: value });
            }
            reply(undefined);
            break;
          }
          case "creatureProperties.adjustQuantity": {
            if (rateLimitOnce) {
              rateLimitOnce = false;
              return fail("too-many-requests", "Error, too many requests. Please slow down.", { timeToReset: 50 });
            }
            const { _id, operation, value } = msg.params[0];
            const prop = props.get(_id);
            // "increment" takes the amount to remove, like DiceCloud
            const quantity = operation === "set" ? value : Math.max(0, (prop.quantity || 0) - value);
            changed(prop, { quantity });
            reply(undefined);
            break;
          }
          case "creatureProperties.neverAnswered":
            break;
          default:
            fail("404", `Method '${msg.method}' not found`);
        }
      }
    });
    ws.on("close", () => sockets.delete(ws));
  });

  const port = (wss.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    props,
    dropConnections: () => sockets.forEach((s) => s.terminate()),
    connections: () => sockets.size,
    close: () => new Promise<void>((r) => wss.close(() => r())),
  };
}

let server: ReturnType<typeof startMockDiceCloud> | undefined;
let live: DiceCloudLive | undefined;
afterEach(async () => {
  live?.close();
  await server?.close();
  server = undefined;
  live = undefined;
});

const waitFor = async (check: () => boolean, ms = 3000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe("DiceCloud live connection (DDP)", () => {
  it("subscribes to a character and receives live changes", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const updates: ApiCreatureResponse[] = [];
    const stop = await live.watch("TestCreature12345", (d) => updates.push(d), { token: "good-token" });
    await waitFor(() => updates.length > 0);
    const first = normalizeCharacter(updates[updates.length - 1]);
    expect(first.props.length).toBe(server.props.size);
    expect(first.creature.name).toBe("Thorin Testbeard");
    expect(first.creature.lastComputedAt).toBe(1700000000000);
    expect(first.variables.strength._propId).toBeTruthy();

    // Damage the hit points with DiceCloud's damage method
    const hp = first.props.find((p) => p.variableName === "hitPoints")!;
    await live.damageAttribute(hp._id, "increment", 5, "good-token");
    const call = server.calls.find((c) => c.method === "creatureProperties.damage")!;
    expect(call.userId).toBe("ownerUserIdxxxxxx");
    expect(call.params[0]).toEqual({ _id: hp._id, operation: "increment", value: 5 });
    await waitFor(() => normalizeCharacter(updates[updates.length - 1]).byId.get(hp._id)!.damage === 15);
    stop();
  });

  it("retries when DiceCloud's rate limiter says to slow down", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const arrows = [...server.props.values()].find((p) => p.name === "Arrow");
    await live.adjustQuantity(arrows._id, -3, "good-token");
    const attempts = server.calls.filter((c) => c.method === "creatureProperties.adjustQuantity");
    expect(attempts.length).toBe(2);
    expect(attempts[1].params[0]).toEqual({ _id: arrows._id, operation: "increment", value: 3 });
    expect(server.props.get(arrows._id).quantity).toBe(17);
  });

  it("rejects writes with a bad token", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const hp = [...server.props.values()].find((p) => p.variableName === "hitPoints");
    await expect(live.damageAttribute(hp._id, "increment", 1, "bad-token")).rejects.toThrow(/logged out/);
  });

  it("reconnects, logs back in and resubscribes after the connection drops", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const updates: ApiCreatureResponse[] = [];
    await live.watch("TestCreature12345", (d) => updates.push(d), { token: "good-token" });
    await waitFor(() => updates.length > 0);
    const before = updates.length;
    server.dropConnections();
    await waitFor(() => server!.calls.filter((c) => c.method === "login").length >= 2, 5000);
    await waitFor(() => updates.length > before, 5000);
    expect(normalizeCharacter(updates[updates.length - 1]).props.length).toBe(server.props.size);
    // writes still work on the new connection
    const sw = [...server.props.values()].find((p) => p.name === "Second Wind");
    await live.updateProperty(sw._id, ["usesUsed"], 1, "good-token");
    expect(server.props.get(sw._id).usesUsed).toBe(1);
  });

  it("hangs up after a while without calls, and connects again for the next one", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url).hangUpWhenIdle(60);
    const sw = [...server.props.values()].find((p) => p.name === "Second Wind");
    await live.updateProperty(sw._id, ["usesUsed"], 1, "good-token");
    await waitFor(() => server!.connections() === 0, 3000);
    await live.updateProperty(sw._id, ["usesUsed"], 0, "good-token");
    expect(server.props.get(sw._id).usesUsed).toBe(0);
    // Not while a character is being watched
    await live.watch("TestCreature12345", () => undefined, { token: "good-token" });
    await live.updateProperty(sw._id, ["usesUsed"], 1, "good-token");
    await new Promise((r) => setTimeout(r, 200));
    expect(server.connections()).toBe(1);
  });

  it("tells whoever is waiting for an answer when it's closed", async () => {
    server = startMockDiceCloud();
    const ddp = new DdpClient(server.url);
    await ddp.connect();
    const waiting = ddp.call("creatureProperties.neverAnswered", {});
    waiting.catch(() => undefined);
    await waitFor(() => server!.calls.some((c) => c.method === "creatureProperties.neverAnswered"));
    ddp.close();
    await expect(waiting).rejects.toThrow(/closed/);
    await waitFor(() => server!.connections() === 0, 3000);
  });

  it("uses only methods that dicecloud.com has", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const updates: ApiCreatureResponse[] = [];
    await live.watch("TestCreature12345", (d) => updates.push(d), { token: "good-token" });
    await waitFor(() => updates.length > 0);
    const props = [...server.props.values()];
    const rage = props.find((p) => p.type === "buff")!;
    await live.doAction("TestCreature12345", rage._id, "good-token");
    expect(server.calls.find((c) => c.method === "creatureProperties.doAction")!.params[0]).toEqual({
      actionId: rage._id,
      targetIds: ["TestCreature12345"],
    });
    await waitFor(() => normalizeCharacter(updates[updates.length - 1]).props.some((p) => p.type === "buff" && !p.inactive && p.name === rage.name));
    await live.rest("TestCreature12345", "longRest", "good-token");
    expect(server.calls.find((c) => c.method === "creature.methods.rest")!.params[0]).toEqual({ creatureId: "TestCreature12345", restType: "longRest" });
    // nothing was sent to methods the live server doesn't have
    expect(server.calls.filter((c) => c.method !== "login" && !c.method.startsWith("creatureProperties.") && c.method !== "creature.methods.rest")).toEqual([]);
  });

  it("fails cleanly when there's no live server", async () => {
    live = new DiceCloudLive("http://127.0.0.1:9");
    await expect(live.watch("TestCreature12345", () => undefined)).rejects.toThrow();
    expect(live.status).toBe("failed");
  });
});

describe("adding and editing through DiceCloud's own methods", () => {
  const ddpOf = (l: DiceCloudLive) => (l as any).ddp as import("../src/dicecloud/ddp").DdpClient;

  it("searches the player's libraries as DiceCloud's add dialog does", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    await live.watch("TestCreature12345", () => undefined, { token: "good-token" });
    const search = await live.searchLibrary("TestCreature12345", "good-token");
    await search.set({ type: "spell", searchTerm: "" });
    await waitFor(() => !search.searching && search.results.length === 5);
    // Sorted by library, then name; nodes not opted in to search never show
    expect(search.results[0]).toMatchObject({ name: "Firestorm", libraryName: "Homebrew", type: "spell" });
    expect(search.results.map((r) => r.name).sort()).toEqual(["Fire Bolt", "Fireball", "Firestorm", "Shield", "Slow Fall"]);
    expect(search.countAll).toBe(5);
    // The subscription id is one DiceCloud accepts (it refuses others with "Match failed")
    expect(search.subId).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTWXYZabcdefghijkmnopqrstuvwxyz]{17}$/);
    await search.set({ searchTerm: "fire" });
    await waitFor(() => !search.searching && search.results.length === 3);
    expect(search.results.map((r) => r.name).sort()).toEqual(["Fire Bolt", "Fireball", "Firestorm"]);
    // The count didn't change for this one ("shiel" and "shield" both have one): still settles
    await search.set({ searchTerm: "shield" });
    await waitFor(() => !search.searching && search.results.length === 1);
    await search.set({ searchTerm: "shiel" });
    await waitFor(() => !search.searching, 4000);
    expect(search.results.map((r) => r.name)).toEqual(["Shield"]);
    await search.set({ limit: 64 });
    await search.set({ limit: undefined });
    // What went over the wire: the type first, and no value to unset
    expect(server.calls.filter((c) => c.method === "_subscriptionDataSet").map((c) => c.params)).toEqual([
      [search.subId, "type", "spell"],
      [search.subId, "searchTerm", "fire"],
      [search.subId, "searchTerm", "shield"],
      [search.subId, "searchTerm", "shiel"],
      [search.subId, "limit", 64],
      [search.subId, "limit"],
    ]);
    search.stop();
    await waitFor(() => ddpOf(live!).collection("libraryNodes").size === 0);
  });

  it("finishes a search as soon as the matches stop changing, and narrows them while typing", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    await live.watch("TestCreature12345", () => undefined, { token: "good-token" });
    const search = await live.searchLibrary("TestCreature12345", "good-token");
    await search.set({ type: "spell", searchTerm: "bolt" });
    await waitFor(() => !search.searching && search.results.length === 1);
    // One match swapped for another: the count stays at 1, so only the matches say it's done
    const started = Date.now();
    await search.set({ searchTerm: "shield" });
    await waitFor(() => !search.searching, 4000);
    expect(Date.now() - started).toBeLessThan(1500);
    expect(search.results.map((r) => r.name)).toEqual(["Shield"]);
    // What's already here narrows at once, before DiceCloud is asked
    await search.set({ searchTerm: "fire" });
    await waitFor(() => !search.searching && search.results.length === 3);
    expect(search.matching("spell", "fire b").map((r) => r.name)).toEqual(["Fire Bolt"]);
    expect(search.matching("spell", "FIREBALL").map((r) => r.name)).toEqual(["Fireball"]);
    expect(search.matching("item", "fire")).toEqual([]);
    expect(search.matching(undefined, "fire")).toEqual([]);
    // A slow search isn't over when DiceCloud sends back the search term, only when the matches come
    await search.set({ searchTerm: "slow" });
    await new Promise((r) => setTimeout(r, 600));
    expect(search.searching).toBe(true);
    await waitFor(() => !search.searching, 4000);
    expect(search.results.map((r) => r.name)).toEqual(["Slow Fall"]);
    search.stop();
  });

  it("keeps searching after the connection drops", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    await live.watch("TestCreature12345", () => undefined, { token: "good-token" });
    const search = await live.searchLibrary("TestCreature12345", "good-token");
    await search.set({ type: "item", searchTerm: "rope" });
    await waitFor(() => search.results.length === 1);
    const sets = () => server!.calls.filter((c) => c.method === "_subscriptionDataSet");
    expect(sets()).toHaveLength(2);
    server.dropConnections();
    // DiceCloud forgot the search with the old connection: it's sent again on the new one
    await waitFor(() => sets().length === 4, 6000);
    expect(sets().slice(2).map((c) => c.params.slice(1))).toEqual([
      ["type", "item"],
      ["searchTerm", "rope"],
    ]);
    await waitFor(() => search.results.length === 1 && search.results[0].name === "Rope, hempen (50 feet)");
    search.stop();
  });

  it("copies a library node, with what's inside it, into a spell list", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const updates: ApiCreatureResponse[] = [];
    await live.watch("TestCreature12345", (d) => updates.push(d), { token: "good-token" });
    const list = { collection: "creatureProperties" as const, id: "p0059xxxxxxxxxxx" };
    const id = await live.insertFromLibrary("nodeFireball00001", list, 12.5, "good-token");
    expect(server.calls.find((c) => c.method === "creatureProperties.insertPropertyFromLibraryNode")!.params[0]).toEqual({
      nodeIds: ["nodeFireball00001"],
      parentRef: list,
      order: 12.5,
    });
    await waitFor(() => !!updates.length && normalizeCharacter(updates[updates.length - 1]).byId.has(id));
    const char = normalizeCharacter(updates[updates.length - 1]);
    expect(char.byId.get(id)).toMatchObject({ name: "Fireball", type: "spell", parentId: "p0059xxxxxxxxxxx", libraryNodeId: "nodeFireball00001" });
    expect(char.props.filter((p) => p.parentId === id).map((p) => p.type)).toEqual(["damage"]);
    // No order: DiceCloud puts it last
    await live.insertFromLibrary("nodeRope000000001", { collection: "creatures", id: "TestCreature12345" }, undefined, "good-token");
    expect(server.calls.filter((c) => c.method === "creatureProperties.insertPropertyFromLibraryNode")[1].params[0]).toEqual({
      nodeIds: ["nodeRope000000001"],
      parentRef: { collection: "creatures", id: "TestCreature12345" },
    });
  });

  it("adds, edits, removes and restores a note, and edits the character's details", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const updates: ApiCreatureResponse[] = [];
    await live.watch("TestCreature12345", (d) => updates.push(d), { token: "good-token" });
    const last = () => normalizeCharacter(updates[updates.length - 1]);
    const root = { collection: "creatures" as const, id: "TestCreature12345" };
    // DiceCloud's schema wants an order
    await expect(live.insertProperty({ type: "note", name: "No order" }, root, "good-token")).rejects.toThrow("Order is required");
    const id = await live.insertProperty({ type: "note", name: "Plans", summary: { text: "Find the ring" }, tags: [], order: 3.5 }, root, "good-token");
    await waitFor(() => last().byId.get(id)?.summary?.text === "Find the ring");
    await live.updateProperty(id, ["summary", "text"], "Find the ring, then run", "good-token");
    await live.updateProperty(id, ["name"], "Plans (secret)", "good-token");
    await waitFor(() => last().byId.get(id)?.summary?.text === "Find the ring, then run" && last().byId.get(id)?.name === "Plans (secret)");
    await live.updateProperty(id, ["summary", "text"], null, "good-token");
    await waitFor(() => last().byId.get(id)?.summary?.text === undefined);
    await live.removeProperty(id, "good-token");
    await waitFor(() => !last().byId.has(id));
    await live.restoreProperty(id, "good-token");
    await waitFor(() => last().byId.has(id));
    await live.updateCreature("TestCreature12345", ["alignment"], "Chaotic Good", "good-token");
    await waitFor(() => last().creature.alignment === "Chaotic Good");
    await live.updateCreature("TestCreature12345", ["gender"], null, "good-token");
    await waitFor(() => last().creature.gender === undefined);
    await expect(live.updateCreature("TestCreature12345", ["owner"], "someone", "good-token")).rejects.toThrow("can't be updated");
  });
});
