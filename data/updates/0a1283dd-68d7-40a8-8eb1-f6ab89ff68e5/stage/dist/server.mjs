var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// lib/projects.ts
function projectId(req) {
  const id = new URL(req.url).searchParams.get("project") || "main";
  if (!validProjectId(id)) throw new Error("Invalid project");
  return id;
}
async function findProject(db2, id) {
  return await db2.prepare("SELECT id,name,model,vendor,mode,created_at AS createdAt FROM projects WHERE id=?").bind(id).first() || (id === "main" ? MAIN_PROJECT : null);
}
async function projectList(db2) {
  const rows = await db2.prepare("SELECT p.id,p.name,p.model,p.vendor,p.mode,p.created_at AS createdAt,r.last_seen AS lastSeen,r.metrics IS NOT NULL AS hasData FROM projects p LEFT JOIN router r ON r.id=p.id ORDER BY p.created_at").all();
  const main = rows.results.find((p) => p.id === "main");
  if (!main) {
    const r = await db2.prepare("SELECT last_seen FROM router WHERE id='main'").first();
    rows.results.unshift({ ...MAIN_PROJECT, lastSeen: r?.last_seen || null, hasData: !!r?.last_seen });
  }
  return rows.results.map((p) => ({ ...p, name: projectDisplayName(p) }));
}
var ROUTER_MODELS, NEC_MODELS, MAIN_PROJECT, projectDisplayName, validProjectId, scopedKey, installFilename;
var init_projects = __esm({
  "lib/projects.ts"() {
    ROUTER_MODELS = ["MikroTik", "E50UG", "RB5009", "RB3011", "RB4011", "hEX", "hAP", "CCR", "CRS", "CHR", "Kh\xE1c"];
    NEC_MODELS = ["IX2106"];
    MAIN_PROJECT = { id: "main", name: "M\u1EA1ng ch\xEDnh", model: "MikroTik", vendor: "mikrotik", mode: "infrastructure", createdAt: 0 };
    projectDisplayName = (p) => p.id === "main" && p.name === "M\u1EA1ng ch\xEDnh \xB7 RB5009" ? "M\u1EA1ng ch\xEDnh" : p.name;
    validProjectId = (v) => v === "main" || /^net-[a-f0-9]{32}$/.test(v);
    scopedKey = (id, key2) => id === "main" ? key2 : id + ":" + key2;
    installFilename = (id) => "netwatch-" + (id === "main" ? "main" : id.slice(4, 12)) + "-v7.rsc";
  }
});

// lib/monitoring.ts
function summarizeSegments(segments, from, to, buckets = 48) {
  let online = 0, offline = 0;
  const parts = Array.from({ length: buckets }, () => ({ online: 0, offline: 0, unknown: 0 }));
  for (const s of segments) {
    const a = Math.max(from, s.started_at), b = Math.min(to, s.ended_at);
    if (b <= a) continue;
    if (s.status === "online") online += b - a;
    if (s.status === "offline") offline += b - a;
    const step = (to - from) / buckets;
    for (let i = Math.max(0, Math.floor((a - from) / step)); i < buckets && from + i * step < b; i++) {
      const duration = Math.max(0, Math.min(b, from + (i + 1) * step) - Math.max(a, from + i * step));
      parts[i][s.status] += duration;
    }
  }
  const total = to - from, known = online + offline;
  return { onlineMs: online, offlineMs: offline, unknownMs: Math.max(0, total - known), uptime: known ? online / known * 100 : null, coverage: total ? known / total * 100 : 0, buckets: parts.map((p) => p.offline ? "offline" : p.online ? "online" : "unknown") };
}
var monitoringTTL;
var init_monitoring = __esm({
  "lib/monitoring.ts"() {
    monitoringTTL = (kind) => kind === "router" ? 18e4 : 15e4;
  }
});

// lib/topology-limits.ts
var MAX_WATCHED_IPS, MAX_VIRTUAL_SWITCHES, MAX_TOPOLOGY_ITEMS;
var init_topology_limits = __esm({
  "lib/topology-limits.ts"() {
    MAX_WATCHED_IPS = 100;
    MAX_VIRTUAL_SWITCHES = 32;
    MAX_TOPOLOGY_ITEMS = 256;
  }
});

// lib/core.ts
function seconds(v) {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return null;
  let total = 0, found = false;
  for (const m of v.matchAll(/(\d+)(w|d|h|m|s)/g)) {
    total += Number(m[1]) * ({ w: 604800, d: 86400, h: 3600, m: 60, s: 1 }[m[2]] || 0);
    found = true;
  }
  const c = v.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (c) {
    total += +c[1] * 3600 + +c[2] * 60 + +c[3];
    found = true;
  }
  return found ? total : null;
}
function rates(current, previous, at, prevAt) {
  const out = {};
  const elapsed = prevAt ? (at - prevAt) / 1e3 : 0;
  const cu = seconds(current.resource?.uptime), pu = seconds(previous?.resource?.uptime);
  const safe = elapsed > 0 && elapsed <= 180 && cu !== null && pu !== null && cu > pu;
  for (const c of list(current.stats)) {
    const p = list(previous?.stats).find((x) => x.name === c.name);
    const rx = num(c["rx-byte"]), tx = num(c["tx-byte"]), pr = num(p?.["rx-byte"]), pt = num(p?.["tx-byte"]);
    if (c.counterBits === 64) {
      const delta = (key2) => {
        if (!safe || !p || p.counterBits !== 64 || p.ifIndex !== c.ifIndex || p.counterEpoch !== c.counterEpoch || !/^\d+$/.test(String(c[key2])) || !/^\d+$/.test(String(p[key2]))) return null;
        const diff = BigInt(c[key2]) - BigInt(p[key2]);
        return diff >= 0n && diff <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(diff) * 8 / elapsed : null;
      };
      out[c.name] = { rx: delta("rx-byte"), tx: delta("tx-byte") };
      continue;
    }
    out[c.name] = { rx: safe && p && rx !== null && pr !== null && rx >= pr ? (rx - pr) * 8 / elapsed : null, tx: safe && p && tx !== null && pt !== null && tx >= pt ? (tx - pt) * 8 / elapsed : null };
  }
  return out;
}
function clients(sections2) {
  const map = /* @__PURE__ */ new Map();
  for (const l of list(sections2.leases)) {
    const ip = l["active-address"] || l.address;
    if (!ip) continue;
    map.set(ip, { ip, mac: l["active-mac-address"] || l["mac-address"] || "", hostname: l["host-name"] || "", dhcp: l.status || "unknown", server: l.server, source: "DHCP", lastSeen: l["last-seen"] || "", interface: "", arp: "" });
  }
  for (const a of list(sections2.arp)) {
    if (!a.address) continue;
    const c = map.get(a.address) || { ip: a.address, hostname: "", dhcp: "", source: "ARP" };
    Object.assign(c, { mac: a["mac-address"] || c.mac, interface: a.interface || "", arp: a.status || (truth(a.complete) ? "complete" : "unknown") });
    if (c.source === "DHCP") c.source = "DHCP + ARP";
    map.set(a.address, c);
  }
  for (const c of map.values()) {
    const host = list(sections2.hosts).find((h) => String(h["mac-address"]).toLowerCase() === String(c.mac).toLowerCase());
    if (host) c.port = host["on-interface"];
    c.state = ["reachable", "permanent"].includes(c.arp) ? "ARP ph\u1EA3n h\u1ED3i" : c.arp === "stale" ? "ARP \u0111\xE3 c\u0169" : c.dhcp === "bound" ? "DHCP c\xF2n h\u1EA1n" : "\u0110\xE3 ghi nh\u1EADn";
  }
  return [...map.values()];
}
function wanNames(sections2) {
  const set = /* @__PURE__ */ new Set();
  for (const r of list(sections2.wanmembers)) if (String(r.list).toUpperCase() === "WAN") set.add(r.interface);
  for (const r of [...list(sections2.pppoe), ...list(sections2.dhcpclients)]) if (!truth(r.disabled)) set.add(r.name || r.interface);
  for (const r of list(sections2.routes)) if (r["dst-address"] === "0.0.0.0/0") {
    const gw = String(r["immediate-gw"] || r.gateway || "");
    const i = gw.includes("%") ? gw.split("%").pop() : null;
    if (i) set.add(i);
    else if (list(sections2.interfaces).some((x) => x.name === gw)) set.add(gw);
  }
  for (const p of [...list(sections2.pppoe), ...list(sections2.vlans)]) if (set.has(p.name) && p.interface) set.delete(p.interface);
  return [...set].filter(Boolean);
}
async function sha256(s) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function secret() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function ingestError(b) {
  if (!b || b.schema !== 1) return "schema must be 1";
  if (b.kind === "probes") {
    if (!Array.isArray(b.results) || b.results.length > MAX_WATCHED_IPS || b.results.some((p) => !p || typeof p.id !== "string" || typeof p.ip !== "string" || p.sent !== 2 || !Number.isInteger(p.received) || p.received < 0 || p.received > 2 || p.error !== void 0 && typeof p.error !== "boolean" || p.rttUs !== void 0 && (!Number.isInteger(p.rttUs) || p.rttUs < 0 || p.rttUs > 6e7))) return "Invalid ping results";
    return null;
  }
  if (b.kind === "wan-probes") {
    if (!Array.isArray(b.results) || b.results.length > 8 || b.results.some((p) => !p || typeof p.interface !== "string" || p.interface.length > 100 || p.sent !== 2 || !Number.isInteger(p.received) || p.received < 0 || p.received > 2 || p.error !== void 0 && typeof p.error !== "boolean" || p.rttUs !== void 0 && (!Number.isInteger(p.rttUs) || p.rttUs < 0 || p.rttUs > 6e7))) return "Invalid WAN ping results";
    return null;
  }
  if (b.kind === "metrics") {
    if (!b.resource || typeof b.resource !== "object" || !Array.isArray(b.stats) || b.stats.length > 512) return "Invalid metrics";
    return null;
  }
  if (b.kind !== "section" || !SECTIONS.includes(b.section) || !Array.isArray(b.rows) || b.rows.length > 50 || !Number.isInteger(b.part) || b.part < 0 || b.part > 200 || typeof b.generation !== "string" || b.generation.length > 80 || typeof b.final !== "boolean") return "Invalid section";
  return null;
}
var SECTIONS, truth, list, num, pingRttMs;
var init_core = __esm({
  "lib/core.ts"() {
    init_topology_limits();
    SECTIONS = ["interfaces", "addresses", "vlans", "bridges", "bridgeports", "bridgevlans", "dhcpservers", "pools", "leases", "arp", "hosts", "routes", "wanmembers", "pppoe", "dhcpclients", "health", "pppactive", "pppaccounts", "pppprofiles", "pppservers"];
    truth = (v) => v === true || v === "true" || v === "yes";
    list = (v) => Array.isArray(v) ? v : [];
    num = (v) => v !== null && v !== void 0 && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
    pingRttMs = (p) => !p.error && p.received > 0 && Number.isInteger(p.rttUs) && p.rttUs >= 0 && p.rttUs <= 6e7 ? p.rttUs / 1e3 : null;
  }
});

// server/version.ts
import { readFileSync as readFileSync2 } from "node:fs";
var APP_VERSION;
var init_version = __esm({
  "server/version.ts"() {
    APP_VERSION = String(JSON.parse(readFileSync2("package.json", "utf8")).version);
  }
});

