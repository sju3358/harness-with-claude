// API 명세·Mock·게시 스크립트 자동 검사. 임시 폴더에 가상 프로젝트를 만들어 실행하므로 어디서나 실행 가능
// 사용법: node .harness/test/api-test.mjs
// 실패가 하나라도 있으면 exit 1
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const harness = join(dirname(fileURLToPath(import.meta.url)), "../..");
const temps = [];
// PC의 Git 전역 설정(허브 경로 등)이 검사 결과에 영향을 주지 않게 빈 설정 사용
const configDir = mkdtempSync(join(tmpdir(), "harness-config-"));
temps.push(configDir);
const emptyConfig = join(configDir, "gitconfig");
writeFileSync(emptyConfig, "");
let pass = 0;
let fail = 0;
const check = (name, ok, detail = "") => {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail.trim().replace(/\n/g, "\n      ")}`}`);
};
const run = (dir, cmd, args, env = {}) =>
  new Promise((done) => {
    const p = spawn(cmd, args, { cwd: dir, env: { ...process.env, GIT_CONFIG_GLOBAL: emptyConfig, ...env } });
    let out = "";
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { out += d; });
    p.on("close", (code) => done({ code, out }));
  });
const node = (dir, script, args = [], env) => run(dir, process.execPath, [`scripts/${script}`, ...args], env);

const template = JSON.parse(readFileSync(join(harness, "docs/api/openapi.template.json"), "utf8"));
const sampleSpec = () => {
  const spec = structuredClone(template);
  spec.paths["/api/v1/stream"] = {
    get: {
      operationId: "API-002", "x-api-status": "신규", "x-no-error-reason": "연결 뒤에는 에러 응답이 없음", tags: ["샘플"], summary: "상태 스트림", description: "상태가 바뀔 때마다 이벤트를 보낸다.",
      responses: { 200: { description: "연결 성공", content: { "text/event-stream": { "x-events": { status: { description: "상태 변경", schema: { $ref: "#/components/schemas/Sample" }, example: { id: 1, name: "샘플", memo: null, createdAt: "2026-01-01T09:00:00+09:00" } } } } } } },
    },
  };
  return spec;
};

// 가상 백엔드. BUG 환경 변수로 규약 위반을 하나씩 만든다
const serverCode = `
import { createServer } from "node:http";
const bug = process.env.BUG;
if (process.env.MOCK_MODE !== "true") { console.error("MOCK_MODE 아님"); process.exit(1); }
if (process.env.DB_URL !== "blocked") { console.error("DB_URL이 막히지 않음"); process.exit(1); }
if (bug === "crash") { console.error("DB 연결 실패"); process.exit(1); }
const sample = { id: 1, name: "샘플", memo: null, createdAt: "2026-01-01T09:00:00+09:00" };
createServer((req, res) => {
  const send = (code, body) => { res.writeHead(code, { "Content-Type": "application/json", ...(bug === "header" ? {} : { "X-Mock-Mode": "true" }) }); res.end(JSON.stringify(body)); };
  const forced = bug === "status" ? undefined : req.headers["x-mock-status"];
  if (req.url === "/api/v1/stream") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "X-Mock-Mode": "true" });
    res.write("event: status\\ndata: " + JSON.stringify(bug === "event" ? { id: "x" } : sample) + "\\n\\n");
    return;
  }
  if (forced || !req.url.startsWith("/api/v1/samples/")) return send(Number(forced ?? 404), { success: false, data: null, error: { code: "SAMPLE_NOT_FOUND", message: "없음" } });
  const data = { ...sample, ...(bug === "extra" ? { hidden: 1 } : {}), ...(bug === "type" ? { id: "1" } : {}) };
  if (bug === "missing") delete data.memo;
  send(200, { success: true, data, error: null });
}).listen(Number(process.env.SERVER_PORT));
`;

