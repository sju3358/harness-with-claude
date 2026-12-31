// docs/api/openapi.json을 읽고 검사하는 공통 함수. 외부 라이브러리 없이 동작
// check-openapi.mjs, check-api.mjs, check-mock.mjs, publish-api.mjs가 함께 사용
import { execSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SPEC_PATH = "docs/api/openapi.json";
export const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];
export const API_STATUS = ["신규", "확정", "변경", "폐기 예정", "폐기"];

export const repoRoot = () => {
  try {
    return execSync("git rev-parse --show-toplevel", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return process.cwd();
  }
};

// 다른 스크립트가 import한 것이 아니라 직접 실행됐는지
export const isMain = (url) => {
  if (!process.argv[1]) return false;
  const norm = (p) => (process.platform === "win32" ? realpathSync(p).toLowerCase() : realpathSync(p));
  return norm(process.argv[1]) === norm(fileURLToPath(url));
};

export const hasSpec = (root) => existsSync(join(root, SPEC_PATH));

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// JSON.parse는 같은 키가 두 번 나오면 앞의 값을 조용히 버리므로 따로 찾는다
export const duplicateKeys = (text) => {
  const found = [];
  const stack = [];
  const re = /"(?:[^"\\]|\\.)*"|[{}[\],:]/g;
  for (const m of text.matchAll(re)) {
    const t = m[0];
    const top = stack.at(-1);
    if (t === "{") stack.push({ keys: new Set(), expectKey: true });
    else if (t === "[") stack.push({ keys: null });
    else if (t === "}" || t === "]") stack.pop();
    else if (t === "," && top?.keys) top.expectKey = true;
    else if (t[0] === '"' && top?.expectKey) {
      const key = JSON.parse(t);
      if (top.keys.has(key)) found.push(`"${key}" (${text.slice(0, m.index).split("\n").length}번째 줄)`);
      top.keys.add(key);
      top.expectKey = false;
    }
  }
  return found;
};

export const loadSpec = (root) => {
  const text = readFileSync(join(root, SPEC_PATH), "utf8").replace(/^\uFEFF/, "");
  return { text, spec: JSON.parse(text) };
};

export const resolveRef = (spec, node) => {
  const seen = new Set();
  let cur = node;
  while (isObject(cur) && typeof cur.$ref === "string") {
    if (!cur.$ref.startsWith("#/") || seen.has(cur.$ref)) return undefined;
    seen.add(cur.$ref);
    cur = cur.$ref
      .slice(2)
      .split("/")
      .reduce((o, k) => (o === undefined || o === null ? undefined : o[k.replace(/~1/g, "/").replace(/~0/g, "~")]), spec);
  }
  return cur;
};

export const operations = (spec) =>
  Object.entries(spec.paths ?? {}).flatMap(([path, item]) =>
    HTTP_METHODS.filter((m) => isObject(item?.[m])).map((m) => {
      const op = item[m];
      const params = new Map();
      for (const p of [...(item.parameters ?? []), ...(op.parameters ?? [])]) {
        const r = resolveRef(spec, p);
        if (r) params.set(`${r.in}:${r.name}`, r);
      }
      return { id: op.operationId, method: m.toUpperCase(), path, op, status: op["x-api-status"], params: [...params.values()] };
    }),
  );

// Socket.IO 이벤트 목록. OpenAPI에 표준 표기가 없어 최상위 확장 항목 x-socket-io에 적는다
export const socketEvents = (spec) => {
  const events = spec["x-socket-io"]?.events;
  return Array.isArray(events) ? events.filter(isObject) : [];
};

// media type 객체의 예시를 [이름, 값] 목록으로. 이름 없는 example은 "default"
export const examplesOf = (spec, media) => {
  if (!media) return [];
  const out = [];
  if (media.example !== undefined) out.push(["default", media.example]);
  for (const [name, ex] of Object.entries(media.examples ?? {})) {
    const r = resolveRef(spec, ex);
    if (r && r.value !== undefined) out.push([name, r.value]);
  }
  return out;
};

const typeOf = (v) => {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
};

const FORMATS = {
  "date-time": (v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.test(v),
  date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  uuid: (v) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),
};

// allOf·oneOf·anyOf까지 합친 속성 이름. 정의에 없는 필드를 찾는 데 사용. 임의 키를 허용하면 null
const knownProperties = (spec, schema) => {
  const s = resolveRef(spec, schema);
  if (!isObject(s)) return null;
  if (s.additionalProperties === true || isObject(s.additionalProperties)) return null;
  const names = new Set(Object.keys(s.properties ?? {}));
  let defined = s.properties !== undefined;
  for (const sub of [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])]) {
    const r = resolveRef(spec, sub);
    if (r?.type === "null") continue;
    const inner = knownProperties(spec, sub);
    if (inner === null) return null;
    defined = true;
    inner.forEach((n) => names.add(n));
  }
  return defined ? names : null;
};

