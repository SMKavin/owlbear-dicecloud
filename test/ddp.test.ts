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
          case "actions.insertAction":
            if (!userId) return fail("permission-denied", "Not logged in");
            reply("action1");
            break;
          case "actions.runAction": {
            const insert = [...calls].reverse().find((c) => c.method === "actions.insertAction")!;
            const task = insert.params[0].action.task;
            if (task.subtaskFn === "damageProp") {
              const prop = props.get(task.params.targetProp._id);
              const damage = task.params.operation === "set" ? prop.total - task.params.value : (prop.damage || 0) + task.params.value;
              changed(prop, { damage, value: prop.total - damage });
            }
            reply(undefined);
            break;
          }
          case "creatureProperties.update": {
            const { _id, path, value } = msg.params[0];
            changed(props.get(_id), { [path[0]]: value });
            reply(undefined);
            break;
          }
          case "creatureProperties.adjustQuantity": {
            if (rateLimitOnce) {
              rateLimitOnce = false;
              return fail("too-many-requests", "Error, too many requests. Please slow down.", { timeToReset: 50 });
            }
            const { _id, value } = msg.params[0];
            changed(props.get(_id), { quantity: value });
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

    // Damage the hit points through DiceCloud's action engine
    const hp = first.props.find((p) => p.variableName === "hitPoints")!;
    await live.damageAttribute("TestCreature12345", hp, "increment", 5, "good-token", "Damage");
    const insert = server.calls.find((c) => c.method === "actions.insertAction")!;
    expect(insert.userId).toBe("ownerUserIdxxxxxx");
    expect(insert.params[0].action).toMatchObject({
      creatureId: "TestCreature12345",
      results: [],
      task: { subtaskFn: "damageProp", targetIds: ["TestCreature12345"], params: { operation: "increment", value: 5, title: "Damage" } },
    });
    expect(server.calls.find((c) => c.method === "actions.runAction")!.params[0]).toEqual({ actionId: "action1", decisions: [] });
    await waitFor(() => normalizeCharacter(updates[updates.length - 1]).byId.get(hp._id)!.damage === 15);
    stop();
  });

  it("retries when DiceCloud's rate limiter says to slow down", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const arrows = [...server.props.values()].find((p) => p.name === "Arrow");
    await live.setQuantity(arrows._id, 12, "good-token");
    const attempts = server.calls.filter((c) => c.method === "creatureProperties.adjustQuantity");
    expect(attempts.length).toBe(2);
    expect(attempts[1].params[0]).toEqual({ _id: arrows._id, operation: "set", value: 12 });
    expect(server.props.get(arrows._id).quantity).toBe(12);
  });

  it("rejects writes with a bad token", async () => {
    server = startMockDiceCloud();
    live = new DiceCloudLive(server.url);
    const hp = [...server.props.values()].find((p) => p.variableName === "hitPoints");
    await expect(live.damageAttribute("TestCreature12345", hp, "increment", 1, "bad-token")).rejects.toThrow(/logged out/);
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

  it("fails cleanly when there's no live server", async () => {
    live = new DiceCloudLive("http://127.0.0.1:9");
    await expect(live.watch("TestCreature12345", () => undefined)).rejects.toThrow();
    expect(live.status).toBe("failed");
  });
});