const project = (spec = sampleSpec(), extra = "") => {
  const dir = mkdtempSync(join(tmpdir(), "harness-api-"));
  temps.push(dir);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  for (const d of ["docs/api", "docs/prd/features", "src/main/java"]) mkdirSync(join(dir, d), { recursive: true });
  cpSync(join(harness, "scripts"), join(dir, "scripts"), { recursive: true });
  if (spec) writeFileSync(join(dir, "docs/api/openapi.json"), typeof spec === "string" ? spec : JSON.stringify(spec, null, 2));
  writeFileSync(join(dir, "docs/api/README.md"), "# API 안내\n\n- 버전: v0.1\n- 상태: 작성 중\n");
  writeFileSync(join(dir, "docs/project.md"), `# 프로젝트\n\n- Mock 모드: 구현\n- Mock 실행 명령: \`node server.mjs\`\n- 포트 환경 변수: (기본 SERVER_PORT)\n- Mock 검증 때 막을 연결: DB_URL=blocked\n- API 허브: 사용\n- 허브 프로젝트 ID: sample\n${extra}`);
  writeFileSync(join(dir, "docs/prd/features/F-01.md"), "| API-001 | GET | /api/v1/samples/{id} | 상세 | REQ-001 |\n| API-002 | GET | /api/v1/stream | 스트림 | REQ-001 |\n");
  writeFileSync(join(dir, "src/main/java/A.java"), '@RestController\n@RequestMapping("/api/v1")\nclass A {\n  @GetMapping("/samples/{id}") Object a() {}\n  @GetMapping("/stream") Object b() {}\n}\n');
  writeFileSync(join(dir, "server.mjs"), serverCode);
  return dir;
};

// 정상 Socket.IO 명세를 넣은 뒤 fn으로 바꾼다
const withSocket = (fn = () => {}) => (s) => {
  const example = { id: 1, name: "샘플", memo: null, createdAt: "2026-01-01T09:00:00+09:00" };
  s["x-socket-io"] = {
    clientVersion: "4.x", description: "토큰을 auth.token으로 보낸다.",
    events: [
      { id: "EVT-001", name: "sample:changed", direction: "server-to-client", "x-api-status": "신규", summary: "샘플 변경", description: "샘플이 바뀔 때마다 보낸다.", schema: { $ref: "#/components/schemas/Sample" }, example },
      { id: "EVT-002", name: "sample:watch", direction: "client-to-server", "x-api-status": "신규", summary: "샘플 구독", description: "화면을 열 때 보낸다.", schema: { type: "integer" }, example: 1, ack: { description: "구독 결과", schema: { type: "boolean" }, example: true } },
    ],
  };
  fn(s["x-socket-io"], s["x-socket-io"].events);
};

const mutate = (fn) => {
  const s = sampleSpec();
  fn(s, s.paths["/api/v1/samples/{id}"].get);
  return s;
};

const lintCases = [
  ["설명 누락", (s) => delete s.components.schemas.Sample.properties.name.description],
  ["필수 여부 누락", (s) => delete s.components.schemas.Sample.required],
  ["타입 누락", (s) => delete s.components.schemas.Sample.properties.name.type],
  ["예시 누락", (s, op) => delete op.responses[200].content["application/json"].example],
  ["예시 불일치", (s, op) => { op.responses[200].content["application/json"].example.data.id = "1"; }],
  ["예시 불일치", (s, op) => { op.responses[200].content["application/json"].example.data.other = 1; }],
  ["응답 누락", (s, op) => delete op.responses[404]],
  ["ID 중복", (s) => { s.paths["/api/v1/stream"].get.operationId = "API-001"; }],
  ["ID 오류", (s, op) => { op.operationId = "getSample"; }],
  ["API 상태", (s, op) => { op["x-api-status"] = "완료"; }],
  ["경로 변수", (s, op) => { op.parameters = []; }],
  ["참조 오류", (s) => { s.components.schemas.Sample.properties.name = { $ref: "#/components/schemas/None", description: "이름" }; }],
  ["문법", (s) => { s.components.schemas.Sample.properties.name.nullable = true; }],
  ["내부 표기", (s, op) => { op.description = "REQ-001 근거"; }],
  ["이벤트 누락", (s) => { delete s.paths["/api/v1/stream"].get.responses[200].content["text/event-stream"]["x-events"]; }],
  ["버전", (s) => { s.info.version = "0.2"; }],
  ["인증 누락", (s) => delete s.security],
  ["누락", withSocket((io) => delete io.clientVersion)],
  ["이벤트 누락", withSocket((io) => { io.events = {}; })],
  ["이벤트 누락", withSocket((io) => delete io.events)],
  ["ID 오류", withSocket((io, ev) => { ev[0].id = "API-003"; })],
  ["ID 중복", withSocket((io, ev) => { ev[1].id = "EVT-001"; })],
  ["이벤트 방향", withSocket((io, ev) => { ev[0].direction = "수신"; })],
  ["이벤트 중복", withSocket((io, ev) => { Object.assign(ev[1], { name: ev[0].name, direction: ev[0].direction }); })],
  ["예시 불일치", withSocket((io, ev) => { ev[0].example.id = "1"; })],
  ["예시 불일치", withSocket((io, ev) => { ev[1].ack.example = "ok"; })],
];

