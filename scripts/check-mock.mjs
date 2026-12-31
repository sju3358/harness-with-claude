// 서버를 Mock 모드로 켜고 명세(docs/api/openapi.json)의 모든 API를 호출해 응답을 명세와 비교
// 규약은 docs/rules/mock-mode.md. DB와 외부 시스템 없이 기동하는지도 함께 확인
//
// 사용법:
//   node scripts/check-mock.mjs                              docs/project.md "Mock 모드" 설정으로 서버를 켜고 검사한 뒤 종료
//   node scripts/check-mock.mjs --url http://localhost:8080  이미 켜진 서버를 검사
// 문제가 하나라도 있으면 exit 1
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { examplesOf, hasSpec, loadSpec, operations, projectSetting, repoRoot, resolveRef, socketEvents, validate } from "./lib/openapi.mjs";

const root = repoRoot();
const READY_TIMEOUT = 180_000;
const REQUEST_TIMEOUT = 10_000;
const problems = [];
const report = (kind, msg) => problems.push(`[${kind}] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stop = (msg, code) => {
  console.log(msg);
  process.exit(code);
};

const mode = projectSetting(root, "Mock 모드");
if (mode?.startsWith("해당 없음")) stop("Mock 모드: 해당 없음 (docs/project.md)", 0);
if (!hasSpec(root)) stop("[명세 없음] docs/api/openapi.json", 1);
let spec;
try {
  ({ spec } = loadSpec(root));
} catch (e) {
  stop(`[JSON 오류] docs/api/openapi.json: ${e.message}`, 1);
}

const urlArg = process.argv.indexOf("--url");
let base = urlArg > 0 ? process.argv[urlArg + 1]?.replace(/\/$/, "") : "";
if (urlArg > 0 && !base) stop("사용법: node scripts/check-mock.mjs --url http://localhost:8080", 2);

let child = null;
let log = "";
const killChild = () => {
  if (!child || child.exitCode !== null) return;
  try {
    // 빌드 도구가 띄운 하위 프로세스까지 종료. 이 스크립트가 시작한 프로세스만 대상
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // 이미 종료됨
  }
};
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { killChild(); process.exit(130); });

const freePort = () =>
  new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

if (!base) {
  const command = projectSetting(root, "Mock 실행 명령");
  if (!command) stop('[설정 없음] docs/project.md의 "- Mock 실행 명령:"을 채워야 함', 1);
  const portEnv = projectSetting(root, "포트 환경 변수") || "SERVER_PORT";
  // DB 등에 실수로 연결하면 실패하도록, 연결할 수 없는 값으로 덮어쓸 환경 변수
  const blocked = {};
  for (const pair of (projectSetting(root, "Mock 검증 때 막을 연결") ?? "").split(/\s*,\s*/).filter(Boolean)) {
    const i = pair.indexOf("=");
    if (i < 1) stop(`[설정 오류] Mock 검증 때 막을 연결: ${pair} (이름=값 형식)`, 1);
    blocked[pair.slice(0, i)] = pair.slice(i + 1);
  }
  const port = await freePort();
  base = `http://localhost:${port}`;
  child = spawn(command, { cwd: root, shell: true, detached: process.platform !== "win32", env: { ...process.env, ...blocked, MOCK_MODE: "true", [portEnv]: String(port) } });
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { log = (log + d).slice(-8000); });
  const until = Date.now() + READY_TIMEOUT;
  for (;;) {
    if (child.exitCode !== null) stop(`${log}\n[기동 실패] 서버가 종료됨 (코드 ${child.exitCode})`, 1);
    try {
      await fetch(base, { signal: AbortSignal.timeout(2000) });
      break;
    } catch {
      if (Date.now() > until) {
        killChild();
        stop(`${log}\n[기동 실패] ${READY_TIMEOUT / 1000}초 안에 응답하지 않음`, 1);
      }
      await sleep(500);
    }
  }
}

const headerSetting = projectSetting(root, "Mock 인증 헤더");
const authHeader = headerSetting ? { [headerSetting.slice(0, headerSetting.indexOf(":")).trim()]: headerSetting.slice(headerSetting.indexOf(":") + 1).trim() } : {};
const sample = (p) => p.example ?? examplesOf(spec, p)[0]?.[1];

const buildRequest = ({ method, path, op, params }) => {
  const query = new URLSearchParams();
  const headers = { ...authHeader };
  let target = path;
  for (const p of params) {
    const v = sample(p);
    if (p.in === "path") target = target.replace(`{${p.name}}`, encodeURIComponent(String(v)));
    else if (p.required && p.in === "query") [v].flat().forEach((x) => query.append(p.name, String(x)));
    else if (p.required && p.in === "header") headers[p.name] = String(v);
  }
  let body;
  const content = Object.entries(resolveRef(spec, op.requestBody)?.content ?? {});
  const json = content.find(([type]) => /[/+]json\b/.test(type));
  if (json) {
    headers["Content-Type"] = json[0];
    body = JSON.stringify(examplesOf(spec, json[1])[0]?.[1]);
  } else if (content.length) return null;
  return { url: `${base}${target}${query.size ? `?${query}` : ""}`, init: { method, headers, body, redirect: "manual" } };
};

