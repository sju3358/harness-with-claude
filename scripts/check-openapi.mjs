// API 명세(docs/api/openapi.json)가 작성 규칙(docs/rules/api-spec.md)을 지키는지 검사
// OpenAPI 문법만으로는 설명·예시·에러 응답이 빠져도 유효하므로, 모든 프로젝트의 명세가 같은 수준이 되도록 누락을 실패로 처리
//
// 사용법: node scripts/check-openapi.mjs
// 문제가 하나라도 있으면 exit 1
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { API_STATUS, HTTP_METHODS, SPEC_PATH, duplicateKeys, examplesOf, hasSpec, isMain, loadSpec, operations, repoRoot, resolveRef, socketEvents, validate } from "./lib/openapi.mjs";

const blank = (v) => typeof v !== "string" || !v.trim();
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export const lintSpec = (spec, text, readme) => {
  const problems = [];
  const report = (kind, msg) => problems.push(`[${kind}] ${msg}`);

  for (const key of duplicateKeys(text)) report("키 중복", key);
  if (!/^3\.1\.\d+$/.test(spec.openapi ?? "")) report("버전", `openapi는 3.1.x여야 함 (현재 ${spec.openapi})`);
  if (blank(spec.info?.title)) report("누락", "info.title");
  if (blank(spec.info?.version)) report("누락", "info.version");
  const docVersion = readme?.match(/^- 버전:[ \t]*v?(\S+)/m)?.[1];
  if (docVersion && spec.info?.version !== docVersion) report("버전", `info.version(${spec.info?.version})과 docs/api/README.md 버전(${docVersion})이 다름`);

  // 참조, 3.0 문법, 내부 추적 ID는 문서 전체에서 확인. 예시 데이터 안은 제외
  const walk = (node, at) => {
    if (typeof node === "string") {
      if (/\b(REQ|TC)-[F\d]|\bF-\d{2}\b/.test(node)) report("내부 표기", `${at}: ${node.slice(0, 60)}`);
      return;
    }
    if (Array.isArray(node)) return node.forEach((v, i) => walk(v, `${at}[${i}]`));
    if (!isObject(node)) return;
    if (typeof node.$ref === "string" && resolveRef(spec, node) === undefined) report("참조 오류", `${at}: ${node.$ref}`);
    if (typeof node.nullable === "boolean") report("문법", `${at}: nullable 대신 type에 "null"을 넣음`);
    for (const [k, v] of Object.entries(node)) if (!["example", "examples", "enum", "const", "default"].includes(k)) walk(v, `${at}.${k}`);
  };
  walk(spec, "$");

  const seen = new Set();
  const checkSchema = (schema, at) => {
    if (!isObject(schema)) return report("스키마", `${at}: 스키마 없음`);
    if (schema.$ref) {
      if (seen.has(schema.$ref)) return;
      seen.add(schema.$ref);
      const target = resolveRef(spec, schema);
      if (target) checkSchema(target, schema.$ref.split("/").at(-1));
      return;
    }
    const parts = ["allOf", "oneOf", "anyOf"].flatMap((k) => (schema[k] ?? []).map((s, i) => [s, `${at}.${k}[${i}]`]));
    if (schema.type === undefined && !parts.length && !schema.enum && schema.const === undefined) report("타입 누락", at);
    for (const [s, where] of parts) checkSchema(s, where);
    if (isObject(schema.properties)) {
      if (!Array.isArray(schema.required)) report("필수 여부 누락", `${at}: required 배열이 없음 (모두 선택이면 [])`);
      for (const name of schema.required ?? []) if (!Object.hasOwn(schema.properties, name)) report("필수 오류", `${at}.${name}: properties에 없음`);
      for (const [name, prop] of Object.entries(schema.properties)) {
        if (blank(prop?.description) && blank(resolveRef(spec, prop)?.description)) report("설명 누락", `${at}.${name}`);
        checkSchema(prop, `${at}.${name}`);
      }
    }
    if ([schema.type].flat().includes("array")) checkSchema(schema.items, `${at}[]`);
    if (isObject(schema.additionalProperties)) checkSchema(schema.additionalProperties, `${at}.*`);
  };

  const checkMedia = (media, at) => {
    checkSchema(media?.schema, at);
    const examples = examplesOf(spec, media);
    if (!examples.length) report("예시 누락", at);
    if (!media?.schema) return;
    for (const [name, value] of examples) for (const e of validate(spec, media.schema, value)) report("예시 불일치", `${at} (${name}) ${e}`);
  };
  const isJson = (type) => /[/+]json\b/.test(type);

  const ops = operations(spec);
  const ids = new Map();
  for (const { id, method, path, op, params } of ops) {
    const at = `${id ?? "ID 없음"} ${method} ${path}`;
    if (!/^API-\d{3,}$/.test(id ?? "")) report("ID 오류", `${at}: operationId는 API-### 형식`);
    else if (ids.has(id)) report("ID 중복", `${at}, ${ids.get(id)}`);
    ids.set(id, `${method} ${path}`);
    if (blank(op.summary)) report("누락", `${at}: summary`);
    if (blank(op.description)) report("누락", `${at}: description`);
    if (!op.tags?.length) report("누락", `${at}: tags`);
    if (!API_STATUS.includes(op["x-api-status"])) report("API 상태", `${at}: x-api-status는 ${API_STATUS.join("·")} 중 하나`);
    if (op.security === undefined && spec.security === undefined) report("인증 누락", `${at}: security (인증이 없으면 [])`);

    const declared = new Set(params.filter((p) => p.in === "path").map((p) => p.name));
    const used = new Set([...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]));
    for (const n of used) if (!declared.has(n)) report("경로 변수", `${at}: ${n} 정의 없음`);
    for (const n of declared) if (!used.has(n)) report("경로 변수", `${at}: ${n}이 경로에 없음`);
    for (const p of params) {
      const where = `${at} ${p.in}.${p.name}`;
      if (blank(p.description)) report("설명 누락", where);
      if (p.in === "path" && p.required !== true) report("경로 변수", `${where}: required는 true`);
      checkSchema(p.schema, where);
      const ex = p.example ?? examplesOf(spec, p)[0]?.[1];
      if (ex === undefined) {
        if (p.required) report("예시 누락", `${where}: 필수 파라미터`);
      } else for (const e of validate(spec, p.schema, ex)) report("예시 불일치", `${where} ${e}`);
    }

    const body = resolveRef(spec, op.requestBody);
    if (body) {
      const media = Object.entries(body.content ?? {});
      if (!media.length) report("누락", `${at}: requestBody.content`);
      for (const [type, m] of media) {
        if (isJson(type)) checkMedia(m, `${at} 요청 ${type}`);
        else checkSchema(m?.schema, `${at} 요청 ${type}`);
      }
    }

    const codes = Object.keys(op.responses ?? {});
    if (!codes.some((c) => /^2/.test(c))) report("응답 누락", `${at}: 정상 응답(2xx)`);
    if (!codes.some((c) => /^[45]/.test(c)) && blank(op["x-no-error-reason"])) {
      report("응답 누락", `${at}: 에러 응답(4xx·5xx). HTTP 상태로 에러를 구분하지 않으면 x-no-error-reason에 이유를 적음`);
    }
    for (const code of codes) {
      const res = resolveRef(spec, op.responses[code]);
      const where = `${at} ${code}`;
      if (blank(res?.description)) report("설명 누락", where);
      for (const [type, m] of Object.entries(res?.content ?? {})) {
        if (isJson(type)) checkMedia(m, `${where} ${type}`);
        if (type === "text/event-stream") {
          const events = Object.entries(m["x-events"] ?? {});
          if (!events.length) report("이벤트 누락", `${where}: x-events`);
          for (const [name, ev] of events) {
            if (blank(ev?.description)) report("설명 누락", `${where} 이벤트 ${name}`);
            checkMedia(ev, `${where} 이벤트 ${name}`);
          }
        }
      }
    }
  }
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    if (!HTTP_METHODS.some((m) => item?.[m])) report("빈 경로", path);
  }

  const socket = spec["x-socket-io"];
  const events = socketEvents(spec);
  if (socket !== undefined) {
    if (blank(socket?.clientVersion)) report("누락", "x-socket-io.clientVersion");
    if (blank(socket?.description)) report("누락", "x-socket-io.description");
    if (!events.length || events.length !== socket.events.length) report("이벤트 누락", "x-socket-io.events는 이벤트 객체가 1개 이상인 배열");
  }
  const eventIds = new Set();
  const eventNames = new Set();
  for (const ev of events) {
    const at = `${ev.id ?? "ID 없음"} ${ev.name ?? "이름 없음"}`;
    if (!/^EVT-\d{3,}$/.test(ev.id ?? "")) report("ID 오류", `${at}: id는 EVT-### 형식`);
    else if (eventIds.has(ev.id)) report("ID 중복", at);
    eventIds.add(ev.id);
    for (const k of ["name", "summary", "description"]) if (blank(ev[k])) report("누락", `${at}: ${k}`);
    if (!["server-to-client", "client-to-server"].includes(ev.direction)) report("이벤트 방향", `${at}: direction은 server-to-client 또는 client-to-server`);
    const key = `${ev.namespace ?? "/"} ${ev.direction} ${ev.name}`;
    if (eventNames.has(key)) report("이벤트 중복", `${at}: 같은 namespace·방향·이름`);
    eventNames.add(key);
    if (!API_STATUS.includes(ev["x-api-status"])) report("API 상태", `${at}: x-api-status는 ${API_STATUS.join("·")} 중 하나`);
    checkMedia(ev, at);
    if (ev.ack !== undefined) {
      if (blank(ev.ack?.description)) report("설명 누락", `${at} ack`);
      checkMedia(ev.ack, `${at} ack`);
    }
  }
  return { problems, count: ops.length, eventCount: events.length };
};

export const lintProject = (root) => {
  if (!hasSpec(root)) return { problems: [`[명세 없음] ${SPEC_PATH}`], count: 0 };
  const readmeFile = join(root, "docs/api/README.md");
  const readme = existsSync(readmeFile) ? readFileSync(readmeFile, "utf8") : "";
  let loaded;
  try {
    loaded = loadSpec(root);
  } catch (e) {
    return { problems: [`[JSON 오류] ${SPEC_PATH}: ${e.message}`], count: 0 };
  }
  if (!isObject(loaded.spec)) return { problems: [`[JSON 오류] ${SPEC_PATH}: 최상위가 객체가 아님`], count: 0 };
  return { ...lintSpec(loaded.spec, loaded.text, readme), ...loaded, readme };
};

if (isMain(import.meta.url)) {
  const { problems, count, eventCount = 0 } = lintProject(repoRoot());
  for (const p of problems) console.log(p);
  console.log(`API ${count}건${eventCount ? `, Socket.IO 이벤트 ${eventCount}건` : ""}`);
  console.log(problems.length ? `문제 ${problems.length}건` : "문제 없음");
  process.exit(problems.length ? 1 : 0);
}