const lintTests = async () => {
  const ok = await node(project(), "check-openapi.mjs");
  check("명세 검사: 정상 명세 통과", ok.code === 0, ok.out);
  const socket = await node(project(mutate(withSocket())), "check-openapi.mjs");
  check("명세 검사: Socket.IO 이벤트 통과", socket.code === 0 && socket.out.includes("API 2건, Socket.IO 이벤트 2건"), socket.out);
  await Promise.all(lintCases.map(async ([kind, fn], i) => {
    const r = await node(project(mutate(fn)), "check-openapi.mjs");
    check(`명세 검사: ${kind} (${i + 1})`, r.code === 1 && r.out.includes(`[${kind}]`), r.out);
  }));
  const dup = await node(project(JSON.stringify(sampleSpec()).replace('"paths":{', '"paths":{},"paths":{')), "check-openapi.mjs");
  check("명세 검사: 키 중복", dup.code === 1 && dup.out.includes("[키 중복]"), dup.out);
  const broken = await node(project("{"), "check-openapi.mjs");
  check("명세 검사: 깨진 JSON", broken.code === 1 && broken.out.includes("[JSON 오류]"), broken.out);
};

const compareTests = async () => {
  const same = await node(project(), "check-api.mjs");
  check("코드 비교: openapi.json과 코드 일치", same.code === 0 && same.out.includes("문서 엔드포인트 2건"), same.out);
  const dir = project();
  writeFileSync(join(dir, "src/main/java/A.java"), '@RestController\nclass A {\n  @GetMapping("/api/v1/samples/{id}") Object a() {}\n}\n');
  const diff = await node(dir, "check-api.mjs");
  check("코드 비교: 미구현 발견", diff.code === 1 && diff.out.includes("[미구현] API-002"), diff.out);
  const legacy = project(null);
  writeFileSync(join(legacy, "docs/api/README.md"), "### API-001 GET /api/v1/samples/{id}\n\n### API-002 GET /api/v1/stream\n");
  const old = await node(legacy, "check-api.mjs");
  check("코드 비교: openapi.json이 없으면 이전 md 형식 사용", old.code === 0 && old.out.includes("문서 엔드포인트 2건"), old.out);
  writeFileSync(join(dir, "docs/requirements.md"), "| REQ-001 | 기능 | 조회 | 기준 | 필수 | 대화 | 확정 |\n");
  writeFileSync(join(dir, "docs/prd/00-overview.md"), "| F-01 | 샘플 | REQ-001 | - | |\n");
  const trace = await run(dir, "sh", ["scripts/check-trace.sh", "prd"]);
  check("추적 검사: openapi.json의 API ID 사용", trace.code === 0 && trace.out.includes("API 2건"), trace.out);
};

const mockTests = async () => {
  const ok = await node(project(), "check-mock.mjs");
  check("Mock 검증: 정상 서버 통과", ok.code === 0 && ok.out.includes("API 2건, 호출 3회"), ok.out);
  const socket = await node(project(mutate(withSocket())), "check-mock.mjs");
  check("Mock 검증: Socket.IO 이벤트는 직접 확인으로 안내", socket.code === 0 && socket.out.includes("[직접 확인 필요] EVT-001 sample:changed"), socket.out);
  const cases = [["crash", "기동 실패"], ["header", "헤더 없음"], ["type", "명세 불일치"], ["missing", "명세 불일치"], ["extra", "명세 불일치"], ["status", "상태 코드"], ["event", "이벤트"]];
  await Promise.all(cases.map(async ([bug, kind]) => {
    const r = await node(project(), "check-mock.mjs", [], { BUG: bug });
    check(`Mock 검증: ${bug} 위반 발견`, r.code === 1 && r.out.includes(`[${kind}]`), r.out);
  }));
  const dir = project();
  writeFileSync(join(dir, "docs/project.md"), "- Mock 모드: 해당 없음 (API 없음)\n");
  const none = await node(dir, "check-mock.mjs");
  check("Mock 검증: 해당 없음이면 건너뜀", none.code === 0, none.out);
};