// server/auth.ts
import { randomBytes, scryptSync, timingSafeEqual, createHmac, createCipheriv, createDecipheriv } from "node:crypto";
import { existsSync, readFileSync as readFileSync3, writeFileSync, renameSync } from "node:fs";
import { join as join2 } from "node:path";
function checkPassword(password) {
  return timingSafeEqual(scryptSync(password, credentials.salt, 32), Buffer.from(credentials.hash, "hex"));
}
function persist() {
  writeFileSync(accountsPath + ".tmp", JSON.stringify(viewers), { mode: 384 });
  renameSync(accountsPath + ".tmp", accountsPath);
}
function viewerInfo() {
  return viewers.map(({ username, enabled, permissions }) => ({ username, enabled, permissions }));
}
function saveViewer(input) {
  if (!input || typeof input.enabled !== "boolean" || typeof input.username !== "string" || typeof input.password !== "string") throw Error("D\u1EEF li\u1EC7u t\xE0i kho\u1EA3n kh\xF4ng h\u1EE3p l\u1EC7.");
  const username = input.username.trim();
  if (!/^[a-zA-Z0-9._-]{1,32}$/.test(username) || ["admin", "owner"].includes(username.toLowerCase())) throw Error("T\xEAn t\xE0i kho\u1EA3n kh\xF4ng h\u1EE3p l\u1EC7.");
  if (admins.some((a) => a.username === username)) throw Error("T\xEAn \u0111\xE3 d\xF9ng cho t\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB.");
  const old = viewers.find((v) => v.username === username);
  if (viewers.length >= 50 && !old) throw Error("T\u1ED1i \u0111a 50 t\xE0i kho\u1EA3n.");
  if (input.password && (input.password.length < 12 || input.password.length > 256 || checkPassword(input.password))) throw Error("M\u1EADt kh\u1EA9u ph\u1EA3i t\u1EEB 12 \u0111\u1EBFn 256 k\xFD t\u1EF1 v\xE0 kh\xE1c m\u1EADt kh\u1EA9u Admin.");
  if (input.enabled && !old?.hash && !input.password) throw Error("T\xE0i kho\u1EA3n m\u1EDBi c\u1EA7n m\u1EADt kh\u1EA9u.");
  const permissions = {};
  if (!input.permissions || typeof input.permissions !== "object" || Array.isArray(input.permissions) || Object.keys(input.permissions).length > 25) throw Error("Quy\u1EC1n d\u1EF1 \xE1n kh\xF4ng h\u1EE3p l\u1EC7.");
  for (const [id, modules] of Object.entries(input.permissions)) {
    if (id !== "*" && !/^main$|^net-[a-f0-9]{32}$/.test(id)) throw Error("M\xE3 d\u1EF1 \xE1n kh\xF4ng h\u1EE3p l\u1EC7.");
    if (!Array.isArray(modules) || modules.length > MODULES.length || modules.some((m) => !MODULES.includes(m))) throw Error("Quy\u1EC1n ch\u1EE9c n\u0103ng kh\xF4ng h\u1EE3p l\u1EC7.");
    permissions[id] = [...new Set(modules)];
  }
  const next = { ...old, username, enabled: input.enabled, permissions, revision: randomBytes(16).toString("hex") };
  if (input.password) {
    next.salt = randomBytes(16).toString("hex");
    next.hash = scryptSync(input.password, next.salt, 32).toString("hex");
  }
  viewers = [...viewers.filter((v) => v.username !== username), next];
  persist();
  return viewerInfo();
}
function removeViewer(username) {
  viewers = viewers.filter((v) => v.username !== username);
  persist();
  return viewerInfo();
}
function atomicJSON(file2, value) {
  writeFileSync(file2 + ".tmp", JSON.stringify(value), { mode: 384 });
  renameSync(file2 + ".tmp", file2);
}
function adminInfo() {
  return [{ username: "admin", enabled: true, primary: true }, ...admins.map(({ username, enabled }) => ({ username, enabled, primary: false }))];
}
function verifyIdentityPassword(identity, password) {
  if (typeof password !== "string" || password.length > 256) return false;
  if (identity === "owner") return checkPassword(password);
  const a = admins.find((a2) => a2.enabled && identity === "admin:" + a2.username);
  return !!a && timingSafeEqual(scryptSync(password, a.salt, 32), Buffer.from(a.hash, "hex"));
}
function validNewPassword(password) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256) throw Error("M\u1EADt kh\u1EA9u m\u1EDBi ph\u1EA3i t\u1EEB 12 \u0111\u1EBFn 256 k\xFD t\u1EF1.");
}
function changeOwnPassword(identity, currentPassword, newPassword) {
  if (!isAdmin(identity) || !verifyIdentityPassword(identity, currentPassword)) throw Error("M\u1EADt kh\u1EA9u hi\u1EC7n t\u1EA1i kh\xF4ng \u0111\xFAng.");
  validNewPassword(newPassword);
  if (currentPassword === newPassword) throw Error("M\u1EADt kh\u1EA9u m\u1EDBi ph\u1EA3i kh\xE1c m\u1EADt kh\u1EA9u hi\u1EC7n t\u1EA1i.");
  const salt = randomBytes(16).toString("hex"), hash = scryptSync(newPassword, salt, 32).toString("hex"), revision = randomBytes(16).toString("hex");
  if (identity === "owner") {
    const next = { ...credentials, salt, hash, revision };
    atomicJSON(path, next);
    Object.assign(credentials, next);
  } else {
    const next = admins.map((a) => identity === "admin:" + a.username ? { ...a, salt, hash, revision } : a);
    atomicJSON(adminsPath, next);
    admins = next;
  }
}
function saveAdmin(actor, input) {
  if (!isAdmin(actor) || !verifyIdentityPassword(actor, input?.currentPassword)) throw Error("X\xE1c nh\u1EADn b\u1EB1ng m\u1EADt kh\u1EA9u hi\u1EC7n t\u1EA1i c\u1EE7a b\u1EA1n.");
  const username = typeof input.username === "string" ? input.username.trim() : "";
  if (!/^[a-zA-Z0-9._-]{1,32}$/.test(username) || ["admin", "owner"].includes(username.toLowerCase()) || viewers.some((v) => v.username === username)) throw Error("T\xEAn t\xE0i kho\u1EA3n kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 \u0111\u01B0\u1EE3c s\u1EED d\u1EE5ng.");
  if (typeof input.enabled !== "boolean" || typeof input.password !== "string") throw Error("D\u1EEF li\u1EC7u t\xE0i kho\u1EA3n kh\xF4ng h\u1EE3p l\u1EC7.");
  if (actor === "admin:" + username) throw Error("\u0110\u1ED5i m\u1EADt kh\u1EA9u c\u1EE7a b\u1EA1n \u1EDF m\u1EE5c ri\xEAng; kh\xF4ng th\u1EC3 t\u1EF1 t\u1EAFt t\xE0i kho\u1EA3n.");
  const old = admins.find((a) => a.username === username);
  if (!old && admins.length >= 20) throw Error("T\u1ED1i \u0111a 20 t\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB b\u1ED5 sung.");
  if (!old || input.password) validNewPassword(input.password);
  const salt = input.password ? randomBytes(16).toString("hex") : old.salt;
  const value = { username, enabled: input.enabled, salt, hash: input.password ? scryptSync(input.password, salt, 32).toString("hex") : old.hash, revision: randomBytes(16).toString("hex") };
  const next = [...admins.filter((a) => a.username !== username), value];
  atomicJSON(adminsPath, next);
  admins = next;
  return adminInfo();
}
function removeAdmin(actor, username, currentPassword) {
  if (!isAdmin(actor) || !verifyIdentityPassword(actor, currentPassword)) throw Error("X\xE1c nh\u1EADn b\u1EB1ng m\u1EADt kh\u1EA9u hi\u1EC7n t\u1EA1i c\u1EE7a b\u1EA1n.");
  if (username === "admin" || actor === "admin:" + username) throw Error("Kh\xF4ng th\u1EC3 x\xF3a admin m\u1EB7c \u0111\u1ECBnh ho\u1EB7c t\xE0i kho\u1EA3n \u0111ang s\u1EED d\u1EE5ng.");
  const next = admins.filter((a) => a.username !== username);
  atomicJSON(adminsPath, next);
  admins = next;
  return adminInfo();
}
function checkLogin(username, password) {
  if ((username === "admin" || username === "") && checkPassword(password)) return "owner";
  const a = admins.find((a2) => a2.enabled && a2.username === username);
  if (a && timingSafeEqual(scryptSync(password, a.salt, 32), Buffer.from(a.hash, "hex"))) return "admin:" + a.username;
  const v = viewers.find((v2) => v2.enabled && v2.username === username);
  if (v?.hash && v.salt && timingSafeEqual(scryptSync(password, v.salt, 32), Buffer.from(v.hash, "hex"))) return "viewer:" + v.username;
  return null;
}
function encryptSecret(value) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", Buffer.from(credentials.key, "hex"), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1.${iv.toString("hex")}.${cipher.getAuthTag().toString("hex")}.${encrypted.toString("hex")}`;
}
function decryptSecret(value) {
  const [version, iv, tag, data2] = value.split(".");
  if (version !== "v1" || !iv || !tag || !data2) throw Error("Invalid encrypted secret");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(credentials.key, "hex"), Buffer.from(iv, "hex"));
  decipher.setAuthTag(Buffer.from(tag, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(data2, "hex")), decipher.final()]).toString("utf8");
}
function subjectFor(identity) {
  if (identity === "owner") return "owner:" + (credentials.revision || "legacy");
  const a = admins.find((a2) => a2.enabled && identity === "admin:" + a2.username);
  if (a) return "admin:" + a.username + ":" + a.revision;
  const v = viewers.find((v2) => v2.enabled && identity === "viewer:" + v2.username);
  return v ? "viewer:" + v.username + ":" + v.revision : "invalid";
}
function session(identity = "owner") {
  const payload = Buffer.from(JSON.stringify({ subject: subjectFor(identity), expires: Date.now() + 864e5, nonce: randomBytes(16).toString("hex") })).toString("base64url");
  return payload + "." + signature(payload);
}
function authenticated(cookie) {
  try {
    const token = /(?:^|;\s*)netwatch=([^;]+)/.exec(cookie)?.[1];
    if (!token || token.length > 2048) return null;
    const parts = token.split("."), sig = parts.pop(), payload = parts.join(".");
    if (!/^[a-f0-9]{64}$/.test(sig) || !timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(signature(payload), "hex"))) return null;
    let subject, expires;
    if (parts.length === 1) {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString());
      subject = parsed.subject;
      expires = parsed.expires;
    } else if (parts.length === 3) {
      subject = parts[0];
      expires = Number(parts[1]);
      if (subject === "owner" && !credentials.revision) subject = subjectFor("owner");
    } else return null;
    if (!Number.isFinite(expires) || expires <= Date.now()) return null;
    if (subject === subjectFor("owner")) return "owner";
    const admin = admins.find((a) => a.enabled && subject === "admin:" + a.username + ":" + a.revision);
    if (admin) return "admin:" + admin.username;
    const viewer = viewers.find((v) => v.enabled && subject === "viewer:" + v.username + ":" + v.revision);
    return viewer ? "viewer:" + viewer.username : null;
  } catch {
    return null;
  }
}
function accountName(identity) {
  return identity === "owner" ? "admin" : identity.startsWith("admin:") ? identity.slice(6) : identity.slice(7);
}
function canView(identity, project, module) {
  if (isAdmin(identity)) return true;
  if (!identity?.startsWith("viewer:")) return false;
  const v = viewers.find((v2) => v2.username === identity.slice(7) && v2.enabled);
  return !!v && (v.permissions[project] || v.permissions["*"] || []).includes(module);
}
function projectAccess(identity, project) {
  if (isAdmin(identity)) return true;
  if (!identity?.startsWith("viewer:")) return false;
  const v = viewers.find((v2) => v2.username === identity.slice(7) && v2.enabled);
  return !!v && (v.permissions[project] || v.permissions["*"] || []).length > 0;
}
function visiblePermissions(identity) {
  if (isAdmin(identity)) return null;
  const v = viewers.find((v2) => identity === "viewer:" + v2.username && v2.enabled);
  return v?.permissions || {};
}
var directory2, path, viewerPath, credentials, MODULES, legacy, accountsPath, viewers, adminsPath, admins, isAdmin, signature, loginHTML;
var init_auth = __esm({
  "server/auth.ts"() {
    init_version();
    directory2 = process.env.DATA_DIR || "/data";
    path = join2(directory2, "auth.json");
    viewerPath = join2(directory2, "viewer.json");
    if (!existsSync(path)) {
      const password = process.env.NETWATCH_PASSWORD;
      if (!password || password.length < 12) throw Error("L\u1EA7n ch\u1EA1y \u0111\u1EA7u: \u0111\u1EB7t NETWATCH_PASSWORD \xEDt nh\u1EA5t 12 k\xFD t\u1EF1 (ho\u1EB7c password trong c\u1EA5u h\xECnh add-on).");
      const salt = randomBytes(16).toString("hex");
      writeFileSync(path, JSON.stringify({ salt, hash: scryptSync(password, salt, 32).toString("hex"), key: randomBytes(32).toString("hex") }), { mode: 384, flag: "wx" });
    }
    credentials = JSON.parse(readFileSync3(path, "utf8"));
    MODULES = ["overview", "topology", "wan", "lan", "clients", "ports", "routes", "pppoe", "events"];
    legacy = existsSync(viewerPath) ? JSON.parse(readFileSync3(viewerPath, "utf8")) : null;
    accountsPath = join2(directory2, "viewers.json");
    viewers = existsSync(accountsPath) ? JSON.parse(readFileSync3(accountsPath, "utf8")) : [];
    if (!existsSync(accountsPath) && legacy?.hash) viewers = [{ ...legacy, permissions: { "*": [...MODULES] } }];
    if (!existsSync(accountsPath)) persist();
    adminsPath = join2(directory2, "admins.json");
    admins = existsSync(adminsPath) ? JSON.parse(readFileSync3(adminsPath, "utf8")) : [];
    isAdmin = (identity) => identity === "owner" || !!identity?.startsWith("admin:");
    signature = (payload) => createHmac("sha256", credentials.key).update(payload).digest("hex");
    loginHTML = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" type="image/png" href="/brand.png">
<meta name="theme-color" content="#08172f"><title>NetWatch | \u0110\u0103ng nh\u1EADp gi\xE1m s\xE1t m\u1EA1ng</title>
<style>
:root{color-scheme:dark;font-family:Inter,system-ui,-apple-system,Segoe UI,Arial,sans-serif}
*{box-sizing:border-box}body{min-height:100svh;margin:0;color:#eef5ff;background:radial-gradient(ellipse at 75% 10%,#0b4471 0%,transparent 43%),radial-gradient(ellipse at 10% 90%,#12415a 0%,transparent 44%),linear-gradient(140deg,#061022,#0a1933 55%,#041222);display:flex;flex-direction:column}
body:before{content:"";position:fixed;inset:0;pointer-events:none;opacity:.22;background-image:linear-gradient(#64a8f522 1px,transparent 1px),linear-gradient(90deg,#64a8f522 1px,transparent 1px);background-size:44px 44px;mask-image:linear-gradient(90deg,#000,transparent 90%)}
main{width:min(100%,1140px);margin:auto;padding:42px 24px;display:grid;grid-template-columns:1fr minmax(320px,420px);align-items:center;gap:8vw;position:relative}
.hero .eyebrow{font-size:12px;text-transform:uppercase;letter-spacing:.2em;color:#7bc9ff;font-weight:800}
.hero h2{font-size:clamp(36px,4.5vw,62px);letter-spacing:-.045em;line-height:1.12;margin:18px 0}
.hero h2 span{color:#78d0ff}.hero p{max-width:510px;color:#b3c7df;line-height:1.7;font-size:17px}
.features{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}.features span{border:1px solid #41617d;background:#11355388;padding:10px 12px;border-radius:99px;font-size:12px;color:#c9e7ff}
form{background:linear-gradient(160deg,#142c49f5,#0a1e36f5);border:1px solid #3d6287;box-shadow:0 24px 80px #0006;border-radius:24px;padding:clamp(26px,4vw,38px);backdrop-filter:blur(15px)}
.wordmark{display:flex;align-items:center;gap:11px}.mark{object-fit:contain;width:44px;height:44px;border-radius:11px;background:#fff;display:grid;place-items:center;font-size:21px;font-weight:900;color:white}
h1{font-size:29px;letter-spacing:-.045em;margin:0}form .sub{font-size:14px;color:#afc7dd;line-height:1.5;margin:14px 0 24px}
label{display:block;font-size:13px;color:#cbdcf0;font-weight:650;margin:15px 0}
input{width:100%;margin-top:8px;height:47px;border:1px solid #41617d;border-radius:11px;padding:0 13px;background:#081b30;color:white;font:inherit;outline:0}
input:focus{border-color:#60c5ff;box-shadow:0 0 0 3px #2c95e22c}button{width:100%;margin-top:15px;border:0;border-radius:11px;background:linear-gradient(105deg,#3c9de9,#3164e2);box-shadow:0 8px 22px #1676dd30;color:#fff;font-family:inherit;font-weight:700;font-size:15px;min-height:48px;cursor:pointer}button:hover{filter:brightness(1.11)}
.form-note{font-size:12px;text-align:center;color:#a9c5da;margin:18px 0 0}a{color:#85d3ff;text-decoration:none}a:hover{text-decoration:underline}
footer{position:relative;text-align:center;padding:20px 20px 28px;border-top:1px solid #28445b;color:#a9bed0;font-size:12px;line-height:2}footer a{overflow-wrap:anywhere}
@media(max-width:780px){main{grid-template-columns:1fr;gap:25px;padding:25px 16px}.hero h2{font-size:30px;margin:10px 0}.hero p{font-size:14px}.features{margin-top:16px}.hero .eyebrow{font-size:10px}form{max-width:480px;width:100%;margin:0 auto}footer{font-size:11px;padding:12px 14px 18px}}
</style></head><body><main><section class="hero"><div class="eyebrow">Network Operations Center \xB7 NetWatch</div><h2>H\u1EC7 th\u1ED1ng <span>gi\xE1m s\xE1t m\u1EA1ng</span> chuy\xEAn nghi\u1EC7p</h2><p>Theo d\xF5i h\u1EA1 t\u1EA7ng MikroTik, \u0111\u01B0\u1EDDng truy\u1EC1n, thi\u1EBFt b\u1ECB v\xE0 s\u01A1 \u0111\u1ED3 m\u1EA1ng t\u1EA1i m\u1ED9t n\u01A1i. D\u1EEF li\u1EC7u t\u1EEBng d\u1EF1 \xE1n \u0111\u01B0\u1EE3c ph\xE2n quy\u1EC1n ri\xEAng t\u01B0.</p><div class="features"><span>\u25CF Theo d\xF5i th\u1EDDi gian th\u1EF1c</span><span>\u25CF S\u01A1 \u0111\u1ED3 tr\u1EF1c quan</span><span>\u25CF Ph\xE2n quy\u1EC1n b\u1EA3o m\u1EADt</span></div></section>
<form method="post" action="/login" autocomplete="on"><div class="wordmark"><img class="mark" src="/brand.png" width="44" height="44" alt="Logo NetWatch"><h1>NetWatch</h1></div><p class="sub">\u0110\u0103ng nh\u1EADp \u0111\u1EC3 truy c\u1EADp h\u1EC7 th\u1ED1ng gi\xE1m s\xE1t m\u1EA1ng.</p><label>T\xEAn \u0111\u0103ng nh\u1EADp<input name="username" required maxlength="32" autocomplete="username" value="admin" autocapitalize="none" spellcheck="false"></label><label>M\u1EADt kh\u1EA9u<input type="password" name="password" required maxlength="256" autocomplete="current-password"></label><button type="submit">\u0110\u0103ng nh\u1EADp h\u1EC7 th\u1ED1ng</button><p class="form-note">H\u1EC7 th\u1ED1ng \u0111\u01B0\u1EE3c cung c\u1EA5p v\xE0 s\u1EED d\u1EE5ng mi\u1EC5n ph\xED.</p><p class="form-note">Ph\u1EA7n m\u1EC1m c\u1ED9ng \u0111\u1ED3ng c\xF3 th\u1EC3 c\xF3 l\u1ED7i v\xE0 \u1EA3nh h\u01B0\u1EDFng ho\u1EA1t \u0111\u1ED9ng m\u1EA1ng. Sao l\u01B0u v\xE0 th\u1EED nghi\u1EC7m tr\u01B0\u1EDBc khi tri\u1EC3n khai. <a href="/disclaimer">\u0110\u1ECDc mi\u1EC5n tr\u1EEB tr\xE1ch nhi\u1EC7m v\xE0 l\u01B0u \xFD s\u1EED d\u1EE5ng</a>.</p></form></main>
<footer>NetWatch v${APP_VERSION} \xB7 \xA9 2026 Vi\u1EC7t Ph\u01B0\u01A1ng \xB7 H\u1ED7 tr\u1EE3 k\u1EF9 thu\u1EADt: <a href="tel:0963839369">0963 839 369</a> \xB7 Facebook: <a href="https://www.facebook.com/leviethoaiphuong/" target="_blank" rel="noopener noreferrer">https://www.facebook.com/leviethoaiphuong/</a></footer></body></html>`;
  }
});

// lib/telegram-message.ts
function projectTelegramMessage(projectName, message) {
  const lines = message.split("\n"), first = lines[0] || "";
  const marker = /^(🔴|🟢|🔁)\s/u.exec(first)?.[1];
  const header = `${marker ? marker + " " : ""}NetWatch \xB7 D\u1EF1 \xE1n: ${projectName}`;
  if (/^(?:(?:🔴|🟢|🔁)\s*)?NetWatch\s*·/u.test(first)) lines.shift();
  return [header, ...lines].join("\n");
}
var init_telegram_message = __esm({
  "lib/telegram-message.ts"() {
  }
});

// server/telegram.ts
var telegram_exports = {};
__export(telegram_exports, {
  getGlobalTelegramConfig: () => getGlobalTelegramConfig,
  getTelegramConfig: () => getTelegramConfig,
  retryTelegramAlerts: () => retryTelegramAlerts,
  saveGlobalTelegramConfig: () => saveGlobalTelegramConfig,
  saveTelegramConfig: () => saveTelegramConfig,
  sendOwnerTelegram: () => sendOwnerTelegram,
  sendTelegram: () => sendTelegram,
  sendTelegramConfig: () => sendTelegramConfig
});
async function readSetting(db2, key2, fallback) {
  const row = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(key2).first();
  return row ? JSON.parse(row.value) : fallback;
}
async function getTelegramConfig(db2, project) {
  const config = await readSetting(db2, scopedKey(project, "telegram_project"), null);
  if (config) return { enabled: !!config.enabled, chatId: String(config.chatId || "") };
  return { enabled: false, chatId: "" };
}
async function getLegacyTelegramConfig(db2, project) {
  const legacy2 = await readSetting(db2, scopedKey(project, "telegram"), { enabled: false, chatId: "" });
  return { enabled: !!legacy2.enabled, chatId: String(legacy2.chatId || ""), tokenCipher: legacy2.tokenCipher };
}
async function saveTelegramConfig(db2, project, value) {
  await db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(scopedKey(project, "telegram_project"), JSON.stringify({ enabled: !!value.enabled, chatId: value.chatId })).run();
}
async function getGlobalTelegramConfig(db2) {
  return readSetting(db2, "telegram_global", { ownerChatId: "", summaryEnabled: true, summaryTime: "08:00" });
}
async function saveGlobalTelegramConfig(db2, value) {
  await db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind("telegram_global", JSON.stringify(value)).run();
}
async function sendTelegramConfig(config, message) {
  try {
    if (!config.chatId || !config.tokenCipher) return false;
    const token = decryptSecret(config.tokenCipher);
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: config.chatId, text: message, disable_web_page_preview: true }), signal: AbortSignal.timeout(7e3) });
    if (!response.ok) return false;
    const result = await response.json();
    return result?.ok === true;
  } catch {
    return false;
  }
}
async function sendOwnerTelegram(db2, message) {
  try {
    const config = await getGlobalTelegramConfig(db2);
    if (!config.ownerChatId || !config.tokenCipher) return false;
    return sendTelegramConfig({ enabled: true, chatId: config.ownerChatId, tokenCipher: config.tokenCipher }, message);
  } catch {
    return false;
  }
}
async function deliverAlert(db2, project, config, message, target = "project", entries) {
  const key2 = "telegram_outbox:" + crypto.randomUUID(), now = Date.now();
  const value = { project, target, entries, chatId: config.chatId, tokenCipher: config.tokenCipher, message, createdAt: now, nextAttemptAt: now + 3e4, attempts: 0 };
  await db2.prepare("INSERT INTO settings(key,value) VALUES (?,?)").bind(key2, JSON.stringify(value)).run();
  const ok = await sendTelegramConfig(config, message);
  if (ok) await db2.prepare("DELETE FROM settings WHERE key=?").bind(key2).run();
  else await db2.prepare("INSERT INTO events(id,at,level,message,project_id) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(), now, "warning", `Telegram ch\u01B0a g\u1EEDi \u0111\u01B0\u1EE3c t\u1EDBi Chat ID ${config.chatId}; \u0111\xE3 x\u1EBFp h\xE0ng th\u1EED l\u1EA1i khi k\u1EBFt n\u1ED1i ph\u1EE5c h\u1ED3i.`, project).run();
  return ok;
}
async function retryTelegramAlerts(db2) {
  if (flushing) return;
  flushing = true;
  try {
    const rows = await db2.prepare("SELECT key,value FROM settings WHERE key LIKE 'telegram_outbox:%' ORDER BY key").all();
    let tried = 0;
    for (const row of rows.results.sort((a, b) => JSON.parse(a.value).createdAt - JSON.parse(b.value).createdAt)) {
      const item = JSON.parse(row.value), now = Date.now();
      if (await inMaintenance(db2, item.project, item.target || "project", now)) {
        await db2.prepare("DELETE FROM settings WHERE key=?").bind(row.key).run();
        continue;
      }
      if (item.target && item.target !== "project") {
        const router = await db2.prepare("SELECT last_seen FROM router WHERE id=?").bind(item.project).first();
        if (!router?.last_seen || now - router.last_seen > 18e4) {
          await db2.prepare("DELETE FROM settings WHERE key=?").bind(row.key).run();
          continue;
        }
      }
      if (!await findProject(db2, item.project)) {
        await db2.prepare("DELETE FROM settings WHERE key=?").bind(row.key).run();
        continue;
      }
      if (now - item.createdAt > 864e5) {
        await db2.prepare("DELETE FROM settings WHERE key=?").bind(row.key).run();
        await db2.prepare("INSERT INTO events(id,at,level,message,project_id) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(), now, "warning", `Telegram kh\xF4ng g\u1EEDi \u0111\u01B0\u1EE3c t\u1EDBi Chat ID ${item.chatId} sau 24 gi\u1EDD; \u0111\xE3 d\u1EEBng th\u1EED l\u1EA1i.`, item.project).run();
        continue;
      }
      if (item.entries) {
        const allowed = [];
        for (const entry of item.entries) if (!await inMaintenance(db2, item.project, entry.target, now)) allowed.push(entry);
        item.entries = allowed;
        if (!allowed.length) {
          await db2.prepare("DELETE FROM settings WHERE key=?").bind(row.key).run();
          continue;
        }
        item.message = allowed.map((entry) => entry.message).join("\n");
      }
      if (item.nextAttemptAt > now || tried >= 2) continue;
      tried++;
      const projectInfo = await findProject(db2, item.project);
      const retryMessage = projectTelegramMessage(projectInfo ? projectDisplayName(projectInfo) : item.project, item.message);
      if (await sendTelegramConfig({ enabled: true, chatId: item.chatId, tokenCipher: item.tokenCipher }, retryMessage)) await db2.prepare("DELETE FROM settings WHERE key=?").bind(row.key).run();
      else {
        item.attempts++;
        item.nextAttemptAt = now + Math.min(3e5, 3e4 * 2 ** Math.min(item.attempts, 4));
        await db2.prepare("UPDATE settings SET value=? WHERE key=?").bind(JSON.stringify(item), row.key).run();
      }
    }
  } finally {
    flushing = false;
  }
}
async function sendTelegram(db2, project, message, target = "project", entries) {
  try {
    if (await inMaintenance(db2, project, target)) return false;
    const info = await findProject(db2, project);
    message = projectTelegramMessage(info ? projectDisplayName(info) : project, message);
    const global = await getGlobalTelegramConfig(db2), projectConfig = await getTelegramConfig(db2, project);
    if (global.tokenCipher) {
      const destinations = [global.ownerChatId, ...projectConfig.enabled ? [projectConfig.chatId] : []].filter((x, i, a) => !!x && a.indexOf(x) === i);
      const results = await Promise.all(destinations.map((chatId) => deliverAlert(db2, project, { enabled: true, chatId, tokenCipher: global.tokenCipher }, message, target, entries)));
      return results.some(Boolean);
    }
    const legacy2 = await getLegacyTelegramConfig(db2, project);
    return legacy2.enabled ? deliverAlert(db2, project, legacy2, message, target, entries) : false;
  } catch {
    return false;
  }
}
var flushing;
var init_telegram = __esm({
  "server/telegram.ts"() {
    init_monitoring2();
    init_auth();
    init_projects();
    init_telegram_message();
    flushing = false;
  }
});

// server/monitoring.ts
async function inMaintenance(db2, project, target = "project", now = Date.now()) {
  const row = await db2.prepare("SELECT until_at FROM maintenance WHERE project_id=? AND target_id IN (?,?) AND until_at>? LIMIT 1").bind(project, "project", target, now).first();
  return !!row;
}
async function observe(db2, project, target, label, kind, status2, now = Date.now()) {
  const old = await db2.prepare("SELECT * FROM monitor_states WHERE project_id=? AND target_id=?").bind(project, target).first();
  const queries = [];
  const segment = (state, start, end) => {
    if (end > start) queries.push(db2.prepare("INSERT INTO monitor_segments(project_id,target_id,label,kind,status,started_at,ended_at) VALUES (?,?,?,?,?,?,?)").bind(project, target, old?.label || label, kind, state, start, end));
  };
  if (old) {
    if (now < old.observed_at) return;
    const expires = old.observed_at + monitoringTTL(kind), gap = now > expires && old.status !== "unknown";
    if (gap) {
      segment(old.status, old.started_at, expires);
      segment("unknown", expires, now);
    } else if (old.status !== status2) segment(old.status, old.started_at, now);
    const start = !gap && old.status === status2 ? old.started_at : now;
    queries.push(db2.prepare("UPDATE monitor_states SET label=?,kind=?,status=?,started_at=?,observed_at=? WHERE project_id=? AND target_id=?").bind(label, kind, status2, start, now, project, target));
  } else queries.push(db2.prepare("INSERT INTO monitor_states(project_id,target_id,label,kind,status,started_at,observed_at) VALUES (?,?,?,?,?,?,?)").bind(project, target, label, kind, status2, now, now));
  await db2.batch(queries);
}
async function recordPacket(db2, project, body, now) {
  const read = async (k, f) => {
    const row = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(scopedKey(project, k)).first();
    return row ? JSON.parse(row.value) : f;
  };
  if (body.kind === "metrics") {
    await observe(db2, project, "router", "Lu\u1ED3ng d\u1EEF li\u1EC7u router", "router", "online", now);
    const config = await read("wan", {});
    let names = config.manual ? config.wans || [] : [];
    if (!config.manual) {
      const keys = ["wanmembers", "pppoe", "dhcpclients", "routes", "interfaces", "vlans"].map((k) => scopedKey(project, k));
      const rows = await db2.prepare("SELECT c.name,c.data FROM section_chunks c JOIN section_heads h ON c.name=h.name AND c.generation=h.generation WHERE c.name IN (?,?,?,?,?,?) ORDER BY c.part").bind(...keys).all();
      const sections2 = {};
      for (const row of rows.results) {
        const name = project === "main" ? row.name : row.name.startsWith(project + ":") ? row.name.slice(project.length + 1) : "";
        if (["wanmembers", "pppoe", "dhcpclients", "routes", "interfaces", "vlans"].includes(name)) (sections2[name] ||= []).push(...JSON.parse(row.data));
      }
      names = wanNames(sections2);
    }
    for (const name of names) {
      const s = list(body.stats).find((s2) => s2.name === name);
      await observe(db2, project, "link:" + name, config.aliases?.[name] || name, "link", s?.running === void 0 ? "unknown" : truth(s.running) ? "online" : "offline", now);
    }
  } else if (body.kind === "probes") {
    const topology = await read("topology", { devices: [] }), latest = await read("probe_latest", { results: [] });
    const router = await db2.prepare("SELECT last_seen FROM router WHERE id=?").bind(project).first();
    for (const result of latest.results) {
      const device = topology.devices.find((d) => d.id === result.id && d.enabled && !d.virtual);
      if (!device) continue;
      const status2 = !router?.last_seen || now - router.last_seen > 18e4 || result.error ? "unknown" : result.received > 0 ? "online" : result.consecutiveFailures >= 2 ? "offline" : "unknown";
      await observe(db2, project, result.id, device.name, "device", status2, now);
    }
  } else if (body.kind === "wan-probes") {
    const config = await read("wan", {}), latest = await read("wan_probe_latest", { results: [] });
    const router = await db2.prepare("SELECT last_seen FROM router WHERE id=?").bind(project).first();
    for (const result of latest.results.filter((r) => body.results.some((p) => p.interface === r.interface))) await observe(db2, project, "internet:" + result.interface, config.aliases?.[result.interface] || result.interface, "internet", !router?.last_seen || now - router.last_seen > 18e4 || result.error ? "unknown" : result.status === "checking" ? "unknown" : result.status, now);
  }
}
async function monitoringData(db2, project, days = 1, now = Date.now()) {
  const from = now - days * 864e5, states = (await db2.prepare("SELECT * FROM monitor_states WHERE project_id=? ORDER BY kind,label").bind(project).all()).results;
  const stored = (await db2.prepare("SELECT * FROM (SELECT * FROM monitor_segments WHERE project_id=? AND ended_at>? ORDER BY ended_at DESC LIMIT 50000) ORDER BY started_at").bind(project, from).all()).results;
  const maintenance = (await db2.prepare("SELECT target_id,until_at,reason FROM maintenance WHERE project_id=? AND until_at>?").bind(project, now).all()).results;
  const pingRows = await db2.prepare("SELECT key,value FROM settings WHERE key IN (?,?)").bind(scopedKey(project, "probe_latest"), scopedKey(project, "wan_probe_latest")).all();
  const latency = /* @__PURE__ */ new Map();
  for (const row of pingRows.results) {
    const wan = row.key === scopedKey(project, "wan_probe_latest");
    for (const result of JSON.parse(row.value).results || []) latency.set(wan ? "internet:" + result.interface : result.id, result);
  }
  const groups = /* @__PURE__ */ new Map();
  for (const s of stored) {
    if (!groups.has(s.target_id)) groups.set(s.target_id, []);
    groups.get(s.target_id).push(s);
  }
  const rows = states.map((state) => {
    const expires = state.observed_at + monitoringTTL(state.kind), end = Math.min(now, expires), segments = [...groups.get(state.target_id) || []];
    if (end > state.started_at) segments.push({ ...state, ended_at: end });
    if (now > expires) segments.push({ ...state, status: "unknown", started_at: Math.max(expires, state.started_at), ended_at: now });
    const summary = summarizeSegments(segments, from, now);
    const ping = latency.get(state.target_id);
    const rttMs = now <= expires && ping && !ping.error && now - ping.at <= 15e4 && ping.received > 0 && Number.isFinite(ping.rttMs) ? ping.rttMs : null;
    return { rttMs, id: state.target_id, label: state.label, kind: state.kind, status: now > expires ? "unknown" : state.status, observedAt: state.observed_at, ...summary, maintenance: maintenance.find((m) => m.target_id === "project" || m.target_id === state.target_id) || null };
  });
  const recoveries = new Set([...stored, ...states].filter((s) => s.status === "online").map((s) => s.target_id + ":" + s.started_at));
  const incidents = [...stored.filter((s) => s.status === "offline").map((s) => ({ ...s, restored: recoveries.has(s.target_id + ":" + s.ended_at) })), ...states.filter((s) => s.status === "offline").map((s) => ({ ...s, ended_at: now - s.observed_at <= monitoringTTL(s.kind) ? null : s.observed_at + monitoringTTL(s.kind), restored: false }))].sort((a, b) => b.started_at - a.started_at).slice(0, 50);
  return { from, to: now, days, rows, incidents, maintenance };
}
async function sweepMonitoring(db2, now = Date.now()) {
  const routers = (await db2.prepare("SELECT id,last_seen FROM router WHERE last_seen IS NOT NULL").all()).results;
  for (const r of routers) {
    if (now - r.last_seen <= 18e4) continue;
    await observe(db2, r.id, "router", "Lu\u1ED3ng d\u1EEF li\u1EC7u router", "router", "offline", now);
    const children = (await db2.prepare("SELECT * FROM monitor_states WHERE project_id=? AND kind<>'router' AND status<>'unknown'").bind(r.id).all()).results;
    for (const c of children) await observe(db2, r.id, c.target_id, c.label, c.kind, "unknown", now);
  }
  if (now - lastPrune >= 36e5) {
    lastPrune = now;
    await db2.prepare("DELETE FROM monitor_segments WHERE ended_at<?").bind(now - 7 * 864e5).run();
    for (const r of routers) await db2.prepare("DELETE FROM monitor_segments WHERE id IN (SELECT id FROM monitor_segments WHERE project_id=? ORDER BY ended_at DESC LIMIT -1 OFFSET 50000)").bind(r.id).run();
    await db2.prepare("DELETE FROM monitor_states WHERE kind<>'router' AND observed_at<?").bind(now - 7 * 864e5).run();
  }
}
async function finishExpiredMaintenance(db2, now = Date.now()) {
  const expired = (await db2.prepare("SELECT * FROM maintenance WHERE until_at<=? ORDER BY project_id,CASE WHEN target_id='project' THEN 0 ELSE 1 END").bind(now).all()).results;
  const covered = /* @__PURE__ */ new Set();
  for (const m of expired) {
    await db2.prepare("DELETE FROM maintenance WHERE project_id=? AND target_id=? AND until_at=?").bind(m.project_id, m.target_id, m.until_at).run();
    if (covered.has(m.project_id) || await inMaintenance(db2, m.project_id, m.target_id, now)) continue;
    if (m.target_id === "project") covered.add(m.project_id);
    const router = await db2.prepare("SELECT last_seen FROM router WHERE id=?").bind(m.project_id).first(), fresh = !!router?.last_seen && now - router.last_seen <= 18e4;
    const topologyRow = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(scopedKey(m.project_id, "topology")).first(), devices = topologyRow ? JSON.parse(topologyRow.value).devices : [];
    const states = (await db2.prepare("SELECT * FROM monitor_states WHERE project_id=? AND status='offline'").bind(m.project_id).all()).results;
    const down = states.filter((s) => now - s.observed_at <= monitoringTTL(s.kind) && (m.target_id === "project" || m.target_id === s.target_id) && (s.kind === "router" ? !fresh : fresh) && (s.kind !== "device" || devices.some((d) => d.id === s.target_id && d.enabled && d.notifyEnabled)));
    if (!down.length) continue;
    const { sendTelegram: sendTelegram2 } = await Promise.resolve().then(() => (init_telegram(), telegram_exports));
    let entries = [], size = 0;
    const send = async () => {
      await sendTelegram2(db2, m.project_id, entries.map((e) => e.message).join("\n"), m.target_id === "project" ? fresh ? "children" : "project" : m.target_id, entries);
      entries = [];
      size = 0;
    };
    for (const s of down) {
      const message = `\u{1F6E0}\uFE0F B\u1EA3o tr\xEC \u0111\xE3 h\u1EBFt h\u1EA1n. S\u1EF1 c\u1ED1 v\u1EABn c\xF2n: ${s.label} (${s.kind === "router" ? "m\u1EA5t d\u1EEF li\u1EC7u router" : s.kind === "link" ? "m\u1EA5t link" : s.kind === "internet" ? "m\u1EA5t Internet" : "kh\xF4ng ph\u1EA3n h\u1ED3i ping"})`;
      if (size + message.length > 3e3 && entries.length) await send();
      entries.push({ target: s.target_id, message });
      size += message.length + 1;
    }
    if (entries.length) await send();
    for (const key2 of ["device_alert_state", "wan_reminder_state"]) {
      const row = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(scopedKey(m.project_id, key2)).first();
      if (!row) continue;
      const value = JSON.parse(row.value);
      for (const s of down) {
        const target = key2 === "device_alert_state" ? s.target_id : s.target_id.replace(/^(link|internet):/, "");
        if (value[target]) value[target].lastAlertAt = now;
      }
      await db2.prepare("UPDATE settings SET value=? WHERE key=?").bind(JSON.stringify(value), scopedKey(m.project_id, key2)).run();
    }
  }
}
var lastPrune;
var init_monitoring2 = __esm({
  "server/monitoring.ts"() {
    init_projects();
    init_monitoring();
    init_core();
    lastPrune = 0;
  }
});

// app/api/monitoring/route.ts
var route_exports = {};
__export(route_exports, {
  GET: () => GET,
  POST: () => POST
});

// lib/server.ts
import { AsyncLocalStorage } from "node:async_hooks";

// server/database.ts
import Database from "better-sqlite3";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
var directory = process.env.DATA_DIR || "/data";
mkdirSync(directory, { recursive: true, mode: 448 });
var sqlite = new Database(join(directory, "netwatch.db"));
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("synchronous = NORMAL");
sqlite.pragma("busy_timeout = 5000");
sqlite.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)");
for (const name of readdirSync("drizzle").filter((x) => x.endsWith(".sql")).sort()) {
  if (!sqlite.prepare("SELECT name FROM migrations WHERE name=?").get(name)) sqlite.transaction(() => {
    sqlite.exec(readFileSync(join("drizzle", name), "utf8"));
    sqlite.prepare("INSERT INTO migrations(name) VALUES (?)").run(name);
  })();
}
var Statement = class _Statement {
  constructor(sql, values = []) {
    this.sql = sql;
    this.values = values;
  }
  bind(...values) {
    return new _Statement(this.sql, values);
  }
  async first(column) {
    const row = sqlite.prepare(this.sql).get(...this.values);
    return row ? column ? row[column] : row : null;
  }
  async all() {
    return { results: sqlite.prepare(this.sql).all(...this.values), success: true };
  }
  execute() {
    const r = sqlite.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
  }
  async run() {
    return this.execute();
  }
};
var db = { prepare: (sql) => new Statement(sql), batch: async (statements) => sqlite.transaction(() => statements.map((s) => s.execute()))() };

// lib/server.ts
var requestContext = new AsyncLocalStorage();
function database() {
  return db;
}
async function browserUser() {
  return requestContext.getStore()?.authenticated ? requestContext.getStore()?.role || null : null;
}
function sameOrigin(req) {
  return requestContext.getStore()?.originValidated ?? req.headers.get("origin") === new URL(req.url).origin;
}
var json = (v, status2 = 200) => Response.json(v, { status: status2, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

// app/api/monitoring/route.ts
init_projects();
init_monitoring2();
async function GET(req) {
  if (!await browserUser()) return json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp" }, 401);
  try {
    const id = projectId(req);
    if (!await findProject(database(), id)) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n" }, 404);
    return json(await monitoringData(database(), id, new URL(req.url).searchParams.get("days") === "7" ? 7 : 1));
  } catch {
    return json({ error: "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c l\u1ECBch s\u1EED tr\u1EA1ng th\xE1i" }, 500);
  }
}
async function POST(req) {
  if (await browserUser() !== "owner") return json({ error: "Ch\u1EC9 qu\u1EA3n tr\u1ECB vi\xEAn \u0111\u01B0\u1EE3c \u0111\u1EB7t b\u1EA3o tr\xEC" }, 403);
  if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
  try {
    const db2 = database(), id = projectId(req);
    if (!await findProject(db2, id)) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n" }, 404);
    const b = await req.json();
    if (![0, 30, 60, 240, 1440].includes(b.minutes) || typeof b.target !== "string" || typeof b.reason !== "string" || b.reason.length > 160) return json({ error: "Ch\u1ECDn th\u1EDDi h\u1EA1n b\u1EA3o tr\xEC h\u1EE3p l\u1EC7" }, 400);
    if (b.target !== "project") {
      const row = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(scopedKey(id, "topology")).first();
      if (!row || !JSON.parse(row.value).devices.some((d) => d.id === b.target && !d.virtual)) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y thi\u1EBFt b\u1ECB" }, 400);
    }
    const now = Date.now();
    if (!b.minutes) {
      await db2.prepare("UPDATE maintenance SET until_at=? WHERE project_id=? AND target_id=?").bind(now - 1, id, b.target).run();
      await finishExpiredMaintenance(db2, now);
    } else await db2.prepare("INSERT INTO maintenance(project_id,target_id,started_at,until_at,reason) VALUES (?,?,?,?,?) ON CONFLICT(project_id,target_id) DO UPDATE SET started_at=excluded.started_at,until_at=excluded.until_at,reason=excluded.reason").bind(id, b.target, now, now + b.minutes * 6e4, b.reason.trim()).run();
    if (b.minutes) await db2.prepare("DELETE FROM settings WHERE key GLOB 'telegram_outbox:*' AND json_valid(value) AND json_extract(value,'$.project')=? AND (?='project' OR json_extract(value,'$.target')=?)").bind(id, b.target, b.target).run();
    if (b.minutes && b.target !== "project") {
      const queued = await db2.prepare("SELECT key,value FROM settings WHERE key LIKE 'telegram_outbox:%'").all();
      for (const row of queued.results) {
        const item = JSON.parse(row.value);
        if (item.project !== id || !Array.isArray(item.entries)) continue;
        const entries = item.entries.filter((entry) => entry.target !== b.target);
        if (entries.length === item.entries.length) continue;
        if (!entries.length) await db2.prepare("DELETE FROM settings WHERE key=?").bind(row.key).run();
        else {
          item.entries = entries;
          item.message = entries.map((entry) => entry.message).join("\n");
          await db2.prepare("UPDATE settings SET value=? WHERE key=?").bind(JSON.stringify(item), row.key).run();
        }
      }
    }
    await db2.prepare("INSERT INTO events(id,at,level,message,project_id) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(), now, "info", `${b.minutes ? "B\u1EADt" : "K\u1EBFt th\xFAc"} b\u1EA3o tr\xEC ${b.target === "project" ? "to\xE0n d\u1EF1 \xE1n" : b.target}${b.minutes ? " trong " + b.minutes + " ph\xFAt" : ""}${b.reason ? ": " + b.reason.trim() : ""}`, id).run();
    return json(await monitoringData(db2, id));
  } catch {
    return json({ error: "Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c b\u1EA3o tr\xEC" }, 500);
  }
}

// server/index.ts
init_monitoring2();

// app/api/nec/route.ts
var route_exports3 = {};
__export(route_exports3, {
  GET: () => GET2,
  POST: () => POST3
});
init_projects();

// server/nec.ts
init_auth();

// server/nec-snmp.ts
import snmp from "net-snmp";
import { isIP } from "node:net";
function validateNECConfig(input, old) {
  if (!input || typeof input.enabled !== "boolean" || typeof input.host !== "string" || isIP(input.host.trim()) !== 4) throw Error("Nh\u1EADp IPv4 qu\u1EA3n tr\u1ECB c\u1EE7a router NEC trong LAN/VPN.");
  const host = input.host.trim(), parts = host.split(".").map(Number), port2 = Number(input.port);
  if (parts[0] === 0 || parts[0] === 127 || parts[0] >= 224 || host === "169.254.169.254" || !Number.isInteger(port2) || port2 < 1 || port2 > 65535) throw Error("\u0110\u1ECBa ch\u1EC9 ho\u1EB7c c\u1ED5ng SNMP kh\xF4ng h\u1EE3p l\u1EC7.");
  const community = input.community === "" ? old?.community : input.community;
  if (typeof community !== "string" || community.length < 1 || Buffer.byteLength(community) > 128 || /[\x00-\x1f\x7f]/.test(community)) throw Error("Nh\u1EADp community SNMP ch\u1EC9 \u0111\u1ECDc, t\u1ED1i \u0111a 128 byte.");
  return { enabled: input.enabled, host, port: port2, community };
}
var text = (v) => Buffer.isBuffer(v) ? v.toString("utf8") : String(v ?? "");
var counter = (v) => Buffer.isBuffer(v) ? BigInt("0x" + (v.toString("hex") || "0")).toString() : /^\d+$/.test(String(v)) ? String(v) : null;
function normalizeNEC(system, table, x) {
  const names = /* @__PURE__ */ new Set();
  const rows = Object.entries(table).map(([index, row]) => {
    const ext = x[index] || {}, base = text(ext[1] || row[2]) || "if" + index;
    const name = names.has(base) ? base + " #" + index : base;
    names.add(name);
    const rx = counter(ext[6]), tx = counter(ext[10]);
    return {
      name,
      ifIndex: Number(index),
      type: Number(row[3]) === 6 ? "ether" : Number(row[3]) === 23 ? "pppoe-out" : "other",
      running: Number(row[8]) === 1,
      disabled: Number(row[7]) !== 1,
      comment: text(ext[18]),
      "actual-mtu": row[4] ?? null,
      speed: Number(ext[15]) ? Number(ext[15]) * 1e6 : Number(row[5]) || null,
      // Only 64-bit counters are used for rates; a 32-bit wrap at gigabit speeds is ambiguous.
      "rx-byte": rx,
      "tx-byte": tx,
      counterBits: 64,
      counterEpoch: String(ext[19] ?? ""),
      "rx-error": row[14] ?? null,
      "tx-error": row[20] ?? null
    };
  });
  if (!rows.length) throw Error("SNMP tr\u1EA3 v\u1EC1 b\u1EA3ng interface r\u1ED7ng. Ki\u1EC3m tra quy\u1EC1n \u0111\u1ECDc IF-MIB.");
  return { identity: text(system.name) || "NEC", resource: { uptime: Math.floor(Number(system.uptime) / 100) + "s", version: text(system.description), "board-name": "NEC UNIVERGE", "cpu-load": null, "total-memory": null, "free-memory": null }, stats: rows };
}
async function collectNEC(config) {
  const session2 = snmp.createSession(config.host, config.community, { version: snmp.Version2c, port: config.port, timeout: 1800, retries: 0, transport: "udp4" });
  let expired = false, closed = false;
  const close = () => {
    if (!closed) {
      closed = true;
      session2.close();
    }
  };
  let abort = () => {
  };
  const deadline = new Promise((_, reject) => {
    abort = reject;
  });
  const timer = setTimeout(() => {
    expired = true;
    abort(Error("SNMP qu\xE1 th\u1EDDi gian (15 gi\xE2y). Ki\u1EC3m tra IP, UDP, community v\xE0 ACL."));
    close();
  }, 15e3);
  session2.on("error", () => {
    abort(Error("Kh\xF4ng m\u1EDF \u0111\u01B0\u1EE3c k\u1EBFt n\u1ED1i SNMP."));
  });
  const get = (oids) => new Promise((resolve3, reject) => session2.get(oids, (error, vars) => error ? reject(Error("Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c SNMP. Ki\u1EC3m tra SNMP v2c, community v\xE0 ACL.")) : resolve3(vars)));
  const walk = (root3, columns) => new Promise((resolve3, reject) => {
    const rows = {};
    let count = 0, invalid = false;
    session2.subtree(root3, 10, (vars) => {
      for (const v of vars) {
        if (snmp.isVarbindError(v)) continue;
        if (++count > 2e4) {
          invalid = true;
          return true;
        }
        const suffix = v.oid.slice(root3.length + 1).split(".");
        if (suffix.length !== 2) continue;
        const col = Number(suffix[0]), idx = suffix[1];
        if (!columns.includes(col)) continue;
        (rows[idx] ||= {})[col] = v.value;
        if (Object.keys(rows).length > 512) {
          invalid = true;
          return true;
        }
      }
      return expired;
    }, (error) => invalid ? reject(Error("B\u1EA3ng SNMP v\u01B0\u1EE3t gi\u1EDBi h\u1EA1n 512 interface.")) : error ? reject(Error("Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c b\u1EA3ng interface SNMP.")) : resolve3(rows));
  });
  try {
    return await Promise.race([deadline, (async () => {
      const vars = await get(["1.3.6.1.2.1.1.1.0", "1.3.6.1.2.1.1.3.0", "1.3.6.1.2.1.1.5.0"]);
      if (vars.some((v) => snmp.isVarbindError(v)) || !Number.isFinite(Number(vars[1]?.value))) throw Error("Router kh\xF4ng cung c\u1EA5p th\xF4ng tin h\u1EC7 th\u1ED1ng SNMP c\u1EA7n thi\u1EBFt.");
      const table = await walk("1.3.6.1.2.1.2.2.1", [2, 3, 4, 5, 7, 8, 14, 20]);
      const x = await walk("1.3.6.1.2.1.31.1.1.1", [1, 6, 10, 15, 18, 19]);
      return normalizeNEC({ description: vars[0].value, uptime: vars[1].value, name: vars[2].value }, table, x);
    })()]);
  } finally {
    clearTimeout(timer);
    close();
  }
}

// app/api/ingest/route.ts
var route_exports2 = {};
__export(route_exports2, {
  POST: () => POST2,
  storeTelemetry: () => storeTelemetry
});
init_monitoring2();

// lib/discovery.ts
init_core();

// lib/topology.ts
init_topology_limits();
init_core();
var DEVICE_TYPES = ["switch", "router", "ap", "camera", "nvr", "server", "pc", "printer", "other"];
function validIP(value) {
  if (typeof value !== "string" || !/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return false;
  const a = value.split(".");
  if (a.some((x) => String(Number(x)) !== x || +x > 255)) return false;
  const n = a.map(Number);
  return n[0] > 0 && n[0] < 224 && n[0] !== 127 && !(n[0] === 169 && n[1] === 254) && value !== "255.255.255.255";
}
function validateDevices(value) {
  if (!Array.isArray(value) || value.length > MAX_WATCHED_IPS + MAX_VIRTUAL_SWITCHES) return "T\u1ED1i \u0111a 100 IP theo d\xF5i v\xE0 32 switch \u1EA3o.";
  if (value.filter((d) => !d?.virtual).length > MAX_WATCHED_IPS || value.filter((d) => d?.virtual).length > MAX_VIRTUAL_SWITCHES) return "T\u1ED1i \u0111a 100 IP theo d\xF5i v\xE0 32 switch \u1EA3o.";
  const ids = /* @__PURE__ */ new Set(), ips = /* @__PURE__ */ new Set();
  for (const d of value) {
    if (!d || typeof d.id !== "string" || !/^device-[a-zA-Z0-9-]{1,60}$/.test(d.id) || (d.virtual === true ? d.ip !== "" || d.type !== "switch" || d.enabled !== false || d.pinned !== true : !validIP(d.ip)) || typeof d.name !== "string" || !d.name.trim() || d.name.length > 60 || !DEVICE_TYPES.includes(d.type) || typeof d.enabled !== "boolean" || typeof d.parentId !== "string" || d.parentId.length > 120) return "Ki\u1EC3m tra l\u1EA1i IP, t\xEAn v\xE0 lo\u1EA1i thi\u1EBFt b\u1ECB.";
    if (d.virtual !== void 0 && typeof d.virtual !== "boolean") return "Lo\u1EA1i thi\u1EBFt b\u1ECB kh\xF4ng h\u1EE3p l\u1EC7.";
    if (d.pinned !== void 0 && typeof d.pinned !== "boolean") return "Tr\u1EA1ng th\xE1i ghim kh\xF4ng h\u1EE3p l\u1EC7.";
    if (d.notifyEnabled !== void 0 && typeof d.notifyEnabled !== "boolean") return "Tr\u1EA1ng th\xE1i c\u1EA3nh b\xE1o kh\xF4ng h\u1EE3p l\u1EC7.";
    if (d.notifyRepeatMinutes !== void 0 && ![0, 30, 60].includes(d.notifyRepeatMinutes)) return "Chu k\u1EF3 nh\u1EAFc l\u1EA1i kh\xF4ng h\u1EE3p l\u1EC7.";
    if (ids.has(d.id) || !d.virtual && ips.has(d.ip)) return "IP ho\u1EB7c m\xE3 thi\u1EBFt b\u1ECB b\u1ECB tr\xF9ng.";
    ids.add(d.id);
    if (!d.virtual) ips.add(d.ip);
  }
  const parents = new Map(value.map((d) => [d.id, d.parentId]));
  for (const d of value) {
    if (d.parentId !== "router" && !d.parentId.startsWith("port:") && !ids.has(d.parentId)) return "Thi\u1EBFt b\u1ECB cha kh\xF4ng t\u1ED3n t\u1EA1i.";
    const seen = /* @__PURE__ */ new Set([d.id]);
    let p = d.parentId;
    while (ids.has(p)) {
      if (seen.has(p)) return "Kh\xF4ng th\u1EC3 t\u1EA1o v\xF2ng l\u1EB7p trong s\u01A1 \u0111\u1ED3.";
      seen.add(p);
      p = parents.get(p);
    }
  }
  return null;
}

// lib/discovery.ts
function discoveredInventory(sections2, updated, previous = [], now = Date.now()) {
  const records = /* @__PURE__ */ new Map();
  const own = new Set(list(sections2.addresses).map((a) => String(a.address || "").split("/")[0]));
  const add = (c, source, status2, at) => {
    if (!validIP(c.ip) || own.has(c.ip)) return;
    const mac = String(c.mac || "").toLowerCase();
    const id = "device-auto-" + ((mac ? mac.replace(/[^a-z0-9]/g, "").slice(0, 12) + "-" : "") + c.ip.replaceAll(".", "-"));
    const old = previous.find((p) => p.id === id || p.ip === c.ip);
    const active2 = status2 === "online";
    records.set(c.ip, { id, ip: c.ip, mac, name: c.hostname || old?.name || c.ip, port: c.port || "", source, status: status2, checkedAt: at, lastSeen: active2 ? at : old?.lastSeen || null, offlineSince: status2 === "offline" ? old?.offlineSince || at : null });
  };
  for (const c of list(sections2.leases)) {
    const mac = c["active-mac-address"] || c["mac-address"] || "";
    const host = list(sections2.hosts).find((h) => String(h["mac-address"] || "").toLowerCase() === String(mac).toLowerCase());
    add({ ip: c["active-address"] || c.address, mac, hostname: c["host-name"], port: host?.["on-interface"] || "" }, "DHCP", c.status === "bound" ? "leased" : "known", updated.leases || 0);
  }
  for (const c of list(sections2.pppactive)) {
    if (c.service && c.service !== "pppoe") continue;
    add({ ip: c.address, mac: c["caller-id"], hostname: c.name, port: "" }, "PPPoE", "online", updated.pppactive || 0);
  }
  for (const old of previous) {
    if (!["DHCP", "PPPoE"].includes(old.source)) continue;
    if ([...records.values()].some((r) => r.id === old.id || r.ip === old.ip)) continue;
    const offlineSince = old.offlineSince || now;
    if (now - offlineSince < 6e5) records.set(old.ip, { ...old, status: "missing", offlineSince });
  }
  return [...records.values()];
}
async function refreshDiscovery(db2, project, now) {
  const key2 = (s) => project === "main" ? s : project + ":" + s;
  const names = ["leases", "hosts", "addresses", "pppactive"];
  const rows = await db2.prepare(`SELECT c.name,c.data,h.updated_at FROM section_chunks c JOIN section_heads h ON c.name=h.name AND c.generation=h.generation WHERE c.name IN (${names.map(() => "?").join(",")}) ORDER BY c.name,c.part`).bind(...names.map(key2)).all();
  const sections2 = {}, updated = {};
  for (const r of rows.results) {
    const name = project === "main" ? r.name : r.name.slice(project.length + 1);
    (sections2[name] ||= []).push(...JSON.parse(r.data));
    updated[name] = r.updated_at;
  }
  const old = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(key2("discovery")).first();
  const devices = discoveredInventory(sections2, updated, old ? JSON.parse(old.value).devices : [], now);
  await db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(key2("discovery"), JSON.stringify({ devices, updatedAt: now })).run();
}

// app/api/ingest/route.ts
init_core();
init_projects();

// lib/wan-alerts.ts
function wanProbeTransition(prior, probe, now) {
  if (probe.error) return { status: "unknown", confirmedStatus: prior?.confirmedStatus || (prior?.status === "online" || prior?.status === "offline" ? prior.status : null), failures: 0, transition: null };
  const failed = probe.received === 0;
  const continuous = prior && now - prior.at < 15e4;
  const failures2 = failed ? continuous ? (prior.failures || 0) + 1 : 1 : 0;
  const status2 = failed ? failures2 >= 2 ? "offline" : "checking" : "online";
  const previous = prior?.confirmedStatus || (prior?.status === "online" || prior?.status === "offline" ? prior.status : null);
  const confirmedStatus = status2 === "checking" ? previous : status2;
  const transition = status2 === "offline" && previous !== "offline" ? "offline" : status2 === "online" && previous === "offline" ? "online" : null;
  return { status: status2, confirmedStatus, failures: failures2, transition };
}

// server/wan-reminders.ts
init_core();
init_projects();

// lib/wan-reminders.ts
function planWanReminders(previous, conditions, repeatMinutes, now) {
  const next = {}, due = [];
  for (const condition of conditions) {
    const old = previous[condition.interface];
    if (condition.state === "unknown") {
      if (old) next[condition.interface] = old;
      continue;
    }
    if (condition.state === "online") continue;
    const incident = old ? { ...old } : { since: now, lastAlertAt: now, repeatMinutes };
    if (incident.repeatMinutes !== repeatMinutes) {
      incident.repeatMinutes = repeatMinutes;
      incident.lastAlertAt = now;
    }
    if ([30, 60].includes(repeatMinutes) && now - incident.lastAlertAt >= repeatMinutes * 6e4) {
      due.push(condition);
      incident.lastAlertAt = now;
    }
    next[condition.interface] = incident;
  }
  return { next, due };
}

// server/wan-reminders.ts
init_telegram();
var active = /* @__PURE__ */ new Set();
async function sendWanReminders(db2, project, now = Date.now()) {
  if (active.has(project)) return;
  active.add(project);
  try {
    const read = async (key2, fallback) => {
      const row = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(scopedKey(project, key2)).first();
      return row ? JSON.parse(row.value) : fallback;
    };
    const config = await read("wan", {}), repeatMinutes = [30, 60].includes(config.notifyRepeatMinutes) ? config.notifyRepeatMinutes : 0;
    const router = await db2.prepare("SELECT last_seen,metrics FROM router WHERE id=?").bind(project).first();
    if (!router?.metrics || now - router.last_seen > 15e4) return;
    const keys = ["wanmembers", "pppoe", "dhcpclients", "routes", "interfaces", "vlans"].map((k) => scopedKey(project, k));
    const rows = await db2.prepare(`SELECT c.name,c.data FROM section_chunks c JOIN section_heads h ON c.name=h.name AND c.generation=h.generation WHERE c.name IN (${keys.map(() => "?").join(",")}) ORDER BY c.name,c.part`).bind(...keys).all();
    const sections2 = {};
    for (const row of rows.results) {
      const key2 = project === "main" ? row.name : row.name.slice(project.length + 1);
      (sections2[key2] ||= []).push(...JSON.parse(row.data));
    }
    const names = config.manual ? listNames(config.wans) : wanNames(sections2), metrics = JSON.parse(router.metrics), probes = await read("wan_probe_latest", { results: [] });
    const conditions = names.map((name) => {
      const metric = list(metrics.stats).find((s) => s.name === name), probe = probes.results.find((p) => p.interface === name), freshProbe = probe && now - probe.at < 15e4;
      const base = { interface: name, label: String(config.aliases?.[name] || name) };
      if (metric?.running !== void 0 && !truth(metric.running)) return { ...base, state: "offline", reason: "Link v\u1EABn m\u1EA5t k\u1EBFt n\u1ED1i" };
      if (freshProbe && (probe.status === "offline" || probe.status === "checking" && probe.confirmedStatus === "offline")) return { ...base, state: "offline", reason: "Internet v\u1EABn m\u1EA5t k\u1EBFt n\u1ED1i" };
      if (config.manual && names.length >= 2) {
        return { ...base, state: freshProbe && probe.status === "online" ? "online" : "unknown" };
      }
      return { ...base, state: metric?.running === void 0 ? "unknown" : "online" };
    });
    const { next, due } = planWanReminders(await read("wan_reminder_state", {}), conditions, repeatMinutes, now);
    await db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(scopedKey(project, "wan_reminder_state"), JSON.stringify(next)).run();
    if (due.length) {
      const info = await findProject(db2, project), message = `\u{1F501} NetWatch \xB7 ${info?.name || project}
Nh\u1EAFc l\u1EA1i m\u1ED7i ${repeatMinutes} ph\xFAt \xB7 s\u1EF1 c\u1ED1 WAN ch\u01B0a kh\u1EAFc ph\u1EE5c
` + due.map((w) => `\u{1F534} ${w.label} (${w.interface}): ${w.reason}`).join("\n");
      await sendTelegram(db2, project, message);
    }
  } finally {
    active.delete(project);
  }
}
function listNames(value) {
  return Array.isArray(value) ? [...new Set(value)].slice(0, 8) : [];
}

// app/api/ingest/route.ts
init_telegram();
async function POST2(req) {
  try {
    const auth = req.headers.get("authorization");
    if (!auth?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const db2 = database(), id = projectId(req);
    const router = await db2.prepare("SELECT * FROM router WHERE id=?").bind(id).first();
    if (!router || await sha256(auth.slice(7)) !== router.token_hash) return json({ error: "Unauthorized" }, 401);
    const project = await findProject(db2, id);
    if (project?.vendor === "nec") return json({ error: "NEC ch\u1EC9 nh\u1EADn d\u1EEF li\u1EC7u t\u1EEB b\u1ED9 thu th\u1EADp SNMP n\u1ED9i b\u1ED9" }, 403);
    const reader = req.body?.getReader();
    if (!reader) return json({ error: "Empty body" }, 400);
    let size = 0;
    const chunks = [];
    while (true) {
      const r = await reader.read();
      if (r.done) break;
      size += r.value.byteLength;
      if (size > 65536) {
        await reader.cancel();
        return json({ error: "Payload too large" }, 413);
      }
      chunks.push(r.value);
    }
    const raw = new Uint8Array(size);
    let offset = 0;
    for (const c of chunks) {
      raw.set(c, offset);
      offset += c.length;
    }
    let body;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    return await storeTelemetry(db2, id, body);
  } catch {
    return json({ error: "Unable to store telemetry" }, 500);
  }
}
async function storeTelemetry(db2, id, body) {
  try {
    const router = await db2.prepare("SELECT * FROM router WHERE id=?").bind(id).first();
    if (!router || !await findProject(db2, id)) return json({ error: "Project disconnected" }, 409);
    const error = ingestError(body);
    if (error) return json({ error }, 400);
    if (body.kind === "section" && body.section.startsWith("ppp")) {
      const allowed = { pppactive: ["name", "service", "caller-id", "address", "uptime", "session-id"], pppaccounts: ["name", "service", "profile", "local-address", "remote-address", "caller-id", "disabled"], pppprofiles: ["name", "local-address", "remote-address", "rate-limit", "only-one", "use-encryption"], pppservers: ["service-name", "interface", "default-profile", "disabled", "max-mtu", "max-mru", "one-session-per-host", "max-sessions"] };
      body.rows = body.rows.map((row) => Object.fromEntries((allowed[body.section] || []).filter((k) => row?.[k] !== void 0 && ["string", "number", "boolean"].includes(typeof row[k])).map((k) => [k, row[k]])));
    }
    const now = Date.now(), statements = [], telegramAlerts = [];
    let wanTargets = [];
    const read = async (k, f) => {
      const r = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(scopedKey(id, k)).first();
      return r ? JSON.parse(r.value) : f;
    };
    const topology = await read("topology", { revision: 0, devices: [] });
    const event = (level, message) => db2.prepare("INSERT INTO events(id,at,level,message,project_id) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(), now, level, message, id);
    if (body.kind === "metrics") {
      if (router.last_seen && now - router.last_seen < 2e4) return json({ error: "Wait 20 seconds between metrics" }, 429);
      const prev = router.metrics ? JSON.parse(router.metrics) : null;
      const calculated = rates(body, prev, now, router.last_seen), minute = Math.floor(now / 6e4) * 6e4, data2 = JSON.stringify({ rates: calculated, cpu: body.resource["cpu-load"] });
      const wanConfig = await read("wan", { wans: [], aliases: {}, manual: false });
      if (wanConfig.manual && Array.isArray(wanConfig.wans) && wanConfig.wans.length >= 2) wanTargets = [...new Set(wanConfig.wans)].slice(0, 8).filter((n) => list(body.stats).some((s) => s.name === n)).map((n) => ({ interface: n }));
      if (router.last_seen && now - router.last_seen > 18e4) statements.push(db2.prepare("DELETE FROM settings WHERE key GLOB 'telegram_outbox:*' AND json_valid(value) AND json_extract(value,'$.project')=? AND json_extract(value,'$.target')<>'project'").bind(id));
      if (router.last_seen && now - router.last_seen > 18e4) for (const key2 of ["probe_latest", "device_alert_state", "wan_probe_latest", "wan_reminder_state"]) statements.push(db2.prepare("DELETE FROM settings WHERE key=?").bind(scopedKey(id, key2)));
      statements.push(db2.prepare("UPDATE router SET previous=metrics,previous_at=last_seen,metrics=?,last_seen=? WHERE id=?").bind(JSON.stringify(body), now, id));
      statements.push(id === "main" ? db2.prepare("INSERT INTO history(minute,data) VALUES (?,?) ON CONFLICT(minute) DO UPDATE SET data=excluded.data").bind(minute, data2) : db2.prepare("INSERT INTO project_history(project_id,minute,data) VALUES (?,?,?) ON CONFLICT(project_id,minute) DO UPDATE SET data=excluded.data").bind(id, minute, data2));
      let selectedWans = Array.isArray(wanConfig.wans) && wanConfig.manual ? wanConfig.wans : [];
      if (!wanConfig.manual) {
        const keys = ["wanmembers", "pppoe", "dhcpclients", "routes", "interfaces", "vlans"].map((k) => scopedKey(id, k));
        const rows = await db2.prepare(`SELECT c.name,c.data FROM section_chunks c JOIN section_heads h ON c.name=h.name AND c.generation=h.generation WHERE c.name IN (${keys.map(() => "?").join(",")}) ORDER BY c.name,c.part`).bind(...keys).all();
        const sections2 = {};
        for (const row of rows.results) {
          const key2 = id === "main" ? row.name : row.name.slice(id.length + 1);
          (sections2[key2] ||= []).push(...JSON.parse(row.data));
        }
        selectedWans = wanNames(sections2);
      }
      if (prev && now - router.last_seen <= 18e4) for (const s of list(body.stats)) {
        const old = list(prev.stats).find((x) => x.name === s.name);
        if (old && old.running !== void 0 && s.running !== void 0 && truth(old.running) !== truth(s.running)) {
          const online = truth(s.running);
          statements.push(event(online ? "info" : "warning", `${s.name}: ${online ? "c\xF3 k\u1EBFt n\u1ED1i" : "m\u1EA5t k\u1EBFt n\u1ED1i"}`));
          if (selectedWans.includes(s.name)) {
            const label = String(wanConfig.aliases?.[s.name] || s.name);
            telegramAlerts.push({ target: "link:" + s.name, message: `${online ? "\u{1F7E2}" : "\u{1F534}"} WAN ${label} (${s.name}): ${online ? "Link \u0111\xE3 ph\u1EE5c h\u1ED3i" : "Link m\u1EA5t k\u1EBFt n\u1ED1i"}. \u0110\xE2y l\xE0 tr\u1EA1ng th\xE1i interface, ch\u01B0a x\xE1c nh\u1EADn Internet b\u1EB1ng ping.` });
          }
        }
      }
    } else if (body.kind === "wan-probes") {
      const config = await read("wan", { wans: [], aliases: {}, manual: false });
      const expected = !!config.manual && Array.isArray(config.wans) ? [...new Set(config.wans)].slice(0, 8) : [];
      if (expected.length < 2) return json({ error: "WAN checks require at least two manually selected interfaces" }, 409);
      const metricNames = new Set(list(router.metrics ? JSON.parse(router.metrics).stats : []).map((x) => x.name));
      if (expected.some((n) => !metricNames.has(n))) return json({ error: "A selected WAN interface is not present on this router" }, 409);
      const old = await read("wan_probe_latest", { results: [] });
      if (old.at && now - old.at < 2e4) return json({ error: "Wait 20 seconds between WAN probes" }, 429);
      const results = [], seen = /* @__PURE__ */ new Set();
      for (const p of body.results) {
        if (!expected.includes(p.interface) || seen.has(p.interface)) return json({ error: "Unconfigured or duplicate WAN interface" }, 400);
        seen.add(p.interface);
        const prior = old.results.find((x) => x.interface === p.interface);
        const { status: status2, confirmedStatus, failures: failures2, transition } = wanProbeTransition(prior, p, now);
        const label = String(config.aliases?.[p.interface] || p.interface);
        results.push({ interface: p.interface, label, status: status2, confirmedStatus, failures: failures2, received: p.received, rttMs: pingRttMs(p), error: !!p.error, at: now, lastSuccessAt: status2 === "online" ? now : prior?.lastSuccessAt || null });
        if (transition) {
          const down = transition === "offline";
          const message = `${label} (${p.interface}): ${down ? "m\u1EA5t k\u1EBFt n\u1ED1i Internet sau 2 l\u1EA7n ki\u1EC3m tra th\u1EA5t b\u1EA1i" : "Internet \u0111\xE3 k\u1EBFt n\u1ED1i tr\u1EDF l\u1EA1i"}`;
          statements.push(event(down ? "warning" : "info", message));
          telegramAlerts.push({ target: "internet:" + p.interface, message: `${down ? "\u{1F534}" : "\u{1F7E2}"} ${message}` });
        }
      }
      statements.push(db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(scopedKey(id, "wan_probe_latest"), JSON.stringify({ at: now, results: [...old.results.filter((x) => !seen.has(x.interface)), ...results] })));
    } else if (body.kind === "probes") {
      if (!router.last_seen || now - router.last_seen > 18e4) body.results = body.results.map((p) => ({ ...p, error: true }));
      const old = await read("probe_latest", { results: [] });
      if (old.at && now - old.at < 2e4) return json({ error: "Wait 20 seconds between probes" }, 429);
      const configured = new Map(topology.devices.filter((d) => d.enabled && !d.virtual).map((d) => [d.id, d]));
      const ids = /* @__PURE__ */ new Set(), results = [], previousAlerts = await read("device_alert_state", {}), nextAlerts = {};
      for (const p of body.results) {
        const target = configured.get(p.id);
        if (!target || target.ip !== p.ip || ids.has(p.id)) return json({ error: "Unconfigured or duplicate ping target" }, 400);
        ids.add(p.id);
        const prior = old.results.find((x) => x.id === p.id && x.ip === p.ip), was = previousAlerts[p.id]?.ip === p.ip ? previousAlerts[p.id] : null;
        const failed = !p.error && p.received === 0;
        const continuous = prior && now - prior.at < 15e4;
        const result = { consecutiveFailures: failed ? continuous ? (prior.consecutiveFailures || 1) + 1 : 1 : 0, offlineSince: failed ? continuous && prior.received === 0 && !prior.error ? prior.offlineSince || now : now : null, lastSuccessAt: p.received > 0 ? now : prior?.lastSuccessAt || null, id: p.id, ip: p.ip, sent: 2, received: p.received, rttMs: pingRttMs(p), error: !!p.error, at: now };
        results.push(result);
        if (prior && now - prior.at < 12e4 && !prior.error && !result.error && prior.received === 0 !== (result.received === 0)) statements.push(event(result.received === 0 ? "warning" : "info", `${target.name} (${p.ip}): ${result.received === 0 ? "kh\xF4ng ph\u1EA3n h\u1ED3i ping" : "ping th\xF4ng tr\u1EDF l\u1EA1i"}`));
        if (target.notifyEnabled !== true) continue;
        if (failed && result.consecutiveFailures >= 2) {
          const repeat = [0, 30, 60].includes(target.notifyRepeatMinutes) ? target.notifyRepeatMinutes : 0, due = !was || repeat > 0 && now - (was.lastAlertAt || 0) >= repeat * 6e4;
          if (due) {
            const message = `${target.name} (${p.ip}): ${was ? "v\u1EABn Offline, ch\u01B0a kh\u1EAFc ph\u1EE5c" : "m\u1EA5t k\u1EBFt n\u1ED1i ping sau 2 l\u1EA7n ki\u1EC3m tra"}`;
            if (!was) statements.push(event("warning", message));
            telegramAlerts.push({ target: p.id, message: `\u{1F534} ${message}` });
            nextAlerts[p.id] = { ip: p.ip, name: target.name, offlineSince: was?.offlineSince || result.offlineSince || now, lastAlertAt: now, repeatMinutes: repeat };
          } else nextAlerts[p.id] = was;
        } else if (was && !p.error && p.received > 0) {
          const message = `${target.name} (${p.ip}): k\u1EBFt n\u1ED1i ping \u0111\xE3 ph\u1EE5c h\u1ED3i`;
          statements.push(event("info", message));
          telegramAlerts.push({ target: p.id, message: `\u{1F7E2} ${message}` });
        } else if (was && p.error) nextAlerts[p.id] = was;
      }
      for (const d of topology.devices) if (d.enabled && !d.virtual && d.notifyEnabled === true && previousAlerts[d.id] && !nextAlerts[d.id] && !ids.has(d.id)) nextAlerts[d.id] = previousAlerts[d.id];
      statements.push(db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(scopedKey(id, "probe_latest"), JSON.stringify({ at: now, results })), db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(scopedKey(id, "device_alert_state"), JSON.stringify(nextAlerts)));
    } else {
      const name = scopedKey(id, body.section);
      statements.push(db2.prepare("INSERT INTO section_chunks(name,generation,part,data,received_at) VALUES (?,?,?,?,?) ON CONFLICT(name,generation,part) DO UPDATE SET data=excluded.data,received_at=excluded.received_at").bind(name, body.generation, body.part, JSON.stringify(body.rows), now));
      if (body.final) {
        const existing = await db2.prepare("SELECT COUNT(*) AS n FROM section_chunks WHERE name=? AND generation=? AND part<?").bind(name, body.generation, body.part).first();
        if (Number(existing?.n) !== body.part) return json({ error: "Missing section chunks" }, 409);
        statements.push(db2.prepare("INSERT INTO section_heads(name,generation,updated_at) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET generation=excluded.generation,updated_at=excluded.updated_at").bind(name, body.generation, now), db2.prepare("DELETE FROM section_chunks WHERE name=? AND generation<>?").bind(name, body.generation));
      }
    }
    if (Math.floor(now / 3e4) % 10 === 0) {
      statements.push(id === "main" ? db2.prepare("DELETE FROM history WHERE minute IN (SELECT minute FROM history WHERE minute<? LIMIT 500)").bind(now - 7 * 864e5) : db2.prepare("DELETE FROM project_history WHERE project_id=? AND minute IN (SELECT minute FROM project_history WHERE project_id=? AND minute<? LIMIT 500)").bind(id, id, now - 7 * 864e5));
      statements.push(db2.prepare("DELETE FROM events WHERE id IN (SELECT id FROM events WHERE project_id=? ORDER BY at DESC LIMIT -1 OFFSET 300)").bind(id));
      statements.push(db2.prepare("DELETE FROM section_chunks WHERE received_at<? AND generation NOT IN (SELECT generation FROM section_heads)").bind(now - 36e5));
    }
    await db2.batch(statements);
    if (["metrics", "probes", "wan-probes"].includes(body.kind)) await recordPacket(db2, id, body, now);
    if (body.kind === "section" && body.final && ["leases", "hosts", "addresses", "pppactive"].includes(body.section)) await refreshDiscovery(db2, id, now);
    const allowedAlerts = [];
    for (const alert of telegramAlerts) {
      if ((body.kind === "probes" || body.kind === "wan-probes") && (!router.last_seen || now - router.last_seen > 18e4)) continue;
      if (!await inMaintenance(db2, id, alert.target, now)) allowedAlerts.push(alert);
    }
    let alertChunk = [];
    let alertSize = 0;
    for (const alert of allowedAlerts) {
      if (alertSize + alert.message.length > 3e3 && alertChunk.length) {
        await sendTelegram(db2, id, alertChunk.map((a) => a.message).join("\n"), "children", alertChunk);
        alertChunk = [];
        alertSize = 0;
      }
      alertChunk.push(alert);
      alertSize += alert.message.length + 1;
    }
    if (alertChunk.length) await sendTelegram(db2, id, alertChunk.map((a) => a.message).join("\n"), "children", alertChunk);
    if (["metrics", "wan-probes"].includes(body.kind)) await sendWanReminders(db2, id, now);
    return json({ ok: true, receivedAt: now, ...body.kind === "metrics" ? { targets: topology.devices.filter((d) => d.enabled && !d.virtual).map((d) => ({ id: d.id, ip: d.ip })), targetRevision: topology.revision, wanTargets } : {} });
  } catch {
    return json({ error: "Unable to store telemetry" }, 500);
  }
}

// server/nec.ts
init_projects();
init_core();
var busy = /* @__PURE__ */ new Set();
var stopped = false;
var key = (id) => scopedKey(id, "nec_snmp");
function necStored(id) {
  const row = sqlite.prepare("SELECT value FROM settings WHERE key=?").get(key(id));
  return row?.value || null;
}
function necConfig(id) {
  const value = necStored(id);
  return value ? JSON.parse(decryptSecret(value)) : null;
}
function necStatus(id) {
  const config = necConfig(id), row = sqlite.prepare("SELECT value FROM settings WHERE key=?").get(scopedKey(id, "nec_status"));
  return { config: config ? { enabled: config.enabled, host: config.host, port: config.port, hasCommunity: true } : { enabled: false, host: "", port: 161, hasCommunity: false }, status: row ? JSON.parse(row.value) : null, busy: busy.has(id) };
}
async function saveNEC(id, input) {
  if (busy.has(id)) throw Error("\u0110ang \u0111\u1ECDc SNMP, ch\u1EDD t\u1ED1i \u0111a 15 gi\xE2y r\u1ED3i th\u1EED l\u1EA1i.");
  const config = validateNECConfig(input, necConfig(id) || void 0), value = encryptSecret(JSON.stringify(config));
  const hash = await sha256(secret());
  sqlite.transaction(() => {
    if (!sqlite.prepare("SELECT id FROM projects WHERE id=? AND vendor='nec'").get(id)) throw Error("D\u1EF1 \xE1n NEC kh\xF4ng c\xF2n t\u1ED3n t\u1EA1i.");
    sqlite.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key(id), value);
    sqlite.prepare("INSERT INTO router(id,token_hash,paired_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash").run(id, hash, Date.now());
    sqlite.prepare("DELETE FROM settings WHERE key=?").run(scopedKey(id, "nec_status"));
  })();
  return necStatus(id);
}
async function pollNEC(id) {
  if (stopped || busy.has(id)) return;
  const saved = necStored(id), config = necConfig(id);
  if (!config?.enabled) return;
  busy.add(id);
  const at = Date.now();
  try {
    const metrics = await collectNEC(config);
    if (stopped || necStored(id) !== saved) return;
    const generation = String(at);
    for (let i = 0; i < metrics.stats.length; i += 50) {
      const response2 = await storeTelemetry(db, id, { schema: 1, kind: "section", section: "interfaces", generation, part: i / 50, final: i + 50 >= metrics.stats.length, rows: metrics.stats.slice(i, i + 50) });
      if (!response2.ok) throw Error("Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c b\u1EA3ng interface.");
    }
    const response = await storeTelemetry(db, id, { schema: 1, kind: "metrics", ...metrics });
    if (!response.ok && response.status !== 429) throw Error("Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c d\u1EEF li\u1EC7u SNMP.");
    if (necStored(id) === saved) sqlite.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(scopedKey(id, "nec_status"), JSON.stringify({ at, lastSuccessAt: Date.now(), ok: true, error: null }));
  } catch (error) {
    if (necStored(id) === saved) {
      const old = necStatus(id).status;
      sqlite.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(scopedKey(id, "nec_status"), JSON.stringify({ at, ok: false, lastSuccessAt: old?.lastSuccessAt || null, error: error instanceof Error ? error.message : "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c SNMP." }));
    }
  } finally {
    busy.delete(id);
  }
}
function startNEC() {
  let running = false;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const projects = sqlite.prepare("SELECT id FROM projects WHERE vendor='nec'").all();
      for (const { id } of projects) {
        if (stopped) break;
        const status2 = necStatus(id);
        if (status2.config.enabled && (!status2.status?.at || Date.now() - status2.status.at >= 3e4)) await pollNEC(id);
      }
    } catch {
      console.error("NetWatch NEC: kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh SNMP.");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 5e3);
  timer.unref();
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

// app/api/nec/route.ts
async function authorize(req) {
  if (await browserUser() !== "owner") return json({ error: "Ch\u1EC9 qu\u1EA3n tr\u1ECB vi\xEAn \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh SNMP" }, 403);
  const project = await findProject(database(), projectId(req));
  if (project?.vendor !== "nec") return json({ error: "D\u1EF1 \xE1n kh\xF4ng s\u1EED d\u1EE5ng NEC" }, 400);
  return null;
}
async function GET2(req) {
  try {
    const error = await authorize(req);
    if (error) return error;
    return json(necStatus(projectId(req)));
  } catch {
    return json({ error: "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh SNMP" }, 400);
  }
}
async function POST3(req) {
  try {
    const error = await authorize(req);
    if (error) return error;
    if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
    const id = projectId(req), input = await req.json();
    if (input.action === "poll") {
      if (necStatus(id).busy) return json({ error: "\u0110ang \u0111\u1ECDc SNMP, ch\u1EDD v\xE0i gi\xE2y r\u1ED3i ki\u1EC3m tra l\u1EA1i." }, 409);
      if (!necStatus(id).config.enabled) return json({ error: "L\u01B0u v\xE0 b\u1EADt SNMP tr\u01B0\u1EDBc khi ki\u1EC3m tra" }, 400);
      await pollNEC(id);
      return json(necStatus(id));
    }
    return json(await saveNEC(id, input));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c SNMP" }, 400);
  }
}

// server/disclaimer.ts
init_version();

// lib/disclaimer.ts
var DISCLAIMER_UPDATED = "15/11/2026";
var DISCLAIMER_SUMMARY = "NetWatch l\xE0 ph\u1EA7n m\u1EC1m c\u1ED9ng \u0111\u1ED3ng, \u0111\u01B0\u1EE3c cung c\u1EA5p theo hi\u1EC7n tr\u1EA1ng v\xE0 c\xF3 th\u1EC3 c\xF3 l\u1ED7i. H\xE3y sao l\u01B0u, th\u1EED nghi\u1EC7m tr\u01B0\u1EDBc khi d\xF9ng tr\xEAn m\u1EA1ng \u0111ang ho\u1EA1t \u0111\u1ED9ng; vi\u1EC7c thu th\u1EADp d\u1EEF li\u1EC7u v\xE0 ping c\xF3 th\u1EC3 \u1EA3nh h\u01B0\u1EDFng hi\u1EC7u n\u0103ng ho\u1EB7c \u0111\u1ED9 \u1ED5n \u0111\u1ECBnh trong m\u1ED9t s\u1ED1 m\xF4i tr\u01B0\u1EDDng.";
var DISCLAIMER_SECTIONS = [
  {
    "title": "1. Ph\u1EA1m vi v\xE0 t\xEDnh ch\u1EA5t ph\u1EA7n m\u1EC1m",
    "paragraphs": [
      "NetWatch l\xE0 c\xF4ng c\u1EE5 h\u1ED7 tr\u1EE3 gi\xE1m s\xE1t m\u1EA1ng do c\u1ED9ng \u0111\u1ED3ng s\u1EED d\u1EE5ng v\xE0 \u0111\xF3ng g\xF3p. Ph\u1EA7n m\u1EC1m \u0111\u01B0\u1EE3c cung c\u1EA5p theo hi\u1EC7n tr\u1EA1ng, t\xF9y kh\u1EA3 n\u0103ng s\u1EB5n c\xF3; kh\xF4ng c\xF3 cam k\u1EBFt ho\u1EA1t \u0111\u1ED9ng li\xEAn t\u1EE5c, kh\xF4ng c\xF3 l\u1ED7i, t\u01B0\u01A1ng th\xEDch v\u1EDBi m\u1ECDi thi\u1EBFt b\u1ECB/phi\xEAn b\u1EA3n RouterOS ho\u1EB7c ph\xF9 h\u1EE3p cho m\u1ECDi m\u1EE5c \u0111\xEDch. H\u1ED7 tr\u1EE3 c\u1ED9ng \u0111\u1ED3ng kh\xF4ng k\xE8m cam k\u1EBFt th\u1EDDi gian ph\u1EA3n h\u1ED3i hay kh\u1EAFc ph\u1EE5c s\u1EF1 c\u1ED1."
    ]
  },
  {
    "title": "2. R\u1EE7i ro khi v\u1EADn h\xE0nh",
    "paragraphs": [
      "Script tr\xEAn router, c\xE1c ph\xE9p ping, truy v\u1EA5n th\xF4ng s\u1ED1, g\u1EEDi d\u1EEF li\u1EC7u, k\u1EBFt n\u1ED1i d\u1ECBch v\u1EE5 ngo\xE0i v\xE0 c\u1EADp nh\u1EADt ph\u1EA7n m\u1EC1m c\xF3 th\u1EC3 ph\xE1t sinh t\u1EA3i, l\u01B0u l\u01B0\u1EE3ng, l\u1ED7i t\u01B0\u01A1ng th\xEDch ho\u1EB7c t\xE1c \u0111\u1ED9ng gi\xE1n ti\u1EBFp \u0111\u1EBFn \u0111\u1ED9 \u1ED5n \u0111\u1ECBnh c\u1EE7a thi\u1EBFt b\u1ECB v\xE0 m\u1EA1ng. Kh\xF4ng th\u1EC3 b\u1EA3o \u0111\u1EA3m r\u1EB1ng thao t\xE1c gi\xE1m s\xE1t ho\xE0n to\xE0n kh\xF4ng \u1EA3nh h\u01B0\u1EDFng k\u1EBFt n\u1ED1i WAN/PPPoE.",
      "Th\xF4ng tin tr\xEAn trang, nh\u1EADt k\xFD v\xE0 c\u1EA3nh b\xE1o Telegram c\xF3 th\u1EC3 tr\u1EC5, thi\u1EBFu ho\u1EB7c kh\xF4ng ch\xEDnh x\xE1c khi m\u1EA5t k\u1EBFt n\u1ED1i, d\u1EEF li\u1EC7u c\u0169, c\u1EA5u h\xECnh ch\u01B0a ph\xF9 h\u1EE3p ho\u1EB7c d\u1ECBch v\u1EE5 b\xEAn ngo\xE0i l\u1ED7i. Kh\xF4ng d\xF9ng NetWatch l\xE0m ngu\u1ED3n c\u1EA3nh b\xE1o duy nh\u1EA5t cho h\u1EC7 th\u1ED1ng quan tr\u1ECDng."
    ]
  },
  {
    "title": "3. Vi\u1EC7c ng\u01B0\u1EDDi tri\u1EC3n khai c\u1EA7n th\u1EF1c hi\u1EC7n",
    "paragraphs": [
      "Ch\u1EC9 tri\u1EC3n khai tr\xEAn thi\u1EBFt b\u1ECB/m\u1EA1ng m\xE0 b\u1EA1n \u0111\u01B0\u1EE3c ph\xE9p qu\u1EA3n tr\u1ECB. \u0110\u1ECDc v\xE0 hi\u1EC3u script tr\u01B0\u1EDBc khi import; sao l\u01B0u c\u1EA5u h\xECnh router v\xE0 d\u1EEF li\u1EC7u NetWatch, ki\u1EC3m tra kh\u1EA3 n\u0103ng ph\u1EE5c h\u1ED3i, th\u1EED nghi\u1EC7m trong m\xF4i tr\u01B0\u1EDDng ph\xF9 h\u1EE3p v\xE0 b\u1ED1 tr\xED th\u1EDDi gian b\u1EA3o tr\xEC tr\u01B0\u1EDBc khi c\xE0i \u0111\u1EB7t ho\u1EB7c n\xE2ng c\u1EA5p.",
      "Theo d\xF5i t\xE0i nguy\xEAn v\xE0 k\u1EBFt n\u1ED1i sau khi b\u1EADt gi\xE1m s\xE1t; gi\u1EA3m t\u1EA7n su\u1EA5t ho\u1EB7c t\u1EA1m d\u1EEBng b\u1ED9 thu th\u1EADp n\u1EBFu xu\u1EA5t hi\u1EC7n b\u1EA5t th\u01B0\u1EDDng. Chu\u1EA9n b\u1ECB ph\u01B0\u01A1ng \xE1n truy c\u1EADp v\xE0 ph\u1EE5c h\u1ED3i \u0111\u1ED9c l\u1EADp v\u1EDBi NetWatch. T\u1EAFt l\u1ECBch netwatch-upload ch\u1EC9 ng\u1EEBng c\xE1c l\u01B0\u1EE3t ch\u1EA1y m\u1EDBi; l\u01B0\u1EE3t script \u0111ang ch\u1EA1y c\xF3 th\u1EC3 c\u1EA7n th\xEAm th\u1EDDi gian \u0111\u1EC3 k\u1EBFt th\xFAc."
    ]
  },
  {
    "title": "4. D\u1EEF li\u1EC7u, kh\xF3a k\u1EBFt n\u1ED1i v\xE0 d\u1ECBch v\u1EE5 b\xEAn ngo\xE0i",
    "paragraphs": [
      "Ng\u01B0\u1EDDi v\u1EADn h\xE0nh c\u1EA7n b\u1EA3o v\u1EC7 t\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB, th\u01B0 m\u1EE5c d\u1EEF li\u1EC7u, b\u1EA3n sao l\u01B0u, kh\xF3a k\u1EBFt n\u1ED1i v\xE0 token Telegram; kh\xF4ng chia s\u1EBB file c\xE0i \u0111\u1EB7t ho\u1EB7c log c\xF3 ch\u1EE9a th\xF4ng tin b\xED m\u1EADt. T\u1EF1 ki\u1EC3m tra quy\u1EC1n truy c\u1EADp, c\u1EA5u h\xECnh c\xF4ng khai m\xE1y ch\u1EE7 v\xE0 vi\u1EC7c truy\u1EC1n th\xF4ng tin m\u1EA1ng t\u1EDBi Telegram ho\u1EB7c d\u1ECBch v\u1EE5 kh\xE1c. GitHub, Telegram, nh\xE0 m\u1EA1ng v\xE0 c\xE1c d\u1ECBch v\u1EE5 ngo\xE0i c\xF3 th\u1EC3 gi\xE1n \u0111o\u1EA1n ho\u1EB7c thay \u0111\u1ED5i m\xE0 d\u1EF1 \xE1n kh\xF4ng ki\u1EC3m so\xE1t \u0111\u01B0\u1EE3c."
    ]
  },
  {
    "title": "5. Gi\u1EDBi h\u1EA1n tr\xE1ch nhi\u1EC7m v\xE0 quy\u1EC1n theo ph\xE1p lu\u1EADt",
    "paragraphs": [
      "Trong ph\u1EA1m vi ph\xE1p lu\u1EADt \xE1p d\u1EE5ng cho ph\xE9p, t\xE1c gi\u1EA3 v\xE0 ng\u01B0\u1EDDi \u0111\xF3ng g\xF3p kh\xF4ng cung c\u1EA5p b\u1EA3o \u0111\u1EA3m v\u1EC1 ph\u1EA7n m\u1EC1m v\xE0 kh\xF4ng ch\u1ECBu tr\xE1ch nhi\u1EC7m \u0111\u1ED1i v\u1EDBi thi\u1EC7t h\u1EA1i ph\xE1t sinh t\u1EEB vi\u1EC7c s\u1EED d\u1EE5ng, kh\xF4ng s\u1EED d\u1EE5ng \u0111\u01B0\u1EE3c ho\u1EB7c tri\u1EC3n khai/c\u1EA5u h\xECnh ph\u1EA7n m\u1EC1m, bao g\u1ED3m gi\xE1n \u0111o\u1EA1n k\u1EBFt n\u1ED1i, m\u1EA5t d\u1EEF li\u1EC7u, doanh thu hay chi ph\xED kh\xF4i ph\u1EE5c.",
      "N\u1ED9i dung n\xE0y kh\xF4ng lo\u1EA1i tr\u1EEB ho\u1EB7c h\u1EA1n ch\u1EBF c\xE1c quy\u1EC1n c\u1EE7a ng\u01B0\u1EDDi s\u1EED d\u1EE5ng v\xE0 tr\xE1ch nhi\u1EC7m m\xE0 ph\xE1p lu\u1EADt b\u1EAFt bu\u1ED9c \xE1p d\u1EE5ng, c\u0169ng kh\xF4ng thay th\u1EBF th\u1ECFa thu\u1EADn ri\xEAng h\u1EE3p ph\xE1p gi\u1EEFa c\xE1c b\xEAn. \u0110\xE2y l\xE0 th\xF4ng b\xE1o v\u1EC1 \u0111i\u1EC1u ki\u1EC7n v\xE0 r\u1EE7i ro s\u1EED d\u1EE5ng, kh\xF4ng ph\u1EA3i cam k\u1EBFt \u0111\xE3 lo\u1EA1i b\u1ECF m\u1ECDi tr\xE1ch nhi\u1EC7m ph\xE1p l\xFD."
    ]
  }
];

// server/disclaimer.ts
var escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
var disclaimerHTML = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mi\u1EC5n tr\u1EEB tr\xE1ch nhi\u1EC7m v\xE0 l\u01B0u \xFD s\u1EED d\u1EE5ng \xB7 NetWatch</title><style>body{margin:0;background:#f4f7fb;color:#17324b;font:16px/1.75 system-ui,-apple-system,Segoe UI,Arial,sans-serif}main{max-width:900px;margin:32px auto;padding:clamp(20px,5vw,48px);background:white;border:1px solid #d9e3ee;border-radius:18px;box-sizing:border-box}h1{font-size:clamp(24px,5vw,34px);line-height:1.3}h2{font-size:20px;margin-top:30px}a{color:#165ba7;overflow-wrap:anywhere}.notice{padding:18px;border-left:4px solid #b77916;background:#fff8e9;border-radius:8px}.meta{color:#526779;font-size:14px}nav{display:flex;gap:20px;flex-wrap:wrap}p{overflow-wrap:anywhere}@media(max-width:600px){main{margin:12px;border-radius:12px}}</style></head><body><main><nav><a href="/">V\u1EC1 NetWatch</a><a href="/login">\u0110\u0103ng nh\u1EADp</a></nav><h1>Mi\u1EC5n tr\u1EEB tr\xE1ch nhi\u1EC7m v\xE0 l\u01B0u \xFD s\u1EED d\u1EE5ng</h1><p class="meta">NetWatch v${escape(APP_VERSION)} \xB7 C\u1EADp nh\u1EADt n\u1ED9i dung: ${DISCLAIMER_UPDATED}</p><p class="notice">${escape(DISCLAIMER_SUMMARY)}</p>${DISCLAIMER_SECTIONS.map((s) => "<section><h2>" + escape(s.title) + "</h2>" + s.paragraphs.map((p) => "<p>" + escape(p) + "</p>").join("") + "</section>").join("")}<p class="meta">N\u1ED9i dung \u0111\u1EA7y \u0111\u1EE7 \u0111i k\xE8m m\xE3 ngu\u1ED3n t\u1EA1i <a href="https://github.com/phuongtrangpt/netwatch/blob/main/DISCLAIMER.md" rel="noopener noreferrer">DISCLAIMER.md</a>.</p></main></body></html>`;

// server/index.ts
import { createHash as createHash2 } from "node:crypto";

// server/updates.ts
init_version();
import { existsSync as existsSync2, mkdirSync as mkdirSync2, readFileSync as readFileSync4, writeFileSync as writeFileSync2, copyFileSync, createWriteStream, openSync, closeSync } from "node:fs";
import { resolve, join as join3 } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
var REPO = "phuongtrangpt/netwatch";
var root = resolve(".");
var data = resolve(process.env.DATA_DIR || "/data");
var updateDir = join3(data, "updates");
var statusPath = join3(updateDir, "status.json");
var cache = null;
var cacheAt = 0;
var inflight = null;
var busy2 = false;
var lastCheckError = null;
var retryAt = 0;
function newerVersion(candidate, current) {
  const valid = /^\d+\.\d+\.\d+$/;
  if (!valid.test(candidate) || !valid.test(current)) return false;
  const a = candidate.split(".").map(Number), b = current.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}
function parseRelease(value) {
  const version = String(value?.tag_name || "").replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version) || value.draft || value.prerelease) throw Error("B\u1EA3n ph\xE1t h\xE0nh kh\xF4ng h\u1EE3p l\u1EC7.");
  const name = `netwatch-windows-x64-${version}.zip`, asset = value.assets?.find((a) => a.name === name && a.state === "uploaded");
  const url = `https://github.com/${REPO}/releases/download/v${version}/${name}`;
  const valid = asset && asset.browser_download_url === url && /^sha256:[a-f0-9]{64}$/.test(asset.digest || "") && asset.size > 0 && asset.size < 350 * 1024 * 1024;
  return { version, releaseUrl: `https://github.com/${REPO}/releases/tag/v${version}`, notes: String(value.body || "").slice(0, 12e3), ...valid ? { asset: { url, size: asset.size, sha256: asset.digest.slice(7) } } : {} };
}
function platform() {
  if (process.env.SUPERVISOR_TOKEN) return "homeassistant";
  if (process.platform === "win32" && process.arch === "x64" && existsSync2(join3(root, "node.exe")) && existsSync2(join3(root, "update-netwatch.ps1"))) return "windows";
  return "docker";
}
async function fetchLatestRelease(fetcher = fetch) {
  try {
    const r2 = await fetcher(`https://github.com/${REPO}/releases/latest/download/netwatch-update.json`, { signal: AbortSignal.timeout(12e3) });
    if (r2.ok) {
      const result = parseRelease(await r2.json());
      if (result.asset) return result;
    }
  } catch {
  }
  const r = await fetcher(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "NetWatch-updater" }, signal: AbortSignal.timeout(12e3) });
  if (!r.ok) throw Error(r.status === 403 || r.status === 429 ? "GitHub \u0111ang gi\u1EDBi h\u1EA1n ki\u1EC3m tra phi\xEAn b\u1EA3n. Ch\u1EDD v\xE0i ph\xFAt r\u1ED3i th\u1EED l\u1EA1i, ho\u1EB7c t\u1EA3i b\u1EA3n Windows t\u1EEB trang ph\xE1t h\xE0nh." : "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c b\u1EA3n ph\xE1t h\xE0nh t\u1EEB GitHub.");
  return parseRelease(await r.json());
}
async function release() {
  if (cache && Date.now() - cacheAt < 3e5) return cache;
  if (inflight) return inflight;
  if (lastCheckError && Date.now() < retryAt) throw lastCheckError;
  inflight = (async () => {
    try {
      cache = await fetchLatestRelease();
      cacheAt = Date.now();
      lastCheckError = null;
      return cache;
    } catch (error) {
      lastCheckError = error instanceof Error ? error : Error("Kh\xF4ng ki\u1EC3m tra \u0111\u01B0\u1EE3c phi\xEAn b\u1EA3n.");
      retryAt = Date.now() + 6e4;
      throw lastCheckError;
    }
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}
function updateStatus() {
  try {
    const s = JSON.parse(readFileSync4(statusPath, "utf8"));
    if (["downloading", "preparing"].includes(s.phase) && Date.now() - s.at > 66e4) return { phase: "failed", message: "L\u1EA7n c\u1EADp nh\u1EADt tr\u01B0\u1EDBc \u0111\xE3 b\u1ECB gi\xE1n \u0111o\u1EA1n. B\u1EA1n c\xF3 th\u1EC3 th\u1EED l\u1EA1i.", targetVersion: s.targetVersion || null };
    return { phase: String(s.phase || ""), message: String(s.message || "").slice(0, 1e3), targetVersion: s.targetVersion || null, at: s.at || null, ...Number.isFinite(s.totalBytes) && s.totalBytes > 0 && Number.isFinite(s.downloadedBytes) ? { downloadedBytes: Math.min(s.totalBytes, Math.max(0, s.downloadedBytes)), totalBytes: s.totalBytes, percent: Math.min(100, Math.max(0, Math.floor(s.downloadedBytes / s.totalBytes * 100))) } : {} };
  } catch {
    return { phase: "idle", message: "", targetVersion: null };
  }
}
function status(phase, message, targetVersion, progress = null) {
  mkdirSync2(updateDir, { recursive: true, mode: 448 });
  writeFileSync2(statusPath, JSON.stringify({ phase, message, targetVersion, at: Date.now(), ...progress || {} }), { mode: 384 });
}
async function systemInfo() {
  const environment = platform();
  let haPath = null;
  if (environment === "homeassistant") try {
    const r = await fetch("http://supervisor/addons/self/info", { headers: { Authorization: "Bearer " + process.env.SUPERVISOR_TOKEN }, signal: AbortSignal.timeout(4e3) });
    const v = await r.json();
    if (v.result === "ok" && /^[a-zA-Z0-9_-]+$/.test(v.data?.slug)) haPath = "/hassio/addon/" + v.data.slug + "/info";
  } catch {
  }
  try {
    const latest = await release();
    return { currentVersion: APP_VERSION, latestVersion: latest.version, available: newerVersion(latest.version, APP_VERSION), releaseUrl: latest.releaseUrl, notes: latest.notes, environment, canInstall: environment === "windows" && !!latest.asset, homeAssistantPath: haPath, checkedAt: cacheAt, status: updateStatus() };
  } catch (error) {
    return { currentVersion: APP_VERSION, latestVersion: null, available: false, environment, canInstall: false, homeAssistantPath: haPath, checkError: error instanceof Error ? error.message : "Kh\xF4ng ki\u1EC3m tra \u0111\u01B0\u1EE3c c\u1EADp nh\u1EADt.", status: updateStatus() };
  }
}
async function beginUpdate(version, shutdown2) {
  if (platform() !== "windows") throw Error("B\u1EA3n c\xE0i n\xE0y c\u1EA7n c\u1EADp nh\u1EADt qua Home Assistant ho\u1EB7c Docker.");
  if (busy2 || ["downloading", "preparing", "applying", "restarting"].includes(updateStatus().phase)) throw Error("M\u1ED9t l\u1EA7n c\u1EADp nh\u1EADt \u0111ang ch\u1EA1y.");
  const latest = await release();
  if (busy2 || ["downloading", "preparing", "applying", "restarting"].includes(updateStatus().phase)) throw Error("M\u1ED9t l\u1EA7n c\u1EADp nh\u1EADt \u0111ang ch\u1EA1y.");
  if (version !== latest.version || !newerVersion(version, APP_VERSION) || !latest.asset) throw Error("Kh\xF4ng c\xF3 g\xF3i c\u1EADp nh\u1EADt h\u1EE3p l\u1EC7 m\u1EDBi h\u01A1n phi\xEAn b\u1EA3n \u0111ang ch\u1EA1y.");
  busy2 = true;
  status("downloading", "\u0110ang t\u1EA3i g\xF3i c\u1EADp nh\u1EADt t\u1EEB GitHub\u2026", version, { downloadedBytes: 0, totalBytes: latest.asset.size });
  void (async () => {
    const job = join3(updateDir, randomUUID());
    mkdirSync2(job, { recursive: true, mode: 448 });
    const zip = join3(job, "package.zip"), helper = join3(job, "update-netwatch.ps1"), request = join3(job, "request.json");
    const response = await fetch(latest.asset.url, { signal: AbortSignal.timeout(3e5) });
    if (!response.ok || !response.body) throw Error("Kh\xF4ng t\u1EA3i \u0111\u01B0\u1EE3c g\xF3i c\u1EADp nh\u1EADt.");
    let size = 0, lastProgressAt = 0;
    const hash = createHash("sha256");
    const limit = new Transform({ transform(chunk, encoding, callback) {
      size += chunk.length;
      if (size > latest.asset.size) return callback(Error("K\xEDch th\u01B0\u1EDBc g\xF3i c\u1EADp nh\u1EADt kh\xF4ng h\u1EE3p l\u1EC7."));
      hash.update(chunk);
      if (Date.now() - lastProgressAt >= 500 || size === latest.asset.size) {
        lastProgressAt = Date.now();
        status("downloading", "\u0110ang t\u1EA3i g\xF3i c\u1EADp nh\u1EADt t\u1EEB GitHub\u2026", version, { downloadedBytes: size, totalBytes: latest.asset.size });
      }
      callback(null, chunk);
    } });
    await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(zip, { mode: 384 }));
    if (size !== latest.asset.size || hash.digest("hex") !== latest.asset.sha256) throw Error("M\xE3 ki\u1EC3m tra SHA-256 kh\xF4ng kh\u1EDBp; \u0111\xE3 d\u1EEBng c\u1EADp nh\u1EADt.");
    copyFileSync(join3(root, "update-netwatch.ps1"), helper);
    writeFileSync2(request, JSON.stringify({ appRoot: root, dataDir: data, zipPath: zip, sha256: latest.asset.sha256, targetVersion: version, parentPid: process.pid, port: Number(process.env.PORT || 8080) }), { mode: 384 });
    status("preparing", "\u0110ang ki\u1EC3m tra g\xF3i c\xE0i v\xE0 chu\u1EA9n b\u1ECB sao l\u01B0u\u2026", version);
    const quote2 = (value) => "'" + value.replace(/'/g, "''") + "'";
    const command = Buffer.from(`& ${quote2(helper)} -RequestPath ${quote2(request)}`, "utf16le").toString("base64");
    const powershell = join3(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const runner = join3(job, "updater-node.exe"), bootstrap = join3(job, "launch.mjs");
    copyFileSync(process.execPath, runner);
    writeFileSync2(bootstrap, `import {spawn} from 'node:child_process';import {openSync,closeSync} from 'node:fs';
const fd=openSync(${JSON.stringify(join3(job, "helper.log"))},'a');
const child=spawn(${JSON.stringify(powershell)},${JSON.stringify(["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", command])},{cwd:${JSON.stringify(root)},detached:false,windowsHide:true,stdio:['ignore',fd,fd]});closeSync(fd);
child.once('error',e=>{console.error(e);process.exit(1);});child.once('exit',code=>process.exit(code??1));`, { mode: 384 });
    const log = openSync(join3(job, "launcher.log"), "a");
    let child;
    try {
      child = spawn(runner, [bootstrap], { cwd: job, detached: true, stdio: ["ignore", log, log], windowsHide: true });
    } finally {
      closeSync(log);
    }
    let helperExited = false, helperCode = null;
    child.once("exit", (code) => {
      helperExited = true;
      helperCode = code;
    });
    await new Promise((ok, fail) => {
      child.once("spawn", () => ok());
      child.once("error", fail);
    });
    child.unref();
    let ready = false;
    for (let i = 0; i < 1200; i++) {
      if (existsSync2(join3(job, "ready"))) {
        ready = true;
        break;
      }
      if (helperExited || updateStatus().phase === "failed") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!ready) throw Error("Ch\u01B0a th\u1EC3 chu\u1EA9n b\u1ECB c\u1EADp nh\u1EADt; \u1EE9ng d\u1EE5ng ti\u1EBFp t\u1EE5c ch\u1EA1y." + (helperExited ? " Helper exit: " + helperCode : ""));
    status("applying", "\u0110ang d\u1EEBng \u1EE9ng d\u1EE5ng \u0111\u1EC3 sao l\u01B0u v\xE0 thay b\u1EA3n m\u1EDBi\u2026", version);
    shutdown2();
  })().catch((error) => {
    busy2 = false;
    status("failed", error instanceof Error ? error.message : "C\u1EADp nh\u1EADt th\u1EA5t b\u1EA1i; b\u1EA3n hi\u1EC7n t\u1EA1i v\u1EABn ho\u1EA1t \u0111\u1ED9ng.", version);
  });
  return { ok: true, status: updateStatus() };
}

// server/index.ts
init_version();
import { createServer } from "node:http";

// server/support.ts
import { readFileSync as readFileSync5, writeFileSync as writeFileSync3, renameSync as renameSync2 } from "node:fs";
import { join as join4 } from "node:path";
var file = join4(process.env.DATA_DIR || "/data", "support.json");
var defaults = { enabled: true, title: "H\u1ED6 TR\u1EE2 K\u1EF8 THU\u1EACT", message: "N\u1EBFu g\u1EB7p s\u1EF1 c\u1ED1 k\u1EF9 thu\u1EADt ho\u1EB7c m\u1EA5t k\u1EBFt n\u1ED1i m\u1EA1ng, vui l\xF2ng li\xEAn h\u1EC7 k\u1EF9 thu\u1EADt vi\xEAn \u0111\u1EC3 \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3.", name: "Vi\u1EC7t Ph\u01B0\u01A1ng", phone: "0963839369", facebook: "https://www.facebook.com/leviethoaiphuong/", position: "top", audience: "all" };
function getSupport() {
  try {
    return { ...defaults, ...JSON.parse(readFileSync5(file, "utf8")) };
  } catch {
    return defaults;
  }
}
function saveSupport(input) {
  if (!input || typeof input.enabled !== "boolean" || !["top", "bottom"].includes(input.position) || !["all", "viewer"].includes(input.audience)) throw Error("C\u1EA5u h\xECnh kh\xF4ng h\u1EE3p l\u1EC7");
  for (const [key2, max] of Object.entries({ title: 100, message: 500, name: 100, phone: 30, facebook: 300 })) if (typeof input[key2] !== "string" || input[key2].length > max) throw Error("Th\xF4ng tin h\u1ED7 tr\u1EE3 kh\xF4ng h\u1EE3p l\u1EC7");
  if (input.phone && !/^\+?[0-9 .()-]{7,30}$/.test(input.phone)) throw Error("S\u1ED1 \u0111i\u1EC7n tho\u1EA1i kh\xF4ng h\u1EE3p l\u1EC7");
  if (input.facebook) {
    let url;
    try {
      url = new URL(input.facebook);
    } catch {
      throw Error("Li\xEAn k\u1EBFt Facebook kh\xF4ng h\u1EE3p l\u1EC7");
    }
    if (url.protocol !== "https:" || !["facebook.com", "www.facebook.com", "m.facebook.com"].includes(url.hostname)) throw Error("Li\xEAn k\u1EBFt Facebook ph\u1EA3i d\xF9ng HTTPS v\xE0 thu\u1ED9c facebook.com");
  }
  const value = { enabled: input.enabled, title: input.title, message: input.message, name: input.name, phone: input.phone, facebook: input.facebook, position: input.position, audience: input.audience };
  writeFileSync3(file + ".tmp", JSON.stringify(value), { mode: 384 });
  renameSync2(file + ".tmp", file);
  return value;
}

// server/index.ts
import { readFile, stat } from "node:fs/promises";
import { resolve as resolve2, extname, sep } from "node:path";
init_auth();

// app/api/dashboard/route.ts
var route_exports4 = {};
__export(route_exports4, {
  GET: () => GET3
});
init_core();
init_projects();
async function GET3(req) {
  if (!await browserUser()) return json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp" }, 401);
  try {
    const db2 = database(), id = projectId(req), project = await findProject(db2, id);
    if (!project) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n" }, 404);
    const router = await db2.prepare("SELECT paired_at,last_seen,metrics,previous,previous_at FROM router WHERE id=?").bind(id).first();
    const keys = SECTIONS.map((k) => scopedKey(id, k));
    const data2 = await db2.prepare(`SELECT c.name,c.data,h.updated_at FROM section_chunks c JOIN section_heads h ON c.name=h.name AND c.generation=h.generation WHERE c.name IN (${keys.map(() => "?").join(",")}) ORDER BY c.name,c.part`).bind(...keys).all();
    const sections2 = {}, updated = {};
    for (const r of data2.results) {
      const name = id === "main" ? r.name : r.name.slice(id.length + 1);
      (sections2[name] ||= []).push(...JSON.parse(r.data));
      updated[name] = r.updated_at;
    }
    const hours = Math.min(24, Math.max(1, Number(new URL(req.url).searchParams.get("hours")) || 6));
    const history = id === "main" ? await db2.prepare("SELECT minute,data FROM history WHERE minute>=? ORDER BY minute DESC LIMIT 1440").bind(Date.now() - hours * 36e5).all() : await db2.prepare("SELECT minute,data FROM project_history WHERE project_id=? AND minute>=? ORDER BY minute DESC LIMIT 1440").bind(id, Date.now() - hours * 36e5).all();
    const events = await db2.prepare("SELECT id,at,level,message FROM events WHERE project_id=? ORDER BY at DESC LIMIT 100").bind(id).all();
    const settings = await db2.prepare("SELECT key,value FROM settings WHERE key IN (?,?,?,?,?)").bind(...["wan", "topology", "probe_latest", "discovery", "wan_probe_latest"].map((k) => scopedKey(id, k))).all();
    const get = (k, f) => {
      const r = settings.results.find((r2) => r2.key === scopedKey(id, k));
      return r ? JSON.parse(r.value) : f;
    };
    const config = get("wan", { wans: [], aliases: {}, manual: false }), topology = get("topology", { revision: 0, devices: [] }), probes = get("probe_latest", { results: [] }), wanChecks = get("wan_probe_latest", { results: [] });
    const metrics = router?.metrics ? JSON.parse(router.metrics) : null;
    const discovery = get("discovery", null);
    const discovered = discoveredInventory(sections2, updated, (discovery?.devices || []).filter((d) => ["DHCP", "PPPoE"].includes(d.source)));
    return json({ discovered, project, paired: !!router, pairedAt: router?.paired_at, lastSeen: router?.last_seen, metrics, rates: metrics ? rates(metrics, router.previous ? JSON.parse(router.previous) : null, router.last_seen, router.previous_at) : {}, sections: sections2, updated, clients: clients(sections2), wanNames: config.manual ? config.wans : wanNames(sections2), config, topology, probes, wanChecks, history: history.results.reverse().map((r) => ({ at: r.minute, ...JSON.parse(r.data) })), events: events.results, serverTime: Date.now() });
  } catch {
    return json({ error: "Ch\u01B0a \u0111\u1ECDc \u0111\u01B0\u1EE3c d\u1EEF li\u1EC7u. Vui l\xF2ng th\u1EED l\u1EA1i." }, 503);
  }
}

// app/api/projects/route.ts
var route_exports5 = {};
__export(route_exports5, {
  DELETE: () => DELETE,
  GET: () => GET4,
  POST: () => POST4
});
init_auth();
init_projects();
async function GET4() {
  if (!await browserUser()) return json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp" }, 401);
  try {
    return json({ projects: await projectList(database()) });
  } catch {
    return json({ error: "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c danh s\xE1ch d\u1EF1 \xE1n" }, 503);
  }
}
async function POST4(req) {
  if (!await browserUser()) return json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp" }, 401);
  if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
  try {
    const b = await req.json();
    const vendor = b.vendor || "mikrotik";
    if (typeof b.name !== "string" || !b.name.trim() || b.name.length > 70 || !["mikrotik", "nec"].includes(vendor) || !(vendor === "nec" ? NEC_MODELS : ROUTER_MODELS).includes(b.model) || vendor === "nec" && b.mode !== "infrastructure" || !["infrastructure", "pppoe"].includes(b.mode)) return json({ error: "Ki\u1EC3m tra t\xEAn v\xE0 lo\u1EA1i d\u1EF1 \xE1n" }, 400);
    const db2 = database();
    let id = b.id;
    if (id) {
      const previous = typeof id === "string" ? await findProject(db2, id) : null;
      if (previous && previous.vendor !== vendor) return json({ error: "Kh\xF4ng th\u1EC3 \u0111\u1ED5i h\xE3ng c\u1EE7a d\u1EF1 \xE1n \u0111\xE3 t\u1EA1o. H\xE3y t\u1EA1o d\u1EF1 \xE1n m\u1EDBi." }, 400);
      if (typeof id !== "string" || !validProjectId(id) || !await findProject(db2, id)) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n" }, 404);
      await db2.prepare("INSERT INTO projects(id,name,model,mode,created_at,vendor) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,model=excluded.model,mode=excluded.mode").bind(id, b.name.trim(), b.model, b.mode, Date.now(), vendor).run();
    } else {
      const total = await db2.prepare("SELECT COUNT(*) AS n FROM projects").first();
      if (total.n >= 19) return json({ error: "T\u1ED1i \u0111a 20 d\u1EF1 \xE1n \u1EDF phi\xEAn b\u1EA3n n\xE0y" }, 400);
      id = "net-" + crypto.randomUUID().replaceAll("-", "");
      await db2.prepare("INSERT INTO projects(id,name,model,mode,created_at,vendor) VALUES (?,?,?,?,?,?)").bind(id, b.name.trim(), b.model, b.mode, Date.now(), vendor).run();
    }
    return json({ project: await findProject(db2, id), projects: await projectList(db2) });
  } catch {
    return json({ error: "Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c d\u1EF1 \xE1n" }, 500);
  }
}
async function DELETE(req) {
  if (await browserUser() !== "owner") return json({ error: "Ch\u1EC9 qu\u1EA3n tr\u1ECB vi\xEAn \u0111\u01B0\u1EE3c x\xF3a d\u1EF1 \xE1n" }, 403);
  if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
  try {
    const input = await req.json();
    if (typeof input.id !== "string" || !validProjectId(input.id)) return json({ error: "M\xE3 d\u1EF1 \xE1n kh\xF4ng h\u1EE3p l\u1EC7" }, 400);
    if (input.id === "main") return json({ error: "M\u1EA1ng ch\xEDnh l\xE0 d\u1EF1 \xE1n m\u1EB7c \u0111\u1ECBnh, kh\xF4ng th\u1EC3 x\xF3a. B\u1EA1n c\xF3 th\u1EC3 \u0111\u1ED5i t\xEAn v\xE0 c\u1EA5u h\xECnh l\u1EA1i." }, 400);
    const db2 = database(), project = await findProject(db2, input.id);
    if (!project) return json({ error: "D\u1EF1 \xE1n kh\xF4ng c\xF2n t\u1ED3n t\u1EA1i" }, 404);
    const identity = requestContext.getStore()?.identity;
    if (!identity || !verifyIdentityPassword(identity, input.currentPassword)) return json({ error: "M\u1EADt kh\u1EA9u qu\u1EA3n tr\u1ECB kh\xF4ng \u0111\xFAng" }, 403);
    const prefix = input.id + ":";
    await db2.batch([
      db2.prepare("DELETE FROM router WHERE id=?").bind(input.id),
      ...["monitor_states", "monitor_segments", "maintenance"].map((table) => db2.prepare("DELETE FROM " + table + " WHERE project_id=?").bind(input.id)),
      db2.prepare("DELETE FROM project_history WHERE project_id=?").bind(input.id),
      db2.prepare("DELETE FROM events WHERE project_id=?").bind(input.id),
      db2.prepare("DELETE FROM section_chunks WHERE substr(name,1,?)=?").bind(prefix.length, prefix),
      db2.prepare("DELETE FROM section_heads WHERE substr(name,1,?)=?").bind(prefix.length, prefix),
      db2.prepare("DELETE FROM settings WHERE substr(key,1,?)=?").bind(prefix.length, prefix),
      db2.prepare("DELETE FROM settings WHERE key GLOB 'telegram_outbox:*' AND CASE WHEN json_valid(value) THEN json_extract(value,'$.project') END=?").bind(input.id),
      db2.prepare("DELETE FROM projects WHERE id=?").bind(input.id)
    ]);
    return json({ deleted: input.id, projects: await projectList(db2) });
  } catch {
    return json({ error: "Kh\xF4ng x\xF3a \u0111\u01B0\u1EE3c d\u1EF1 \xE1n. Vui l\xF2ng th\u1EED l\u1EA1i." }, 500);
  }
}

// app/api/config/route.ts
var route_exports6 = {};
__export(route_exports6, {
  POST: () => POST5
});
init_projects();
async function POST5(req) {
  if (!await browserUser()) return json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp" }, 401);
  if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
  try {
    const db2 = database(), id = projectId(req);
    if (!await findProject(db2, id)) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n" }, 404);
    const key2 = scopedKey(id, "wan");
    const data2 = await req.json();
    if (!Array.isArray(data2.wans) || data2.wans.length > 32 || new Set(data2.wans).size !== data2.wans.length || data2.wans.some((x) => typeof x !== "string" || x.length > 100) || !data2.aliases || typeof data2.aliases !== "object" || Array.isArray(data2.aliases) || Object.keys(data2.aliases).length > 32 || Object.values(data2.aliases).some((x) => typeof x !== "string" || x.length > 80)) return json({ error: "C\u1EA5u h\xECnh kh\xF4ng h\u1EE3p l\u1EC7" }, 400);
    if (data2.notifyRepeatMinutes !== void 0 && ![0, 30, 60].includes(data2.notifyRepeatMinutes)) return json({ error: "Ch\u1ECDn nh\u1EAFc WAN m\u1ED9t l\u1EA7n, m\u1ED7i 30 ph\xFAt ho\u1EB7c m\u1ED7i gi\u1EDD." }, 400);
    const row = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(key2).first();
    const old = row ? JSON.parse(row.value) : {};
    const notifyRepeatMinutes = data2.notifyRepeatMinutes ?? old.notifyRepeatMinutes ?? 0;
    await db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(key2, JSON.stringify({ wans: data2.wans, aliases: data2.aliases, manual: !!data2.manual, notifyRepeatMinutes })).run();
    return json({ ok: true });
  } catch {
    return json({ error: "Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh" }, 500);
  }
}

// app/api/topology/route.ts
var route_exports7 = {};
__export(route_exports7, {
  POST: () => POST6
});
init_topology_limits();
init_projects();

// lib/wire-routing.ts
init_topology_limits();
function validateAnchors(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > MAX_TOPOLOGY_ITEMS) return "\u0110i\u1EC3m neo kh\xF4ng h\u1EE3p l\u1EC7";
  for (const [key2, pair] of Object.entries(value)) {
    if (!/^edge-[a-zA-Z0-9:._-]{1,150}$/.test(key2) || !pair || typeof pair !== "object" || Array.isArray(pair) || Object.keys(pair).some((k) => !["source", "target"].includes(k))) return "\u0110i\u1EC3m neo kh\xF4ng h\u1EE3p l\u1EC7";
    for (const a of [pair.source, pair.target]) if (a !== void 0 && (!a || typeof a.nodeId !== "string" || a.nodeId.length > 150 || !a.nodeId || !["left", "right", "top", "bottom"].includes(a.side) || !Number.isFinite(a.offset) || a.offset < 0 || a.offset > 1)) return "V\u1ECB tr\xED neo kh\xF4ng h\u1EE3p l\u1EC7";
  }
  return null;
}

// app/api/topology/route.ts
async function POST6(req) {
  if (!await browserUser()) return json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp" }, 401);
  if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
  try {
    const raw = await req.text();
    if (raw.length > 524288) return json({ error: "D\u1EEF li\u1EC7u qu\xE1 l\u1EDBn" }, 413);
    const body = JSON.parse(raw);
    const error = validateDevices(body.devices);
    if (error) return json({ error }, 400);
    const devices = body.devices.map((d) => ({ id: d.id, ip: d.ip, name: d.name.trim(), type: d.type, parentId: d.parentId, enabled: d.enabled, pinned: d.pinned !== false, virtual: d.virtual === true, notifyEnabled: d.virtual ? false : d.notifyEnabled === true, notifyRepeatMinutes: d.virtual ? 0 : [0, 30, 60].includes(d.notifyRepeatMinutes) ? d.notifyRepeatMinutes : 0 }));
    const db2 = database(), id = projectId(req);
    if (!await findProject(db2, id)) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n" }, 404);
    const key2 = scopedKey(id, "topology");
    const row = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(key2).first();
    const old = row ? JSON.parse(row.value) : { revision: 0 };
    if (body.revision !== old.revision) return json({ error: "Danh s\xE1ch v\u1EEBa thay \u0111\u1ED5i \u1EDF phi\xEAn kh\xE1c. L\xE0m m\u1EDBi r\u1ED3i th\u1EED l\u1EA1i." }, 409);
    const positions = body.positions ?? old.positions ?? {};
    if (!positions || typeof positions !== "object" || Array.isArray(positions) || Object.keys(positions).length > MAX_TOPOLOGY_ITEMS) return json({ error: "V\u1ECB tr\xED kh\xF4ng h\u1EE3p l\u1EC7" }, 400);
    for (const [key3, pos] of Object.entries(positions)) {
      if (key3.length > 150 || !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || pos.x < 0 || pos.y < 0 || pos.x > 1e5 || pos.y > 1e5) return json({ error: "V\u1ECB tr\xED kh\xF4ng h\u1EE3p l\u1EC7" }, 400);
    }
    const wireWaypoints = body.wireWaypoints ?? old.wireWaypoints ?? {};
    if (!wireWaypoints || typeof wireWaypoints !== "object" || Array.isArray(wireWaypoints) || Object.keys(wireWaypoints).length > MAX_TOPOLOGY_ITEMS) return json({ error: "\u0110\u01B0\u1EDDng d\xE2y kh\xF4ng h\u1EE3p l\u1EC7" }, 400);
    for (const [key3, points] of Object.entries(wireWaypoints)) {
      if (!/^edge-[a-zA-Z0-9:._-]{1,150}$/.test(key3) || !Array.isArray(points) || points.length > 12 || points.some((p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < -1e4 || p.y < -1e4 || p.x > 1e5 || p.y > 1e5)) return json({ error: "\u0110i\u1EC3m u\u1ED1n kh\xF4ng h\u1EE3p l\u1EC7" }, 400);
    }
    const wireAnchors = body.wireAnchors ?? old.wireAnchors ?? {};
    const anchorError = validateAnchors(wireAnchors);
    if (anchorError) return json({ error: anchorError }, 400);
    const value = { schemaVersion: 7, layoutVersion: 4, routingMode: "smart", layoutMode: body.layoutMode === "manual" ? "manual" : "automatic", positions, wireWaypoints, wireAnchors, revision: old.revision + 1, devices, updatedAt: Date.now() };
    const saved = await db2.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE settings.value=?").bind(key2, JSON.stringify(value), row?.value || "").run();
    if (!saved.meta.changes) return json({ error: "Danh s\xE1ch v\u1EEBa thay \u0111\u1ED5i. L\xE0m m\u1EDBi r\u1ED3i th\u1EED l\u1EA1i." }, 409);
    return json(value);
  } catch {
    return json({ error: "Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c danh s\xE1ch theo d\xF5i" }, 500);
  }
}

// app/api/pair/route.ts
var route_exports8 = {};
__export(route_exports8, {
  POST: () => POST7
});
init_projects();
init_core();

// lib/routeros.ts
init_topology_limits();
var quote = (s) => '"' + s.replace(/\\/g, "\\\\").replace(/\$/g, "\\$").replace(/"/g, '\\"').replace(/\r?\n/g, "\\n") + '"';
var sections = [
  ["interfaces", "/interface print detail as-value", ["name", "type", "running", "disabled", "actual-mtu", "mac-address", "comment", "default-name"]],
  ["addresses", "/ip address print as-value", ["address", "network", "interface", "actual-interface", "dynamic", "disabled", "invalid"]],
  ["vlans", "/interface vlan print as-value", ["name", "vlan-id", "interface", "running", "disabled", "mtu"]],
  ["bridges", "/interface bridge print as-value", ["name", "running", "disabled", "vlan-filtering", "protocol-mode"]],
  ["bridgeports", "/interface bridge port print as-value", ["interface", "bridge", "pvid", "hw", "inactive", "disabled"]],
  ["bridgevlans", "/interface bridge vlan print as-value", ["bridge", "vlan-ids", "tagged", "untagged", "current-tagged", "current-untagged", "dynamic"]],
  ["dhcpservers", "/ip dhcp-server print as-value", ["name", "interface", "address-pool", "lease-time", "disabled", "invalid"]],
  ["pools", "/ip pool print as-value", ["name", "ranges", "next-pool"]],
  ["leases", "/ip dhcp-server lease print as-value", ["address", "mac-address", "active-address", "active-mac-address", "host-name", "server", "status", "expires-after", "last-seen", "dynamic", "disabled"]],
  ["arp", "/ip arp print as-value", ["address", "mac-address", "interface", "status", "complete", "dynamic", "disabled", "invalid"]],
  ["hosts", "/interface bridge host print as-value", ["mac-address", "on-interface", "bridge", "vid", "local", "dynamic"]],
  ["routes", "/ip route print detail as-value", ["dst-address", "gateway", "immediate-gw", "routing-table", "distance", "active", "disabled", "dynamic", "check-gateway", "scope", "target-scope"]],
  ["wanmembers", "/interface list member print as-value", ["list", "interface", "dynamic", "disabled"]],
  ["pppoe", "/interface pppoe-client print as-value", ["name", "interface", "running", "disabled", "add-default-route", "default-route-distance"]],
  ["dhcpclients", "/ip dhcp-client print as-value", ["interface", "status", "address", "gateway", "dhcp-server", "disabled", "add-default-route", "default-route-distance"]],
  ["health", "/system health print as-value", ["name", "value", "type"]]
];
var pppSections = [
  ["pppactive", "/ppp active print as-value where service=pppoe", ["name", "service", "caller-id", "address", "uptime", "session-id"]],
  ["pppaccounts", "/ppp secret print as-value", ["name", "service", "profile", "local-address", "remote-address", "caller-id", "disabled"]],
  ["pppprofiles", "/ppp profile print as-value", ["name", "local-address", "remote-address", "rate-limit", "only-one", "use-encryption"]],
  ["pppservers", "/interface pppoe-server server print as-value", ["service-name", "interface", "default-profile", "disabled", "max-mtu", "max-mru", "one-session-per-host", "max-sessions"]]
];
function collector(origin, serviceToken, ingestToken, upgrade = false, mode = "infrastructure", project = "main") {
  const url = quote(origin + "/api/ingest" + (project === "main" ? "" : "?project=" + encodeURIComponent(project)));
  const enabledSections = mode === "pppoe" ? [...sections, ...pppSections.filter((s) => s[0] !== "pppactive")] : sections;
  const headers = quote("Content-Type:application/json,Authorization: Bearer " + ingestToken);
  const tlsOptions = upgrade ? "__NW_TLS_OPTIONS__" : origin.startsWith("https://") ? " check-certificate=yes" : "";
  const emit = `
    :if ([:len [/system script job find where script="netwatch-collect"]] > 1) do={ :return "" }
    :local nwTransmit do={
        :local nwBody $1
        :local nwPayload [:serialize to=json value=$nwBody options=json.no-string-conversion]
        :if ([:len $nwPayload] > 62000) do={ :error "NetWatch payload exceeds safe size" }
        :local nwResponse [${upgrade ? "__NW_FETCH_CONFIG__" : `/tool fetch url=${url} http-method=post http-header-field=${headers}`} http-data=$nwPayload${tlsOptions} output=user as-value duration=15s]
        :return [:deserialize from=json value=($nwResponse->"data")]
    }
    :local nwSendSection do={
        :local nwSend $1
        :local nwSection $2
        :local nwGeneration $3
        :local nwRows $4
        :local nwFields $5
        :local nwChunk [:toarray ""]
        :local nwPart 0
        :local nwSize 0
        :foreach nwRow in=$nwRows do={
            :local nwClean [:toarray ""]
            :foreach nwKey in=$nwFields do={
                :if ([:typeof ($nwRow->$nwKey)] != "nothing") do={ :set ($nwClean->$nwKey) ($nwRow->$nwKey) }
            }
            :local nwRowSize [:len [:serialize to=json value=$nwClean options=json.no-string-conversion]]
            :if ((($nwSize + $nwRowSize) > 44000) || ([:len $nwChunk] >= 50)) do={
                :local nwPacket {"schema"=1;"kind"="section";"section"=$nwSection;"generation"=$nwGeneration;"part"=$nwPart;"final"=false;"rows"=$nwChunk}
                $nwSend $nwPacket
                :set nwPart ($nwPart + 1)
                :set nwChunk [:toarray ""]
                :set nwSize 0
            }
            :set ($nwChunk->[:len $nwChunk]) $nwClean
            :set nwSize ($nwSize + $nwRowSize)
        }
        :local nwPacket {"schema"=1;"kind"="section";"section"=$nwSection;"generation"=$nwGeneration;"part"=$nwPart;"final"=true;"rows"=$nwChunk}
        $nwSend $nwPacket
    }
    :local nwStats [:toarray ""]
    :foreach nwRow in=[/interface print stats as-value] do={
        :local nwClean [:toarray ""]
        :foreach nwKey in={"name";"running";"disabled";"rx-byte";"tx-byte";"rx-packet";"tx-packet";"rx-error";"tx-error";"rx-drop";"tx-drop"} do={
            :if ([:typeof ($nwRow->$nwKey)] != "nothing") do={ :set ($nwClean->$nwKey) ($nwRow->$nwKey) }
        }
        :do { :set ($nwClean->"running") [/interface get ($nwRow->".id") running] } on-error={}
        :set ($nwStats->[:len $nwStats]) $nwClean
    }
    :local nwResource [:toarray ""]
    :foreach nwKey in={"uptime";"version";"board-name";"architecture-name";"cpu-load";"cpu-count";"cpu-frequency";"free-memory";"total-memory";"free-hdd-space";"total-hdd-space"} do={
        :do { :set ($nwResource->$nwKey) [/system resource get $nwKey] } on-error={}
    }
${mode === "pppoe" ? `    :do { :set ($nwResource->"ppp-active-count") [/ppp active print count-only where service=pppoe] } on-error={}
    :do { :set ($nwResource->"ppp-account-count") [/ppp secret print count-only] } on-error={}` : ""}
    :local nwMetrics {"collector"=7;"schema"=1;"kind"="metrics";"identity"=[/system identity get name];"resource"=$nwResource;"stats"=$nwStats}
    :local nwReply [:toarray ""]
    :onerror nwUploadError in={ :set nwReply [$nwTransmit $nwMetrics] } do={
        :log warning ("NetWatch: metrics upload failed: " . $nwUploadError)
        :error ("NetWatch: upload failed: " . $nwUploadError)
    }
    :local nwProbeRows [:toarray ""]
    :local nwProbeCount 0
    :foreach nwTarget in=($nwReply->"targets") do={
        :if ($nwProbeCount < ${MAX_WATCHED_IPS}) do={
            :local nwIp [:toip ($nwTarget->"ip")]
            :if ([:typeof $nwIp] = "ip") do={
                :local nwReceived 0
                :local nwPingError false
                :local nwRttNs 0
                :do {
                    :foreach nwPingRow in=[/ping address=$nwIp count=2 interval=300ms as-value] do={
                        :local nwStatus [:tostr ($nwPingRow->"status")]
                        :if (([:typeof ($nwPingRow->"time")] != "nothing") && (($nwStatus = "") || ($nwStatus = "echo reply"))) do={
                            :set nwReceived ($nwReceived + 1)
                            :set nwRttNs ($nwRttNs + [:tonsec [:totime ($nwPingRow->"time")]])
                        }
                    }
                } on-error={ :set nwPingError true }
                :local nwProbe {"id"=($nwTarget->"id");"ip"=[:tostr $nwIp];"sent"=2;"received"=$nwReceived;"error"=$nwPingError}
                :if (($nwReceived > 0) && (!$nwPingError)) do={ :set ($nwProbe->"rttUs") (($nwRttNs / $nwReceived) / 1000) }
                :set ($nwProbeRows->[:len $nwProbeRows]) $nwProbe
            }
            :set nwProbeCount ($nwProbeCount + 1)
        }
    }
    :if ([:len $nwProbeRows] > 0) do={
        :local nwProbePacket {"schema"=1;"kind"="probes";"results"=$nwProbeRows}
        :do { $nwTransmit $nwProbePacket } on-error={ :log warning "NetWatch: ping result upload failed" }
    }
    :local nwWanProbeRows [:toarray ""]
    :foreach nwWanTarget in=($nwReply->"wanTargets") do={
        :local nwInterface [:tostr ($nwWanTarget->"interface")]
        :if (([:len $nwInterface] > 0) && ([:len $nwInterface] <= 100)) do={
            :local nwReceived 0
            :local nwPingError false
            :local nwRttNs 0
            :do {
                :foreach nwPingRow in=[/ping address=8.8.8.8 interface=$nwInterface count=2 interval=300ms as-value] do={
                    :local nwStatus [:tostr ($nwPingRow->"status")]
                    :if (([:typeof ($nwPingRow->"time")] != "nothing") && (($nwStatus = "") || ($nwStatus = "echo reply"))) do={
                        :set nwReceived ($nwReceived + 1)
                        :set nwRttNs ($nwRttNs + [:tonsec [:totime ($nwPingRow->"time")]])
                    }
                }
            } on-error={ :set nwPingError true }
            :local nwWanProbe {"interface"=$nwInterface;"sent"=2;"received"=$nwReceived;"error"=$nwPingError}
            :if (($nwReceived > 0) && (!$nwPingError)) do={ :set ($nwWanProbe->"rttUs") (($nwRttNs / $nwReceived) / 1000) }
            :set ($nwWanProbeRows->[:len $nwWanProbeRows]) $nwWanProbe
        }
    }
    :if ([:len $nwWanProbeRows] > 0) do={
        :local nwWanProbePacket {"schema"=1;"kind"="wan-probes";"results"=$nwWanProbeRows}
        :do { $nwTransmit $nwWanProbePacket } on-error={ :log warning "NetWatch: WAN ping result upload failed" }
    }
${mode === "pppoe" ? `    :do {
        :local nwFastGeneration ([/system clock get date]."-".[/system clock get time]."-".[/system resource get uptime])
        :local nwActiveRows [/ppp active print as-value where service=pppoe]
        :local nwActiveFields {"name";"service";"caller-id";"address";"uptime";"session-id"}
        $nwSendSection $nwTransmit "pppactive" $nwFastGeneration $nwActiveRows $nwActiveFields
    } on-error={ :log warning "NetWatch: active PPPoE session upload failed" }` : ""}
    :global netwatchTick
    :if ([:typeof $netwatchTick] != "num") do={ :set netwatchTick 0 }
    :if (($netwatchTick % ${mode === "pppoe" ? 5 : 4}) = 0) do={
        :local nwGeneration ([/system clock get date]."-".[/system clock get time]."-".[/system resource get uptime])
${enabledSections.map(([name, cmd, fields]) => `        :do {
            :local nwSectionRows [${cmd}]
            :local nwSectionFields {${fields.map(quote).join(";")}}
            $nwSendSection $nwTransmit "${name}" $nwGeneration $nwSectionRows $nwSectionFields
        } on-error={ :log warning "NetWatch: section ${name} failed; check permissions or connectivity" }`).join("\n")}
    }
    :set netwatchTick ($netwatchTick + 1)
`;
  return emit;
}
function installer(origin, serviceToken, ingestToken, project = "main", mode = "infrastructure") {
  const emit = collector(origin, serviceToken, ingestToken, false, mode, project);
  const source = quote(emit);
  return `# NetWatch MikroTik installer v7 - RouterOS 7.17+
# Private keys inside. Do not share this file.
# Changes only NetWatch's own script and scheduler.

{
:local nwSource ${source}
:local nwParsed [:parse $nwSource]
:local nwScript [/system script find where name="netwatch-collect"]
:local nwSchedule [/system scheduler find where name="netwatch-upload"]
:if ([:len $nwScript] > 0) do={
    :if ([/system script get $nwScript comment] != "NetWatch read-only telemetry") do={ :error "Existing script is not managed by NetWatch" }
}
:if ([:len $nwSchedule] > 0) do={
    :if ([/system scheduler get $nwSchedule comment] != "NetWatch HTTPS telemetry every 30 seconds") do={ :error "Existing scheduler is not managed by NetWatch" }
    /system scheduler disable $nwSchedule
}
:if ([:len $nwScript] = 0) do={
    /system script add name="netwatch-collect" comment="NetWatch read-only telemetry" policy=read,test source=$nwSource
} else={
    /system script set $nwScript policy=read,test source=$nwSource
}
:if ([:len $nwSchedule] = 0) do={
    /system scheduler add name="netwatch-upload" interval=${mode === "pppoe" ? "60s" : "30s"} start-time=startup on-event="netwatch-collect" policy=read,test comment="NetWatch HTTPS telemetry every 30 seconds"
} else={
    /system scheduler set $nwSchedule interval=${mode === "pppoe" ? "60s" : "30s"} start-time=startup on-event="netwatch-collect" policy=read,test disabled=no
}
:global netwatchTick 0
:put "NetWatch v7 installed. Starting first upload."
/system script run netwatch-collect
:put "NetWatch: first upload completed. Check the dashboard in 2 minutes."
}
`;
}
function upgradeInstaller(mode = "infrastructure") {
  const template = quote(collector("", "", "", true, mode));
  return `# NetWatch v7 upgrade - keeps existing keys on this router.
# Updates only the NetWatch script. No network settings changed.
{
:local nwId [/system script find where name="netwatch-collect"]
:if ([:len $nwId] != 1) do={ :error "Install NetWatch first" }
:if ([/system script get $nwId comment] != "NetWatch read-only telemetry") do={ :error "Script not managed by NetWatch" }
:local nwOld [/system script get $nwId source]
:local nwStart [:find $nwOld "/tool fetch url="]
:if ([:typeof $nwStart] != "num") do={ :error "Cannot locate existing connection settings" }
:local nwEnd [:find $nwOld " http-data=" $nwStart]
:if ([:typeof $nwEnd] != "num") do={ :error "Cannot locate existing connection settings" }
:local nwConfig [:pick $nwOld $nwStart $nwEnd]
:local nwTemplate ${template}
:local nwMarker "__NW_FETCH_CONFIG__"
:local nwPos [:find $nwTemplate $nwMarker]
:local nwNew ([:pick $nwTemplate 0 $nwPos].$nwConfig.[:pick $nwTemplate ($nwPos + [:len $nwMarker]) [:len $nwTemplate]])
:local nwTlsMarker "__NW_TLS_OPTIONS__"
:local nwTlsPos [:find $nwNew $nwTlsMarker]
:local nwTlsOptions ""
:if ([:typeof [:find $nwConfig "https://"]] = "num") do={ :set nwTlsOptions " check-certificate=yes" }
:set nwNew ([:pick $nwNew 0 $nwTlsPos].$nwTlsOptions.[:pick $nwNew ($nwTlsPos + [:len $nwTlsMarker]) [:len $nwNew]])
:local nwCompiled [:parse $nwNew]
:local nwSchedule [/system scheduler find where name="netwatch-upload"]
:if ([:len $nwSchedule] != 1) do={ :error "NetWatch scheduler missing" }
:if ([/system scheduler get $nwSchedule comment] != "NetWatch HTTPS telemetry every 30 seconds") do={ :error "Scheduler not managed by NetWatch" }
/system scheduler disable $nwSchedule
/system script set $nwId source=$nwNew policy=read,test
:global netwatchTick 0
/system scheduler set $nwSchedule interval=${mode === "pppoe" ? "60s" : "30s"}
/system scheduler enable $nwSchedule
:put "NetWatch v7 updated. Existing keys preserved. Wait 1-2 minutes for ping results."
}
`;
}

// app/api/pair/route.ts
async function POST7(req) {
  if (!await browserUser()) return json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp" }, 401);
  if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
  try {
    const db2 = database(), id = projectId(req), project = await findProject(db2, id);
    if (!project) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n" }, 404);
    if (project.vendor === "nec") return json({ error: "NEC s\u1EED d\u1EE5ng k\u1EBFt n\u1ED1i SNMP, kh\xF4ng d\xF9ng script RouterOS." }, 400);
    const { version, replace } = await req.json();
    const match = String(version || "").match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:\s|$|\()/);
    if (!match || +match[1] !== 7 || +match[2] < 17) return json({ error: "B\u1ED9 c\xE0i n\xE0y c\u1EA7n RouterOS 7.17 tr\u1EDF l\xEAn (nh\xE1nh 7.x). G\u1EEDi phi\xEAn b\u1EA3n hi\u1EC7n t\u1EA1i \u0111\u1EC3 \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3; kh\xF4ng c\u1EA7n t\u1EF1 n\xE2ng c\u1EA5p." }, 400);
    const serviceToken = "";
    const existing = await db2.prepare("SELECT id FROM router WHERE id=?").bind(id).first();
    if (existing && replace !== true) return json({ error: "\u0110\xE3 c\xF3 kh\xF3a k\u1EBFt n\u1ED1i. X\xE1c nh\u1EADn t\u1EA1o l\u1EA1i \u0111\u1EC3 thay th\u1EBF b\u1ED9 c\xE0i c\u0169." }, 409);
    const token = secret();
    const hash = await sha256(token);
    const now = Date.now();
    await db2.batch([db2.prepare("INSERT INTO router(id,token_hash,paired_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash,paired_at=excluded.paired_at").bind(id, hash, now), db2.prepare("INSERT INTO events(id,at,level,message,project_id) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(), now, "info", existing ? "\u0110\xE3 thay kh\xF3a g\u1EEDi d\u1EEF li\u1EC7u. C\u1EA7n c\xE0i l\u1EA1i script tr\xEAn router." : "\u0110\xE3 t\u1EA1o b\u1ED9 c\xE0i. \u0110ang ch\u1EDD router g\u1EEDi d\u1EEF li\u1EC7u.", id)]);
    return new Response(installer(process.env.NETWATCH_INGEST_URL || new URL(req.url).origin, serviceToken, token, id, project.mode), { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="' + installFilename(id) + '"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return json({ error: "Kh\xF4ng t\u1EA1o \u0111\u01B0\u1EE3c b\u1ED9 c\xE0i. Vui l\xF2ng th\u1EED l\u1EA1i." }, 500);
  }
}

// app/api/upgrade/route.ts
var route_exports9 = {};
__export(route_exports9, {
  GET: () => GET5
});
init_projects();
async function GET5(req) {
  if (!await browserUser()) return json({ error: "Vui l\xF2ng \u0111\u0103ng nh\u1EADp" }, 401);
  const id = projectId(req), project = await findProject(database(), id);
  if (!project) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n" }, 404);
  if (project.vendor === "nec") return json({ error: "NEC s\u1EED d\u1EE5ng k\u1EBFt n\u1ED1i SNMP, kh\xF4ng d\xF9ng script RouterOS." }, 400);
  return new Response(upgradeInstaller(project.mode), { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="netwatch-upgrade-v7.rsc"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

// app/api/telegram/route.ts
var route_exports10 = {};
__export(route_exports10, {
  GET: () => GET6,
  POST: () => POST8
});
init_projects();
init_auth();
init_telegram();
var validChat = (v) => v.length <= 128 && (!v || /^-?\d{1,24}$/.test(v) || /^@?[A-Za-z0-9_]{5,64}$/.test(v));
var validToken = (v) => v.length <= 512 && (!v || /^[0-9]{5,}:[A-Za-z0-9_-]{20,}$/.test(v));
async function legacyGlobal(db2) {
  const rows = await db2.prepare("SELECT value FROM settings WHERE key='telegram' OR key LIKE 'net-%:telegram' ORDER BY CASE WHEN key='telegram' THEN 0 ELSE 1 END,key").all();
  for (const row of rows.results || []) {
    try {
      const c = JSON.parse(row.value);
      if (c.enabled && c.chatId && c.tokenCipher) return { ownerChatId: String(c.chatId), tokenCipher: String(c.tokenCipher), summaryEnabled: true, summaryTime: "08:00" };
    } catch {
    }
  }
  return null;
}
async function GET6(req) {
  if (await browserUser() !== "owner") return json({ error: "Ch\u1EC9 Admin \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh Telegram." }, 403);
  try {
    const db2 = database(), scope = new URL(req.url).searchParams.get("scope") || "project";
    if (scope === "global") {
      const current = await getGlobalTelegramConfig(db2), legacy2 = await legacyGlobal(db2), c2 = current.tokenCipher ? current : legacy2 || current;
      let configured = false;
      try {
        configured = !!c2.tokenCipher && !!decryptSecret(c2.tokenCipher);
      } catch {
      }
      return json({ ownerChatId: c2.ownerChatId || "", tokenConfigured: configured, summaryEnabled: c2.summaryEnabled !== false, summaryTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(c2.summaryTime) ? c2.summaryTime : "08:00", legacy: !current.tokenCipher && !!legacy2 });
    }
    if (scope !== "project") return json({ error: "Ph\u1EA1m vi c\u1EA5u h\xECnh kh\xF4ng h\u1EE3p l\u1EC7." }, 400);
    const id = projectId(req);
    if (!await findProject(db2, id)) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n." }, 404);
    const row = await db2.prepare("SELECT value FROM settings WHERE key=?").bind(scopedKey(id, "telegram_project")).first();
    const c = row ? JSON.parse(row.value) : { enabled: false, chatId: "" };
    return json({ enabled: !!c.enabled, chatId: String(c.chatId || ""), configured: !!row });
  } catch {
    return json({ error: "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh Telegram." }, 500);
  }
}
async function POST8(req) {
  if (await browserUser() !== "owner") return json({ error: "Ch\u1EC9 Admin \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh Telegram." }, 403);
  if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
  try {
    const db2 = database(), input = await req.json(), scope = String(input.scope || "project"), id = projectId(req), action = String(input.action || "");
    if (scope === "global") {
      const old2 = await getGlobalTelegramConfig(db2), legacy2 = old2.tokenCipher ? null : await legacyGlobal(db2), base = old2.tokenCipher ? old2 : legacy2 || old2;
      const ownerChatId = String(input.ownerChatId ?? base.ownerChatId ?? "").trim(), rawToken = typeof input.botToken === "string" ? input.botToken.trim() : "";
      if (!validChat(ownerChatId)) return json({ error: "Chat ID c\xE1 nh\xE2n kh\xF4ng h\u1EE3p l\u1EC7." }, 400);
      if (!validToken(rawToken)) return json({ error: "Bot Token c\xF3 \u0111\u1ECBnh d\u1EA1ng kh\xF4ng h\u1EE3p l\u1EC7." }, 400);
      const tokenCipher = input.clearToken ? void 0 : rawToken ? encryptSecret(rawToken) : base.tokenCipher;
      const summaryTime = String(input.summaryTime ?? base.summaryTime ?? "08:00");
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(summaryTime)) return json({ error: "Gi\u1EDD g\u1EEDi b\u1EA3n tin ph\u1EA3i theo \u0111\u1ECBnh d\u1EA1ng HH:MM." }, 400);
      if (action === "test") {
        if (!ownerChatId || !tokenCipher) return json({ error: "Nh\u1EADp Chat ID c\xE1 nh\xE2n v\xE0 Bot Token tr\u01B0\u1EDBc khi g\u1EEDi th\u1EED." }, 400);
        const ok = await sendTelegramConfig({ enabled: true, chatId: ownerChatId, tokenCipher }, "\u2705 NetWatch: g\u1EEDi th\u1EED th\xE0nh c\xF4ng t\u1EDBi t\xE0i kho\u1EA3n nh\u1EADn t\u1ED5ng.");
        if (!ok) return json({ error: "Kh\xF4ng g\u1EEDi \u0111\u01B0\u1EE3c. Ki\u1EC3m tra Bot Token, Chat ID v\xE0 nh\u1EAFn /start cho bot tr\u01B0\u1EDBc." }, 502);
        return json({ ok: true });
      }
      if (action !== "save") return json({ error: "Thao t\xE1c kh\xF4ng h\u1EE3p l\u1EC7." }, 400);
      if (ownerChatId && !tokenCipher) return json({ error: "C\u1EA7n Bot Token \u0111\u1EC3 b\u1EADt c\u1EA3nh b\xE1o Telegram." }, 400);
      const value = { ownerChatId, tokenCipher, summaryEnabled: input.summaryEnabled !== false, summaryTime };
      await saveGlobalTelegramConfig(db2, value);
      return json({ ok: true, ownerChatId, tokenConfigured: !!tokenCipher, summaryEnabled: value.summaryEnabled, summaryTime });
    }
    if (scope !== "project") return json({ error: "Ph\u1EA1m vi c\u1EA5u h\xECnh kh\xF4ng h\u1EE3p l\u1EC7." }, 400);
    const project = await findProject(db2, id);
    if (!project) return json({ error: "Kh\xF4ng t\xECm th\u1EA5y d\u1EF1 \xE1n." }, 404);
    const old = await getTelegramConfig(db2, id);
    const chatId = String(input.chatId ?? old.chatId ?? "").trim(), enabled = !!input.enabled;
    if (!validChat(chatId)) return json({ error: "Chat ID nh\xF3m kh\xF4ng h\u1EE3p l\u1EC7." }, 400);
    if (action === "test") {
      const global = await getGlobalTelegramConfig(db2), legacy2 = global.tokenCipher ? null : await legacyGlobal(db2), tokenCipher = global.tokenCipher || legacy2?.tokenCipher;
      if (!chatId || !tokenCipher) return json({ error: "C\u1EA7n c\u1EA5u h\xECnh Bot Token d\xF9ng chung v\xE0 Chat ID nh\xF3m tr\u01B0\u1EDBc khi g\u1EEDi th\u1EED." }, 400);
      const ok = await sendTelegramConfig({ enabled: true, chatId, tokenCipher }, `\u2705 NetWatch: g\u1EEDi th\u1EED nh\xF3m d\u1EF1 \xE1n ${project.name || id}.`);
      if (!ok) return json({ error: "Kh\xF4ng g\u1EEDi \u0111\u01B0\u1EE3c. Th\xEAm bot v\xE0o nh\xF3m v\xE0 c\u1EA5p quy\u1EC1n g\u1EEDi tin nh\u1EAFn." }, 502);
      return json({ ok: true });
    }
    if (action !== "save") return json({ error: "Thao t\xE1c kh\xF4ng h\u1EE3p l\u1EC7." }, 400);
    if (enabled && !chatId) return json({ error: "Nh\u1EADp Chat ID nh\xF3m \u0111\u1EC3 b\u1EADt g\u1EEDi c\u1EA3nh b\xE1o d\u1EF1 \xE1n." }, 400);
    await saveTelegramConfig(db2, id, { enabled, chatId });
    return json({ ok: true, enabled, chatId, configured: true });
  } catch {
    return json({ error: "Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh Telegram." }, 500);
  }
}

// app/api/profile/route.ts
var route_exports11 = {};
__export(route_exports11, {
  GET: () => GET7,
  POST: () => POST9
});
var defaultName = "Qu\u1EA3n tr\u1ECB vi\xEAn";
function currentName(value) {
  try {
    const parsed = JSON.parse(value || "{}");
    return typeof parsed.displayName === "string" && parsed.displayName.trim() ? parsed.displayName.trim() : defaultName;
  } catch {
    return defaultName;
  }
}
async function GET7() {
  if (await browserUser() !== "owner") return json({ error: "Ch\u1EC9 Admin \u0111\u01B0\u1EE3c xem c\u1EA5u h\xECnh h\u1ED3 s\u01A1." }, 403);
  try {
    const row = await database().prepare("SELECT value FROM settings WHERE key='admin_profile'").first();
    return json({ displayName: currentName(row?.value) });
  } catch {
    return json({ error: "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c t\xEAn hi\u1EC3n th\u1ECB." }, 503);
  }
}
async function POST9(req) {
  if (await browserUser() !== "owner") return json({ error: "Ch\u1EC9 Admin \u0111\u01B0\u1EE3c \u0111\u1ED5i t\xEAn hi\u1EC3n th\u1ECB." }, 403);
  if (!sameOrigin(req)) return json({ error: "Invalid origin" }, 403);
  try {
    const input = await req.json(), name = typeof input.displayName === "string" ? input.displayName.trim().replace(/\s+/g, " ") : "";
    if (!name || [...name].length > 40 || /[\u0000-\u001f\u007f]/.test(name)) return json({ error: "T\xEAn hi\u1EC3n th\u1ECB c\u1EA7n t\u1EEB 1 \u0111\u1EBFn 40 k\xFD t\u1EF1." }, 400);
    await database().prepare("INSERT INTO settings(key,value) VALUES ('admin_profile',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify({ displayName: name })).run();
    return json({ ok: true, displayName: name });
  } catch {
    return json({ error: "Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c t\xEAn hi\u1EC3n th\u1ECB." }, 500);
  }
}

// server/index.ts
init_telegram();

// server/telegram-summary.ts
init_projects();
init_telegram();
var localParts = (date) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).filter((x) => x.type !== "literal").map((x) => [x.type, x.value]));
async function setting(project, key2, fallback) {
  const row = await db.prepare("SELECT value FROM settings WHERE key=?").bind(scopedKey(project, key2)).first();
  return row ? JSON.parse(row.value) : fallback;
}
async function sendScheduledTelegramSummary(now = Date.now()) {
  const config = await getGlobalTelegramConfig(db);
  if (!config.summaryEnabled || !config.ownerChatId || !config.tokenCipher) return;
  const p = localParts(new Date(now)), day = `${p.year}-${p.month}-${p.day}`, time = `${p.hour}:${p.minute}`;
  if (time < config.summaryTime) return;
  const state = await db.prepare("SELECT value FROM settings WHERE key='telegram_summary_state'").first();
  if (state && JSON.parse(state.value).lastDate === day) return;
  const projects = await projectList(db), lines = ["\u{1F4CA} NetWatch \xB7 B\u1EA3n tin t\xECnh tr\u1EA1ng 24 gi\u1EDD", `${day} \xB7 ${time} \xB7 m\xFAi gi\u1EDD Vi\u1EC7t Nam`], windowStart = now - 864e5;
  let alertCount = 0;
  for (const project of projects) {
    const router = await db.prepare("SELECT last_seen FROM router WHERE id=?").bind(project.id).first(), seen = Number(router?.last_seen || 0), routerOnline = seen > 0 && now - seen <= 18e4;
    const title = `${project.name || project.id} \u2014 ${routerOnline ? "\u{1F7E2} \u0110ang g\u1EEDi d\u1EEF li\u1EC7u" : seen ? "\u{1F534} M\u1EA5t li\xEAn l\u1EA1c" : "\u26AA Ch\u01B0a c\xF3 d\u1EEF li\u1EC7u"}`;
    lines.push("", title);
    const probe = await setting(project.id, "probe_latest", { results: [] }), offline = (probe.results || []).filter((x) => now - x.at <= 12e4 && x.received === 0 && !x.error && x.consecutiveFailures >= 2);
    const wan = await setting(project.id, "wan_probe_latest", { results: [] }), wanDown = (wan.results || []).filter((x) => now - x.at <= 15e4 && x.status === "offline");
    const currentKeys = [];
    for (const x of wanDown) {
      lines.push(`  \u{1F534} Internet ${x.label || x.interface}: Offline`);
      currentKeys.push(String(x.interface));
      alertCount++;
    }
    const topology = await setting(project.id, "topology", { devices: [] });
    for (const x of offline) {
      const device = (topology.devices || []).find((v) => v.id === x.id);
      lines.push(`  \u{1F534} ${device?.name || x.ip} (${x.ip}): ping kh\xF4ng ph\u1EA3n h\u1ED3i`);
      currentKeys.push(String(x.ip));
      alertCount++;
    }
    const recent = await db.prepare("SELECT at,message FROM events WHERE project_id=? AND level='warning' AND at>=? ORDER BY at DESC LIMIT 20").bind(project.id, windowStart).all();
    const incidents = (recent.results || []).filter((e) => !currentKeys.some((key2) => key2 && String(e.message).includes(key2))).slice(0, 12);
    if (incidents.length) {
      lines.push("  S\u1EF1 c\u1ED1 ghi nh\u1EADn trong 24 gi\u1EDD:");
      for (const e of incidents) {
        lines.push(`  \u2022 ${new Date(e.at).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" })} ${e.message}`);
        alertCount++;
      }
    }
    if (!wanDown.length && !offline.length && !incidents.length) lines.push("  Kh\xF4ng ghi nh\u1EADn s\u1EF1 c\u1ED1 trong 24 gi\u1EDD.");
  }
  lines.splice(2, 0, `D\u1EF1 \xE1n: ${projects.length} \xB7 m\u1EE5c s\u1EF1 c\u1ED1: ${alertCount}`);
  let message = lines.join("\n");
  if (message.length > 3900) message = message.slice(0, 3820) + "\n\u2026 B\u1EA3n tin \u0111\xE3 r\xFAt g\u1ECDn do gi\u1EDBi h\u1EA1n Telegram.";
  if (await sendOwnerTelegram(db, message)) await db.prepare("INSERT INTO settings(key,value) VALUES ('telegram_summary_state',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify({ lastDate: day, sentAt: now })).run();
}

// server/index.ts
init_projects();
var routes = { monitoring: route_exports, nec: route_exports3, dashboard: route_exports4, projects: route_exports5, config: route_exports6, topology: route_exports7, pair: route_exports8, upgrade: route_exports9, ingest: route_exports2, telegram: route_exports10, profile: route_exports11 };
var root2 = resolve2("dist/public");
var port = Number(process.env.PORT || 8080);
for (const name of ["NETWATCH_INGEST_URL", "NETWATCH_PUBLIC_URL"]) if (process.env[name]) {
  const u = new URL(process.env[name]);
  if (!["http:", "https:"].includes(u.protocol) || u.pathname !== "/" || u.search || u.hash || u.username || u.password) throw Error(name + " ph\u1EA3i l\xE0 URL g\u1ED1c http(s)://HOST:PORT, kh\xF4ng c\xF3 \u0111\u01B0\u1EDDng d\u1EABn hay th\xF4ng tin \u0111\u0103ng nh\u1EADp.");
  process.env[name] = u.origin;
}
var browserOrigin = (req, url) => {
  const origin = req.headers.origin;
  if (typeof origin !== "string") return false;
  if (req.headers["sec-fetch-site"] === "same-origin") return /^https?:\/\//.test(origin);
  const allowed = /* @__PURE__ */ new Set();
  if (process.env.NETWATCH_PUBLIC_URL) allowed.add(new URL(process.env.NETWATCH_PUBLIC_URL).origin);
  for (const item of (process.env.NETWATCH_ALLOWED_ORIGINS || "").split(",")) {
    if (item.trim()) try {
      allowed.add(new URL(item.trim()).origin);
    } catch {
    }
  }
  const host = req.headers.host;
  if (typeof host === "string") try {
    allowed.add(new URL((req.socket.encrypted ? "https://" : "http://") + host).origin);
  } catch {
  }
  if (process.env.NETWATCH_TRUST_PROXY === "true") {
    const forwarded = (req.headers["x-forwarded-host"] || "").split(",")[0]?.trim();
    const proto = (req.headers["x-forwarded-proto"] || "").split(",")[0]?.trim();
    if (forwarded && ["https", "http"].includes(proto)) try {
      allowed.add(new URL(proto + "://" + forwarded).origin);
    } catch {
    }
  }
  return allowed.has(origin);
};
var failures = /* @__PURE__ */ new Map();
var server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", process.env.NETWATCH_PUBLIC_URL || "http://" + req.headers.host);
    const method = req.method || "GET", path2 = url.pathname;
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");
    if (path2 === "/healthz" && method === "GET") {
      res.setHeader("X-NetWatch-Version", APP_VERSION);
      res.end("ok");
      return;
    }
    if (path2 === "/disclaimer") {
      if (!["GET", "HEAD"].includes(method)) {
        res.writeHead(405, { "Allow": "GET, HEAD" });
        res.end();
        return;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(method === "HEAD" ? void 0 : disclaimerHTML);
      return;
    }
    if (path2 === "/brand.png" && ["GET", "HEAD"].includes(method)) {
      res.setHeader("Content-Type", "image/png");
      res.end(method === "HEAD" ? void 0 : await readFile(resolve2(root2, "brand.png")));
      return;
    }
    const auth = authenticated(req.headers.cookie || "");
    const viewer = !!auth && auth.startsWith("viewer:");
    const ingestRequest = path2 === "/api/ingest" && method === "POST";
    if (!auth && !ingestRequest && path2 !== "/login") {
      if (path2.startsWith("/api/")) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end('{"error":"\u0110\u0103ng nh\u1EADp t\u1EA1i /login"}');
      } else {
        res.writeHead(302, { Location: "/login" });
        res.end();
      }
      return;
    }
    if (viewer && path2.startsWith("/api/") && !ingestRequest && !(method === "GET" && ["/api/dashboard", "/api/projects", "/api/session", "/api/support", "/api/system", "/api/monitoring"].includes(path2))) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "T\xE0i kho\u1EA3n ch\u1EC9 xem kh\xF4ng \u0111\u01B0\u1EE3c thay \u0111\u1ED5i d\u1EEF li\u1EC7u ho\u1EB7c t\u1EA3i b\u1ED9 c\xE0i router." }));
      return;
    }
    if (viewer && path2 === "/api/monitoring" && (!projectAccess(auth, url.searchParams.get("project") || "main") || !canView(auth, url.searchParams.get("project") || "main", "overview"))) {
      res.writeHead(403);
      res.end();
      return;
    }
    let body;
    if (!["GET", "HEAD"].includes(method)) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) {
          res.writeHead(413);
          res.end();
          return;
        }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    if (path2 === "/login") {
      if (method === "POST") {
        if (!browserOrigin(req, url)) {
          res.writeHead(403);
          res.end("Invalid origin");
          return;
        }
        const key2 = req.socket.remoteAddress || "local", now = Date.now(), f = failures.get(key2);
        if (f && f.until > now && f.count >= 5) {
          res.writeHead(429);
          res.end("Ch\u1EDD 5 ph\xFAt r\u1ED3i th\u1EED l\u1EA1i.");
          return;
        }
        const form = new URLSearchParams(body?.toString()), password = form.get("password") || "", username = form.get("username") || "";
        const role = password.length <= 256 && username.length <= 32 ? checkLogin(username, password) : null;
        if (role) {
          failures.delete(key2);
          res.writeHead(303, { Location: "/", "Set-Cookie": `netwatch=${session(role)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${process.env.COOKIE_SECURE === "true" || process.env.NETWATCH_PUBLIC_URL?.startsWith("https:") ? "; Secure" : ""}` });
          res.end();
          return;
        }
        if (failures.size > 2e3) {
          for (const [k, v] of failures) if (v.until < now) failures.delete(k);
        }
        failures.set(key2, { count: f && f.until > now ? f.count + 1 : 1, until: now + 3e5 });
        res.writeHead(401, { "Content-Type": "text/html; charset=utf-8" });
        res.end(loginHTML.replace("<h1>NetWatch</h1>", "<h1>NetWatch</h1><p>Sai t\xEAn \u0111\u0103ng nh\u1EADp ho\u1EB7c m\u1EADt kh\u1EA9u.</p>"));
        return;
      }
      if (method !== "GET") {
        res.writeHead(405);
        res.end();
        return;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(loginHTML);
      return;
    }
    if (path2 === "/logout") {
      res.writeHead(303, { Location: "/login", "Set-Cookie": "netwatch=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" });
      res.end();
      return;
    }
    if (path2.startsWith("/api/")) {
      if (path2 === "/api/session" && method === "GET") {
        let displayName = auth ? accountName(auth) : null;
        if (auth === "owner") {
          try {
            const row = sqlite.prepare("SELECT value FROM settings WHERE key='admin_profile'").get();
            const value = row ? JSON.parse(row.value) : null;
            displayName = typeof value?.displayName === "string" && value.displayName.trim() ? value.displayName.trim() : "Qu\u1EA3n tr\u1ECB vi\xEAn";
          } catch {
            displayName = "Qu\u1EA3n tr\u1ECB vi\xEAn";
          }
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ version: APP_VERSION, loginId: createHash2("sha256").update(/(?:^|;\s*)netwatch=([^;]+)/.exec(req.headers.cookie || "")?.[1] || "").digest("hex").slice(0, 24), role: viewer ? "viewer" : "owner", username: auth ? accountName(auth) : null, ...isAdmin(auth) ? { displayName } : {}, permissions: visiblePermissions(auth) }));
        return;
      }
      if (path2 === "/api/system") {
        res.setHeader("Content-Type", "application/json");
        if (method === "GET") {
          res.end(JSON.stringify(url.searchParams.get("status") === "1" ? { currentVersion: APP_VERSION, status: updateStatus() } : await systemInfo()));
          return;
        }
        if (method !== "POST") {
          res.writeHead(405);
          res.end();
          return;
        }
        if (!isAdmin(auth)) {
          res.writeHead(403);
          res.end(JSON.stringify({ error: "Ch\u1EC9 qu\u1EA3n tr\u1ECB vi\xEAn \u0111\u01B0\u1EE3c c\u1EADp nh\u1EADt." }));
          return;
        }
        if (!browserOrigin(req, url)) {
          res.writeHead(403);
          res.end(JSON.stringify({ error: "Invalid origin" }));
          return;
        }
        try {
          const input = JSON.parse(body?.toString() || "{}");
          if (input.action !== "install") throw Error("Thao t\xE1c kh\xF4ng h\u1EE3p l\u1EC7.");
          const result2 = await beginUpdate(input.version, shutdown);
          res.writeHead(202);
          res.end(JSON.stringify(result2));
        } catch (error) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Kh\xF4ng b\u1EAFt \u0111\u1EA7u \u0111\u01B0\u1EE3c c\u1EADp nh\u1EADt." }));
        }
        return;
      }
      if (path2 === "/api/admins" || path2 === "/api/password") {
        res.setHeader("Content-Type", "application/json");
        if (!isAdmin(auth)) {
          res.writeHead(403);
          res.end(JSON.stringify({ error: "Ch\u1EC9 t\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB \u0111\u01B0\u1EE3c s\u1EED d\u1EE5ng ch\u1EE9c n\u0103ng n\xE0y." }));
          return;
        }
        if (path2 === "/api/admins" && method === "GET") {
          res.end(JSON.stringify(adminInfo()));
          return;
        }
        if (method !== "POST") {
          res.writeHead(405);
          res.end();
          return;
        }
        if (!browserOrigin(req, url)) {
          res.writeHead(403);
          res.end(JSON.stringify({ error: "Invalid origin" }));
          return;
        }
        try {
          const input = JSON.parse(body?.toString() || "{}");
          if (path2 === "/api/password") {
            changeOwnPassword(auth, input.currentPassword, input.newPassword);
            res.end(JSON.stringify({ ok: true, reauthenticate: true }));
            return;
          }
          if (!["save", "delete"].includes(input.action)) throw Error("Thao t\xE1c kh\xF4ng h\u1EE3p l\u1EC7.");
          const value = input.action === "delete" ? removeAdmin(auth, input.username, input.currentPassword) : saveAdmin(auth, input);
          res.end(JSON.stringify(value));
        } catch (error) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Kh\xF4ng c\u1EADp nh\u1EADt \u0111\u01B0\u1EE3c t\xE0i kho\u1EA3n." }));
        }
        return;
      }
      if (path2 === "/api/support") {
        res.setHeader("Content-Type", "application/json");
        if (method === "GET") {
          const value = getSupport();
          res.end(JSON.stringify(value));
          return;
        }
        if (!isAdmin(auth)) {
          res.writeHead(403);
          res.end(JSON.stringify({ error: "Ch\u1EC9 Admin \u0111\u01B0\u1EE3c thay \u0111\u1ED5i banner." }));
          return;
        }
        if (method !== "POST") {
          res.writeHead(405);
          res.end();
          return;
        }
        if (!browserOrigin(req, url)) {
          res.writeHead(403);
          res.end(JSON.stringify({ error: "Invalid origin" }));
          return;
        }
        try {
          res.end(JSON.stringify(saveSupport(JSON.parse((body || Buffer.alloc(0)).toString()))));
        } catch (error) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : "C\u1EA5u h\xECnh kh\xF4ng h\u1EE3p l\u1EC7" }));
        }
        return;
      }
      if (path2 === "/api/viewer") {
        if (!isAdmin(auth)) {
          res.writeHead(403);
          res.end();
          return;
        }
        res.setHeader("Content-Type", "application/json");
        if (method === "GET") {
          res.end(JSON.stringify(viewerInfo()));
          return;
        }
        if (method === "DELETE") {
          if (!browserOrigin(req, url)) {
            res.writeHead(403);
            res.end(JSON.stringify({ error: "Invalid origin" }));
            return;
          }
          res.end(JSON.stringify(removeViewer(url.searchParams.get("username") || "")));
          return;
        }
        if (method !== "POST") {
          res.writeHead(405);
          res.end();
          return;
        }
        if (!browserOrigin(req, url)) {
          res.writeHead(403);
          res.end(JSON.stringify({ error: "Invalid origin" }));
          return;
        }
        if (!body || body.length > 4096) {
          res.writeHead(413);
          res.end();
          return;
        }
        try {
          res.end(JSON.stringify(saveViewer(JSON.parse(body.toString()))));
        } catch (error) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Kh\xF4ng l\u01B0u \u0111\u01B0\u1EE3c t\xE0i kho\u1EA3n." }));
        }
        return;
      }
      if (viewer && ["/api/projects", "/api/dashboard"].includes(path2) && method === "GET" && path2 === "/api/dashboard") {
        const id = url.searchParams.get("project") || "main", module = url.searchParams.get("module") || "overview";
        if (!projectAccess(auth, id) || !["overview", "topology", "wan", "lan", "clients", "ports", "routes", "pppoe", "events"].includes(module) || !canView(auth, id, module)) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "B\u1EA1n kh\xF4ng \u0111\u01B0\u1EE3c c\u1EA5p quy\u1EC1n xem m\u1EE5c n\xE0y." }));
          return;
        }
      }
      if (!browserOrigin(req, url) && !["GET", "HEAD"].includes(method) && !ingestRequest) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid origin" }));
        return;
      }
      const handler = routes[path2.slice(5)]?.[method];
      if (!handler) {
        res.writeHead(404);
        res.end();
        return;
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v) headers.set(k, Array.isArray(v) ? v.join(",") : v);
      const request = new Request(url, { method, headers, ...body ? { body } : {} });
      const result = await requestContext.run({ authenticated: !!auth, role: viewer ? "viewer" : "owner", originValidated: browserOrigin(req, url), identity: auth || void 0 }, () => handler(request));
      let payload = Buffer.from(await result.arrayBuffer());
      if (viewer && method === "GET" && result.ok && path2 === "/api/monitoring" && !canView(auth, url.searchParams.get("project") || "main", "topology")) {
        const data2 = JSON.parse(payload.toString());
        data2.rows = data2.rows.filter((r) => r.kind !== "device");
        data2.incidents = data2.incidents.filter((r) => r.kind !== "device");
        data2.maintenance = data2.maintenance.filter((m) => m.target_id === "project");
        payload = Buffer.from(JSON.stringify(data2));
      }
      if (viewer && method === "GET" && result.ok && path2 === "/api/projects") {
        const data2 = JSON.parse(payload.toString());
        data2.projects = data2.projects.filter((p) => projectAccess(auth, p.id));
        payload = Buffer.from(JSON.stringify(data2));
      }
      if (viewer && method === "GET" && result.ok && path2 === "/api/dashboard") {
        const module = url.searchParams.get("module") || "overview", data2 = JSON.parse(payload.toString());
        const sectionsByModule = { overview: ["interfaces", "addresses", "pppoe", "dhcpclients"], topology: [], wan: ["interfaces", "addresses", "pppoe", "dhcpclients", "routes"], lan: ["interfaces", "bridges", "vlans", "bridgeports", "addresses"], clients: ["leases", "arp", "pppoe", "interfaces"], ports: ["interfaces"], routes: ["routes"], pppoe: ["pppoe", "pppoeactive", "pppoesecrets", "interfaces"], events: [] };
        data2.sections = Object.fromEntries(Object.entries(data2.sections || {}).filter(([key2]) => (sectionsByModule[module] || []).includes(key2)));
        if (module !== "events" && module !== "overview") data2.events = [];
        if (module !== "overview" && module !== "wan") data2.history = [];
        if (module !== "topology") data2.topology = { devices: [] };
        if (module !== "clients" && module !== "overview") data2.clients = [];
        if (module !== "topology" && module !== "overview") data2.discovered = [];
        if (module !== "wan") data2.wanChecks = { results: [] };
        if (module === "events") data2.sections = {};
        if (module === "topology") {
          data2.sections = {};
          data2.clients = [];
          data2.history = [];
          data2.events = [];
          data2.discovered = [];
          data2.rates = {};
          data2.config = {};
        }
        if (module === "events") {
          data2.metrics = null;
          data2.rates = {};
          data2.config = {};
          data2.wanNames = [];
          data2.clients = [];
          data2.discovered = [];
          data2.probes = {};
        }
        if (module === "routes") {
          data2.clients = [];
          data2.discovered = [];
          data2.probes = {};
        }
        payload = Buffer.from(JSON.stringify(data2));
      }
      res.writeHead(result.status, Object.fromEntries(result.headers.entries()));
      res.end(payload);
      return;
    }
    if (!["GET", "HEAD"].includes(method)) {
      res.writeHead(405);
      res.end();
      return;
    }
    let file2 = resolve2(root2, "." + decodeURIComponent(path2));
    if (file2 !== root2 && !file2.startsWith(root2 + sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      if (!(await stat(file2)).isFile()) file2 = resolve2(root2, "index.html");
    } catch {
      if (extname(file2)) {
        res.writeHead(404);
        res.end();
        return;
      }
      file2 = resolve2(root2, "index.html");
    }
    const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };
    res.setHeader("Content-Type", mime[extname(file2)] || "application/octet-stream");
    res.end(method === "HEAD" ? void 0 : await readFile(file2));
  } catch (error) {
    console.error("Request failed:", error instanceof Error ? error.message : "error");
    if (!res.headersSent) res.writeHead(500);
    res.end("Internal error");
  }
});
void retryTelegramAlerts(db).catch((error) => console.error("NetWatch Telegram retry:", error instanceof Error ? error.message : "error"));
server.requestTimeout = 15e3;
server.headersTimeout = 1e4;
server.listen(port, "0.0.0.0", () => console.log(`NetWatch listening on :${port}; d\u1EEF li\u1EC7u: ${process.env.DATA_DIR || "/data"}`));
var checkRouterHeartbeat = () => {
  try {
    const now = Date.now(), routers = sqlite.prepare("SELECT r.id,r.last_seen,p.name,p.vendor FROM router r LEFT JOIN projects p ON p.id=r.id WHERE r.last_seen IS NOT NULL").all();
    for (const r of routers) {
      if (r.vendor === "nec" && !necConfig(r.id)?.enabled) continue;
      const key2 = scopedKey(r.id, "router_alert_state"), row = sqlite.prepare("SELECT value FROM settings WHERE key=?").get(key2), offline = now - r.last_seen > 18e4, online = !offline, previous = row ? JSON.parse(row.value) : null;
      if (previous && previous.online === online) continue;
      sqlite.prepare("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key2, JSON.stringify({ online, at: now }));
      if (row || offline) {
        const label = r.name || "M\u1EA1ng ch\xEDnh";
        const message = offline ? `Router kh\xF4ng g\u1EEDi d\u1EEF li\u1EC7u trong h\u01A1n 3 ph\xFAt: ${label}` : `Router \u0111\xE3 g\u1EEDi d\u1EEF li\u1EC7u tr\u1EDF l\u1EA1i: ${label}`;
        sqlite.prepare("INSERT INTO events(id,at,level,message,project_id) VALUES (?,?,?,?,?)").run(crypto.randomUUID(), now, offline ? "warning" : "info", message, r.id);
        void sendTelegram(db, r.id, `${offline ? "\u{1F534}" : "\u{1F7E2}"} NetWatch \xB7 ${label}
${message}`);
      }
    }
  } catch (error) {
    console.error("NetWatch heartbeat monitor:", error instanceof Error ? error.message : "error");
  }
};
var heartbeatTimer = setInterval(() => {
  checkRouterHeartbeat();
  void sweepMonitoring(db).then(() => finishExpiredMaintenance(db)).catch(() => console.error("NetWatch: kh\xF4ng c\u1EADp nh\u1EADt \u0111\u01B0\u1EE3c l\u1ECBch s\u1EED tr\u1EA1ng th\xE1i"));
  void retryTelegramAlerts(db).catch((error) => console.error("NetWatch Telegram retry:", error instanceof Error ? error.message : "error"));
}, 3e4);
heartbeatTimer.unref();
var summaryTimer = setInterval(() => {
  void sendScheduledTelegramSummary().catch((error) => console.error("NetWatch Telegram summary:", error instanceof Error ? error.message : "error"));
}, 3e4);
summaryTimer.unref();
var stopNEC = startNEC();
function shutdown() {
  stopNEC();
  clearInterval(heartbeatTimer);
  clearInterval(summaryTimer);
  server.close(() => {
    sqlite.pragma("wal_checkpoint(TRUNCATE)");
    sqlite.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 1e4).unref();
}
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, shutdown);
