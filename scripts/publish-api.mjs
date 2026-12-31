// API 명세를 api-hub-with-claude에 게시. 프로젝트 파일은 고치지 않음
//
// 사용법:
//   node scripts/publish-api.mjs designed            PRD 승인 뒤: 명세 확정, 구현 전
//   node scripts/publish-api.mjs implemented F-01    커밋 뒤: 구현과 Mock 검증 완료
//
// 허브 사용 여부와 프로젝트 ID는 docs/project.md("- API 허브:", "- 허브 프로젝트 ID:"),
// 허브 경로는 PC마다 다르므로 git config harness.apiHubPath. 그 경로의 src/publish.mjs가 프로젝트 등록과 저장을 맡음
// `사용 안 함`이면 exit 0. 설정이 없거나 명세 오류, 허브의 거부면 exit 1
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lintProject } from "./check-openapi.mjs";
import { blockedConnections, hasSpec, projectSetting, repoRoot } from "./lib/openapi.mjs";

const root = repoRoot();
const [stage, feature] = process.argv.slice(2);
const stop = (msg, code) => {
  console.log(msg);
  process.exit(code);
};
if (!["designed", "implemented"].includes(stage) || (stage === "implemented" && !/^F-\d+$/.test(feature ?? ""))) {
  stop("사용법: node scripts/publish-api.mjs designed | implemented F-01", 2);
}

const git = (...args) => {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

const use = projectSetting(root, "API 허브");
if (use === "사용 안 함") stop("허브 게시 건너뜀: API 허브 사용 안 함 (docs/project.md)", 0);
if (use !== "사용") stop('[설정 오류] docs/project.md의 "- API 허브:"를 `사용` 또는 `사용 안 함`으로 정해야 함', 1);
const id = projectSetting(root, "허브 프로젝트 ID");
if (!id) stop('[설정 오류] docs/project.md의 "- 허브 프로젝트 ID:"가 비어 있음', 1);
const hub = git("config", "--type=path", "harness.apiHubPath");
if (!hub) stop("[설정 오류] 허브 경로가 없음. git config --global harness.apiHubPath <api-hub-with-claude 경로>", 1);
const command = join(hub, "src/publish.mjs");
if (!existsSync(command)) stop(`[설정 오류] 허브 경로가 잘못됨: ${command} 없음`, 1);
if (!hasSpec(root)) stop("게시 거부: docs/api/openapi.json 없음", 1);

if (stage === "implemented" && !projectSetting(root, "Mock 모드")?.startsWith("해당 없음")) {
  const file = join(root, "artifacts/work", feature, "MOCK-VERIFY.md");
  const last = existsSync(file) ? [...readFileSync(file, "utf8").matchAll(/^### 결론:[ \t]*(.*?)[ \t]*\r?$/gm)].at(-1)?.[1] : undefined;
  if (last !== "통과") stop(`게시 거부: ${feature} Mock 검증이 통과하지 않음 (마지막 결론: ${last ?? "없음"}). mock-verify 먼저 실행`, 1);
}

const { problems, spec, readme } = lintProject(root);
if (problems.length) stop(`${problems.join("\n")}\n게시 거부: 명세 작성 규칙 문제 ${problems.length}건`, 1);

// 허브가 켜기 버튼을 만들 수 있게 Mock 실행 방법을 함께 보냄. 검증 여부와 관계없이 설정이 있으면 보냄
const mockSetting = () => {
  const command = projectSetting(root, "Mock 실행 명령");
  if (!command || projectSetting(root, "Mock 모드")?.startsWith("해당 없음")) return undefined;
  const { env, invalid } = blockedConnections(root);
  if (invalid) stop(`[설정 오류] Mock 검증 때 막을 연결: ${invalid} (이름=값 형식)`, 1);
  return { command, portEnv: projectSetting(root, "포트 환경 변수") || undefined, socketPortEnv: projectSetting(root, "Socket.IO 포트 환경 변수") || undefined, env };
};

const input = { id, name: projectSetting(root, "이름") || id, path: root, stage, branch: git("branch", "--show-current"), commit: git("rev-parse", "--short", "HEAD"), openapi: spec, readme, mock: mockSetting() };
const res = spawnSync(process.execPath, [command], { input: JSON.stringify(input), encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
let result;
try {
  result = JSON.parse(res.stdout);
} catch {
  stop(`허브 게시 실패: ${(res.error?.message ?? res.stderr ?? "").trim().slice(0, 1000)}`, 1);
}
if (res.status !== 0) stop(`허브가 게시를 거부함: ${[result.error, ...(result.detail ?? [])].join("\n")}`, 1);
console.log(`허브 게시 완료: ${id} (${stage})${result.registered ? ", 허브에 새로 등록함" : ""}, 바뀐 API ${result.changed.length}건`);
if (result.mockPort) console.log(`허브에 Mock 모드 켜기 등록: 포트 ${result.mockPort}`);
for (const c of result.changed) console.log(`- ${c.id} ${c.kind}`);
