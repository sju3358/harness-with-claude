---
name: api-design
description: PRD(기능 명세·공통 사항)를 바탕으로 프론트엔드에 전달할 API 명세(docs/api/openapi.json, OpenAPI 3.1)와 안내 문서(docs/api/README.md)를 설계하거나 수정한다. "API 문서 작성", "API 설계", "API 수정", "프론트 전달용 문서" 요청에 쓴다.
---

# API 명세 설계·수정

작성 규칙의 원본은 `docs/rules/api-spec.md`다. 먼저 읽는다. 명세는 PRD와 함께 승인 대상이다. 승인된 뒤 고치는 경우는 `prd-change` 흐름으로 진행하고, 그 안에서 이 스킬의 3·4단계를 따른다.

## 0. 준비

- `docs/prd/00-overview.md`, `docs/prd/02-common.md`, `docs/prd/features/F-##.md`, 기존 `docs/api/`를 읽는다.
- 작업 브랜치가 `feat|fix/ITD-####`인지 확인한다. 아니면 `work-start`부터.
- `openapi.json`이 없으면 `docs/api/openapi.template.json`을 복사해 시작한다. 이전 형식(md)의 엔드포인트가 있으면 **전부** 옮기고 README에서 엔드포인트 상세를 지우는 것까지 이번 작업에 포함한다고 사용자에게 알린다. 옮기기 전후의 API ID·메서드·경로 목록이 같은지 대조한다.
- 기존 프로젝트면 컨트롤러 코드와 `node scripts/check-api.mjs` 출력으로 문서와 코드의 차이를 먼저 파악한다. 기존 동작을 문서화할 때는 코드를 근거로 쓰고, 바꾸는 것은 PRD 근거가 있을 때만 바꾼다.

## 1. 공통 규약

- `02-common.md`의 규약(응답 포맷, 에러 코드, 인증, 페이지네이션, 형식)을 `components`의 공통 스키마·파라미터·응답·보안 정의로 만든다. README 1절에는 프론트가 쓰는 방법을 적는다. 값은 세 곳이 같아야 한다.
- 비어 있는 규약(날짜 형식, null 처리 등)이 있으면 사용자에게 묻는다. 정해지지 않은 채로 API를 쓰지 않는다.

## 2. API

- feature 명세 API 표의 API마다 `paths`에 작성한다. feature 명세 API 표가 API ↔ feature ↔ REQ 연결의 원본이다. 명세에는 REQ·feature를 적지 않고, feature 명세에는 필드 상세를 적지 않는다.
- 프론트가 "이 필드가 없을 수도 있나?"를 물을 필요가 없어야 한다. 정상 예시와 발생 가능한 에러 예시를 모두 넣는다. 이 정의가 `mock-verify`의 기준이 된다.
- PRD에 없는 필드·API를 임의로 추가하지 않는다. 필요하면 사용자에게 제안하고, 받아들여지면 PRD에도 반영한다.
- Socket.IO 이벤트는 `openapi.json`의 `x-socket-io`에 적는다(`docs/rules/api-spec.md` "Socket.IO"). README에 이벤트 상세가 남아 있으면 옮기고 지운다. PRD나 코드에 Socket.IO가 있는데 `x-socket-io`가 없으면 누락이다.

## 3. 수정일 때

- 바꾸는 API나 이벤트의 `x-api-status`를 `변경`으로, 없애는 것은 `폐기 예정` 또는 `폐기`로 바꾼다. 명세에서 지우지 않는다.
- README "변경 이력"에 버전, 일자, API·이벤트 ID, 바꾸기 전 → 후, 프론트 영향(`없음`·`추가 대응`·`수정 필요`)을 적는다. 변경 근거(REQ, 요청 번호)는 PRD 변경 이력에 적는다.
- README의 `- 버전:`과 `info.version`을 함께 올린다.

## 4. 마무리

- `node scripts/check-openapi.mjs`가 `문제 없음`이어야 한다. 규칙을 피하려고 의미 없는 설명이나 예시를 넣지 않는다.
- `sh scripts/check-trace.sh prd`로 API ID ↔ feature 명세 연결 누락을 고친다.
- 기존 프로젝트면 `node scripts/check-api.mjs`를 다시 실행해 결과를 보고한다(새로 설계한 API가 `미구현`으로 나오는 것은 정상).
- 프론트 전달용 요약을 만든다: API·이벤트 수, 신규·변경·폐기 목록, `수정 필요` 항목.
- 다음 단계: `prd-verify`. 허브 게시는 `PRD 승인` 뒤에 한다(`api-publish`).