const publishTests = async () => {
  // 가상 허브: 받은 입력을 파일로 남기고, reject 파일이 있으면 거부
  const hub = mkdtempSync(join(tmpdir(), "harness-hub-"));
  temps.push(hub);
  mkdirSync(join(hub, "src"));
  writeFileSync(join(hub, "src/publish.mjs"), `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const input = readFileSync(0, "utf8");
if (existsSync(${JSON.stringify(join(hub, "reject"))})) { console.log(JSON.stringify({ error: "ID가 겹침" })); process.exit(1); }
writeFileSync(${JSON.stringify(join(hub, "received.json"))}, input);
console.log(JSON.stringify({ registered: true, changed: [{ id: "API-001", kind: "added" }], mockPort: 8010 }));
`);
  const take = () => {
    const file = join(hub, "received.json");
    if (!existsSync(file)) return null;
    const v = JSON.parse(readFileSync(file, "utf8"));
    rmSync(file);
    return v;
  };
  const connect = (dir, path = hub) => {
    execFileSync("git", ["config", "harness.apiHubPath", path], { cwd: dir });
    return dir;
  };
  const verify = (dir, text) => {
    mkdirSync(join(dir, "artifacts/work/F-01"), { recursive: true });
    writeFileSync(join(dir, "artifacts/work/F-01/MOCK-VERIFY.md"), text);
  };
  const setting = (dir, from, to) => {
    const file = join(dir, "docs/project.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(from, to));
    return dir;
  };

  const dir = connect(project());
  const ok = await node(dir, "publish-api.mjs", ["designed"]);
  const sent = take();
  check("게시: 설계 단계 전송", ok.code === 0 && ok.out.includes("새로 등록") && sent?.id === "sample" && sent.stage === "designed" && sent.openapi.openapi === "3.1.0" && existsSync(join(sent.path, "docs/project.md")), ok.out);
  check("게시: Mock 검증 전에도 켜기 설정 전송", ok.out.includes("포트 8010") && JSON.stringify(sent?.mock) === JSON.stringify({ command: "node server.mjs", env: { DB_URL: "blocked" } }), JSON.stringify(sent?.mock));
  const noMock = await node(connect(setting(project(), "- Mock 모드: 구현", "- Mock 모드: 해당 없음 (이유)")), "publish-api.mjs", ["designed"]);
  check("게시: Mock 모드가 해당 없음이면 켜기 설정 제외", noMock.code === 0 && take()?.mock === undefined, noMock.out);
  const early = await node(dir, "publish-api.mjs", ["implemented", "F-01"]);
  check("게시: Mock 검증 전에는 구현 단계 거부", early.code === 1 && early.out.includes("(마지막 결론: 없음)") && !take(), early.out);
  verify(dir, "### 결론: 통과\n\n### 결론: 수정 필요\n");
  const regressed = await node(dir, "publish-api.mjs", ["implemented", "F-01"]);
  check("게시: 마지막 Mock 검증이 실패면 거부", regressed.code === 1 && regressed.out.includes("(마지막 결론: 수정 필요)") && !take(), regressed.out);
  verify(dir, "### 결론: 수정 필요\n\n### 결론: 통과\n");
  const done = await node(dir, "publish-api.mjs", ["implemented", "F-01"]);
  check("게시: Mock 검증 통과 뒤 구현 단계 전송", done.code === 0 && take()?.stage === "implemented", done.out);
  const bad = await node(connect(project(mutate((s, op) => delete op.summary))), "publish-api.mjs", ["designed"]);
  check("게시: 규칙에 어긋난 명세 거부", bad.code === 1 && bad.out.includes("작성 규칙") && !take(), bad.out);
  writeFileSync(join(hub, "reject"), "");
  const rejected = await node(dir, "publish-api.mjs", ["designed"]);
  check("게시: 허브가 거부하면 이유와 함께 실패", rejected.code === 1 && rejected.out.includes("ID가 겹침"), rejected.out);
  rmSync(join(hub, "reject"));

  const off = await node(setting(project(), "- API 허브: 사용", "- API 허브: 사용 안 함"), "publish-api.mjs", ["designed"]);
  check("게시: 사용 안 함이면 건너뜀", off.code === 0 && off.out.includes("건너뜀"), off.out);
  const cases = [
    ["사용 여부를 정하지 않음", "API 허브:", connect(setting(project(), "- API 허브: 사용", "- API 허브: (사용 / 사용 안 함)"))],
    ["프로젝트 ID 없음", "허브 프로젝트 ID:", connect(setting(project(), "ID: sample", "ID:"))],
    ["허브 경로 없음", "허브 경로가 없음", project()],
    ["잘못된 허브 경로", "허브 경로가 잘못됨", connect(project(), join(hub, "none"))],
  ];
  for (const [name, message, target] of cases) {
    const r = await node(target, "publish-api.mjs", ["designed"]);
    check(`게시: ${name}이면 설정 오류`, r.code === 1 && r.out.includes("[설정 오류]") && r.out.includes(message) && !take(), r.out);
  }
};

try {
  await Promise.all([lintTests(), compareTests(), mockTests(), publishTests()]);
} finally {
  for (const d of temps) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(`\n결과: 통과 ${pass}, 실패 ${fail}`);
process.exitCode = fail ? 1 : 0;
