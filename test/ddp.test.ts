import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, WebSocket as WsSocket } from "ws";
import { rawFixture } from "./helpers";
import { DiceCloudLive } from "../src/dicecloud/live";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import type { ApiCreatureResponse } from "../src/dicecloud/types";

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
            changed(props.get(_id), { [path[0]]: value });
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