// SSE는 끝나지 않으므로 명세에 있는 이벤트가 하나 올 때까지만 읽음
const readEvent = async (res, events) => {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return "이벤트 없이 연결이 끝남";
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n?/g, "\n");
      let i;
      while ((i = buffer.indexOf("\n\n")) >= 0) {
        const lines = buffer.slice(0, i).split("\n");
        buffer = buffer.slice(i + 2);
        const field = (n) => lines.filter((l) => l.startsWith(`${n}:`)).map((l) => l.slice(n.length + 1).replace(/^ /, ""));
        const data = field("data").join("\n");
        if (!data) continue;
        const name = field("event")[0] ?? "message";
        if (!events[name]) return `명세에 없는 이벤트 ${name}`;
        try {
          return validate(spec, events[name].schema, JSON.parse(data)).map((e) => `이벤트 ${name} ${e}`).join("; ");
        } catch {
          return `이벤트 ${name}: data가 JSON이 아님`;
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
};

const checkResponse = async (at, op, res, expected) => {
  const code = String(res.status);
  if (res.headers.get("x-mock-mode") !== "true") report("헤더 없음", `${at}: X-Mock-Mode: true`);
  if (expected ? code !== expected : !/^2/.test(code) || !op.responses[code]) {
    report("상태 코드", `${at}: ${code} (기대: ${expected ?? "명세의 2xx"}) ${(await res.text()).slice(0, 200)}`);
    return;
  }
  const content = resolveRef(spec, op.responses[code])?.content ?? {};
  const types = Object.keys(content);
  if (!types.length) {
    if (await res.text()) report("본문", `${at}: 명세에는 본문이 없음`);
    return;
  }
  const actual = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const type = types.find((t) => t.split(";")[0].trim().toLowerCase() === actual);
  if (!type) {
    await res.body?.cancel();
    report("Content-Type", `${at}: ${actual || "없음"} (명세: ${types.join(", ")})`);
  } else if (actual === "text/event-stream") {
    const e = await readEvent(res, content[type]["x-events"] ?? {});
    if (e) report("이벤트", `${at}: ${e}`);
  } else if (/[/+]json$/.test(actual)) {
    let body;
    try {
      body = await res.json();
    } catch {
      return report("본문", `${at}: JSON이 아님`);
    }
    for (const e of validate(spec, content[type].schema, body)) report("명세 불일치", `${at} ${e}`);
  } else await res.arrayBuffer();
};

let calls = 0;
const skipped = [];
const call = async (at, op, req, expected) => {
  calls += 1;
  const headers = expected ? { ...req.init.headers, "X-Mock-Status": expected } : req.init.headers;
  try {
    await checkResponse(at, op, await fetch(req.url, { ...req.init, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT) }), expected);
  } catch (e) {
    report("호출 실패", `${at}: ${e.name === "TimeoutError" ? `${REQUEST_TIMEOUT / 1000}초 안에 응답하지 않음` : (e.cause?.message ?? e.message)}`);
  }
};

// 앞 요청이 바꾼 상태에 영향받지 않게 조회 → 등록·수정 → 삭제 순서로 호출
const order = { GET: 0, POST: 1, PUT: 2, PATCH: 3, DELETE: 4 };
const targets = operations(spec).filter((o) => o.status !== "폐기").sort((a, b) => order[a.method] - order[b.method]);
const events = socketEvents(spec).filter((e) => e["x-api-status"] !== "폐기");
for (const e of events) skipped.push(`${e.id} ${e.name}: Socket.IO 이벤트`);
if (!targets.length && !events.length) report("API 없음", "명세에 호출할 API가 없음");
for (const o of targets) {
  const at = `${o.id} ${o.method} ${o.path}`;
  const req = buildRequest(o);
  if (!req) {
    skipped.push(`${at}: JSON이 아닌 요청 본문`);
    continue;
  }
  await call(at, o.op, req);
  for (const code of Object.keys(o.op.responses).filter((c) => /^[45]\d\d$/.test(c))) await call(`${at} (X-Mock-Status: ${code})`, o.op, req, code);
}
killChild();

for (const s of skipped) console.log(`[직접 확인 필요] ${s}`);
for (const p of problems) console.log(p);
console.log(`API ${targets.length}건, 호출 ${calls}회, 직접 확인 ${skipped.length}건`);
if (problems.length && log) console.log(`--- 서버 로그 끝부분\n${log.slice(-2000)}`);
console.log(problems.length ? `문제 ${problems.length}건` : "문제 없음");
process.exit(problems.length ? 1 : 0);
