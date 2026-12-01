import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
const behaviour = { throwOnMake: false, throwOnSet: false, throwOnDelete: false };

class AsyncEntry {
  private readonly key: string;
  constructor(service: string, account: string) {
    if (behaviour.throwOnMake) throw new Error("no keychain");
    this.key = `${service}/${account}`;
  }
  async getPassword() {
    return store.get(this.key) ?? null;
  }
  async setPassword(password: string) {
    if (behaviour.throwOnSet) throw new Error("locked");
    store.set(this.key, password);
  }
  async deletePassword() {
    if (behaviour.throwOnDelete) throw new Error("locked");
    return store.delete(this.key);
  }
}

const keychain = async (module: unknown) => {
  vi.resetModules();
  vi.doMock("@napi-rs/keyring", () => module);
  return import("./keychain.js");
};

beforeEach(() => {
  store.clear();
  behaviour.throwOnMake = false;
  behaviour.throwOnSet = false;
  behaviour.throwOnDelete = false;
});

afterEach(() => {
  vi.doUnmock("@napi-rs/keyring");
});

describe("the session keychain", () => {
  it("keeps a server's session and the list of servers signed in to", async () => {
    const { forgetSession, inNode, loadSession, saveSession } = await keychain({ AsyncEntry });
    expect(inNode()).toBe(true);
    await expect(loadSession("https://a.example")).resolves.toBeNull();
    await expect(saveSession("https://a.example", { session_id: "s1", refresh_token: "r1" })).resolves.toBe(true);
    await expect(saveSession("https://b.example", { session_id: "s2", refresh_token: "r2" })).resolves.toBe(true);
    await expect(saveSession("https://a.example", { session_id: "s3", refresh_token: "r3" })).resolves.toBe(true);
    await expect(loadSession("https://a.example")).resolves.toEqual({ session_id: "s3", refresh_token: "r3" });
    expect(JSON.parse(store.get("misty-session/servers")!)).toEqual(["https://a.example", "https://b.example"]);
    await forgetSession("https://a.example");
    await forgetSession("https://c.example");
    await expect(loadSession("https://a.example")).resolves.toBeNull();
    expect(JSON.parse(store.get("misty-session/servers")!)).toEqual(["https://b.example"]);
  });

  it("reads only a session that has a refresh token", async () => {
    const { loadSession } = await keychain({ AsyncEntry });
    store.set("misty-session/x", JSON.stringify({ refresh_token: "r" }));
    store.set("misty-session/y", JSON.stringify({ session_id: "s", refresh_token: "" }));
    store.set("misty-session/z", "{not json");
    store.set("misty-session/w", "7");
    await expect(loadSession("x")).resolves.toEqual({ session_id: "", refresh_token: "r" });
    await expect(loadSession("y")).resolves.toBeNull();
    await expect(loadSession("z")).resolves.toBeNull();
    await expect(loadSession("w")).resolves.toBeNull();
  });

  it("starts the server list again when it can't be read", async () => {
    const { saveSession } = await keychain({ AsyncEntry });
    store.set("misty-session/servers", "{oops");
    await saveSession("a", { session_id: "s", refresh_token: "r" });
    expect(JSON.parse(store.get("misty-session/servers")!)).toEqual(["a"]);
    store.set("misty-session/servers", JSON.stringify({ not: "a list" }));
    await saveSession("b", { session_id: "s", refresh_token: "r" });
    expect(JSON.parse(store.get("misty-session/servers")!)).toEqual(["b"]);
  });

  it("says it couldn't keep the session when the keychain refuses", async () => {
    const { forgetSession, saveSession } = await keychain({ AsyncEntry });
    behaviour.throwOnSet = true;
    await expect(saveSession("a", { session_id: "s", refresh_token: "r" })).resolves.toBe(false);
    behaviour.throwOnSet = false;
    await saveSession("a", { session_id: "s", refresh_token: "r" });
    behaviour.throwOnDelete = true;
    await expect(forgetSession("a")).resolves.toBeUndefined();
    expect(store.has("misty-session/a")).toBe(true);
  });

  it("does without a keychain where the keyring can't open an entry", async () => {
    const { forgetSession, loadSession, saveSession } = await keychain({ AsyncEntry });
    behaviour.throwOnMake = true;
    await expect(loadSession("a")).resolves.toBeNull();
    await expect(saveSession("a", { session_id: "s", refresh_token: "r" })).resolves.toBe(false);
    await expect(forgetSession("a")).resolves.toBeUndefined();
    expect(store.size).toBe(0);
  });

  it("does without a keychain where the keyring module has none", async () => {
    const { loadSession, saveSession } = await keychain({ AsyncEntry: undefined });
    await expect(saveSession("a", { session_id: "s", refresh_token: "r" })).resolves.toBe(false);
    await expect(loadSession("a")).resolves.toBeNull();
  });

  it("does without a keychain where the keyring isn't installed", async () => {
    vi.resetModules();
    vi.doMock("@napi-rs/keyring", () => {
      throw new Error("Cannot find module");
    });
    const { saveSession } = await import("./keychain.js");
    await expect(saveSession("a", { session_id: "s", refresh_token: "r" })).resolves.toBe(false);
  });
});