// 값이 스키마에 맞는지 검사해 오류 문장 목록 반환. 명세에서 쓰는 JSON Schema 범위만 지원
export const validate = (spec, schema, value, at = "$", inComposite = false) => {
  const s = resolveRef(spec, schema);
  if (s === undefined) return [`${at}: 스키마 참조를 찾을 수 없음`];
  if (s === true || !isObject(s)) return [];
  const errors = [];
  const type = typeOf(value);
  if (s.type !== undefined) {
    const types = [s.type].flat();
    if (!types.includes(type) && !(type === "integer" && types.includes("number"))) {
      return [`${at}: 타입이 ${types.join("|")}이어야 하는데 ${type}`];
    }
  }
  if (s.enum && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) errors.push(`${at}: enum에 없는 값 ${JSON.stringify(value)}`);
  if (s.const !== undefined && JSON.stringify(s.const) !== JSON.stringify(value)) errors.push(`${at}: ${JSON.stringify(s.const)}이어야 함`);
  if (type === "string") {
    if (s.minLength !== undefined && [...value].length < s.minLength) errors.push(`${at}: ${s.minLength}자 이상이어야 함`);
    if (s.maxLength !== undefined && [...value].length > s.maxLength) errors.push(`${at}: ${s.maxLength}자 이하여야 함`);
    if (s.pattern && !new RegExp(s.pattern, "u").test(value)) errors.push(`${at}: 형식(${s.pattern})에 맞지 않음`);
    if (FORMATS[s.format] && !FORMATS[s.format](value)) errors.push(`${at}: ${s.format} 형식이 아님 ${JSON.stringify(value)}`);
  }
  if (type === "integer" || type === "number") {
    if (s.minimum !== undefined && value < s.minimum) errors.push(`${at}: ${s.minimum} 이상이어야 함`);
    if (s.maximum !== undefined && value > s.maximum) errors.push(`${at}: ${s.maximum} 이하여야 함`);
    if (s.exclusiveMinimum !== undefined && value <= s.exclusiveMinimum) errors.push(`${at}: ${s.exclusiveMinimum}보다 커야 함`);
    if (s.exclusiveMaximum !== undefined && value >= s.exclusiveMaximum) errors.push(`${at}: ${s.exclusiveMaximum}보다 작아야 함`);
  }
  if (type === "array") {
    if (s.minItems !== undefined && value.length < s.minItems) errors.push(`${at}: 항목이 ${s.minItems}개 이상이어야 함`);
    if (s.maxItems !== undefined && value.length > s.maxItems) errors.push(`${at}: 항목이 ${s.maxItems}개 이하여야 함`);
    if (s.items) value.forEach((v, i) => errors.push(...validate(spec, s.items, v, `${at}[${i}]`)));
  }
  if (type === "object") {
    for (const name of s.required ?? []) if (!Object.hasOwn(value, name)) errors.push(`${at}.${name}: 필수 필드 없음`);
    for (const [name, sub] of Object.entries(s.properties ?? {})) {
      if (Object.hasOwn(value, name)) errors.push(...validate(spec, sub, value[name], `${at}.${name}`));
    }
    if (isObject(s.additionalProperties)) {
      for (const name of Object.keys(value)) {
        if (!Object.hasOwn(s.properties ?? {}, name)) errors.push(...validate(spec, s.additionalProperties, value[name], `${at}.${name}`));
      }
    }
    // 합성 스키마의 일부만 볼 때는 나머지 부분의 필드를 알 수 없으므로 가장 바깥에서만 검사
    const known = inComposite ? null : knownProperties(spec, s);
    if (known) for (const name of Object.keys(value)) if (!known.has(name)) errors.push(`${at}.${name}: 명세에 없는 필드`);
  }
  for (const sub of s.allOf ?? []) errors.push(...validate(spec, sub, value, at, true));
  for (const key of ["oneOf", "anyOf"]) {
    if (!s[key]) continue;
    const results = s[key].map((sub) => validate(spec, sub, value, at, inComposite || s.properties !== undefined || s.allOf !== undefined));
    const ok = results.filter((r) => !r.length).length;
    if (!ok) errors.push(`${at}: ${key} 중 맞는 스키마가 없음 (${results.map((r) => r[0]).join(" / ")})`);
    else if (key === "oneOf" && ok > 1) errors.push(`${at}: oneOf 중 ${ok}개에 동시에 맞음`);
  }
  return errors;
};

// "Mock 검증 때 막을 연결"(이름=값, 쉼표 구분). DB 등에 실수로 연결하면 실패하도록 덮어쓸 환경 변수
export const blockedConnections = (root) => {
  const env = {};
  for (const pair of (projectSetting(root, "Mock 검증 때 막을 연결") ?? "").split(/\s*,\s*/).filter(Boolean)) {
    const i = pair.indexOf("=");
    if (i < 1) return { env, invalid: pair };
    env[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return { env };
};

// docs/project.md의 "- 이름: 값" 줄. 값이 비었거나 괄호 안내문이면 빈 문자열, 줄이 없으면 undefined
export const projectSetting = (root, name) => {
  const file = join(root, "docs/project.md");
  if (!existsSync(file)) return undefined;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = readFileSync(file, "utf8").match(new RegExp(`^- ${escaped}:[ \\t]*(.*?)[ \\t]*\\r?$`, "m"));
  if (!m) return undefined;
  return /^\(.*\)$/.test(m[1]) ? "" : m[1].replace(/^`(.*)`$/, "$1");
};
