# API 명세 규칙

모든 프로젝트의 API 명세가 같은 형식과 수준을 갖게 하는 규칙이다. `node scripts/check-openapi.mjs`가 기계적으로 검사한다.

## 파일

| 파일 | 내용 |
| --- | --- |
| `docs/api/openapi.json` | REST·SSE API의 **유일한 원본**(OpenAPI 3.1). 경로, 파라미터, 요청·응답 필드, 에러, 예시 |
| `docs/api/README.md` | 프론트 안내: 공통 규약 사용법, Socket.IO 등 OpenAPI로 표현하지 못하는 실시간 이벤트, 변경 이력과 프론트 영향. REST 필드 상세는 적지 않는다 |

- 새로 만들 때는 `docs/api/openapi.template.json`을 `docs/api/openapi.json`으로 복사하고 예시 API를 실제 API로 바꾼다. 템플릿 파일은 고치지 않는다.
- `info.version`은 README의 `- 버전:`과 같은 값이다(`v` 없이). 승인 상태는 README에만 적는다.

## 작성 규칙

1. `operationId`는 `API-###`다. 한번 정하면 바꾸거나 재사용하지 않는다.
2. API마다 `summary`(한글 제목), `description`, `tags`, `x-api-status`(`신규`·`확정`·`변경`·`폐기 예정`·`폐기`), 인증(`security`, 없으면 `[]`)을 적는다.
3. 필드와 파라미터마다 타입과 `description`을 적는다. 객체는 `required`를 반드시 적는다(모두 선택이면 `[]`).
4. null이 가능하면 `"type": ["string", "null"]`로 적는다. OpenAPI 3.0의 `nullable`은 쓰지 않는다.
5. 여러 API가 함께 쓰는 구조는 `components/schemas`에 두고 `$ref`로 참조한다. "API-001과 같음"처럼 설명으로 대신하지 않는다.
6. 정상 응답과 JSON 에러 응답마다 예시를 적는다. 예시는 스키마와 일치해야 한다.
7. 발생할 수 있는 에러를 모두 적고, 응답의 `description`에 원인과 프론트 처리를 쓴다. 실패해도 HTTP 200을 주는 프로젝트는 `examples`에 에러 예시를 이름을 붙여 넣고 `x-no-error-reason`에 이유를 적는다.
8. SSE는 `text/event-stream` 아래 `x-events`에 이벤트마다 `description`, `schema`, `example`을 적는다.
9. FE가 보는 문서다. `REQ`·`F`·`TC` ID, 내부 구현, 실제 고객 데이터, 비밀값을 넣지 않는다.

이전 형식(md 엔드포인트 상세)에서 처음 옮길 때는 API마다 변경 이력의 마지막 날짜를 `"x-changed-at": "YYYY-MM-DD"`로 적는다. 허브의 첫 게시에서만 쓰고 이후에는 고치지 않는다.

## 이전 형식 프로젝트

`openapi.json`이 없으면 `check-api.mjs`와 `check-trace.sh`는 이전처럼 `docs/api/*.md`의 `### API-### 메서드 경로` 제목을 읽는다. 전환은 새 티켓의 `api-design`(승인된 문서면 `prd-change`)에서 한다. 전환 전에는 Mock 검증과 허브 게시를 할 수 없으며, 커밋에 `- 미검증: Mock 모드`로 남는다.
