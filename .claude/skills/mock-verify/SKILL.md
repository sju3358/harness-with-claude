---
name: mock-verify
description: 서버를 Mock 모드(MOCK_MODE=true)로 켜서 DB와 외부 연결 없이 모든 API가 명세(docs/api/openapi.json)대로 응답하는지 검증하고 MOCK-VERIFY.md에 기록한다. api-verify 다음 단계이며 "Mock 검증", "mock 모드 확인" 요청에 쓴다.
---

# Mock 모드 검증

규약은 `docs/rules/mock-mode.md`다. 통과하지 않으면 feature를 `완료`로 쓸 수 없고 허브에 `implemented`로 게시할 수 없다.

## 1. 전제

- `docs/project.md`의 `Mock 모드`가 `해당 없음`이면 이유를 확인하고 건너뛴다. API가 있는데 `해당 없음`이면 사용자에게 알린다.
- `docs/api/openapi.json`이 없으면(이전 형식) 실행할 수 없다. `docs/rules/api-spec.md` "이전 형식 프로젝트"대로 미검증으로 남기고 보고한다.
- `HANDOFF.md` "진행 위치"에 `mock-verify 회차 N 실행 중`을 먼저 적는다.

## 2. 실행

- `node scripts/check-mock.mjs`를 실행한다. `artifacts/work/F-##/MOCK-VERIFY.md`가 없으면 `_template`에서 복사하고, 회차마다 출력 원문을 붙인다.
- Mock 모드는 프로젝트 전체에 적용되므로 이번 feature만이 아니라 모든 API를 검사한다.
- 스크립트가 보지 못하는 항목을 직접 확인하고 `직접 확인` 표에 방법과 결과를 적는다.
  - 등록·수정·제어 뒤 조회에 결과가 반영되는지, 재시작하면 처음 상태로 돌아가는지
  - 잘못된 요청에 실제 코드와 같은 검증 에러가 나는지
  - 운영 프로필에서 `MOCK_MODE=true`면 기동을 거부하는지
  - 서버 로그에 DB·메시지 큐·외부 API 연결 시도가 없는지
  - `직접 확인 필요`로 나온 API와 Socket.IO 이벤트. 이벤트는 `clientVersion`에 맞는 클라이언트로 연결해 모두 주고받고 `schema`와 비교
- 직접 켠 서버는 확인이 끝나면 종료한다. 다른 프로세스는 종료하지 않는다.

## 3. 결과 처리

- 코드가 규약·명세와 다르면 `HANDOFF.md` "구현 수정 요청"에 적고 `implement` 3단계로 고친 뒤 다시 실행한다. 명세를 응답에 맞춰 고치지 않는다.
- 명세가 틀렸으면 `prd-change`로 처리한다(사용자 결정).
- 스크립트가 `문제 없음`이고 직접 확인에 실패와 `확인 못함`이 없을 때만 회차 끝에 `### 결론: 통과`를 쓴다. 아니면 `### 결론: 수정 필요`다. `publish-api.mjs`가 마지막 결론 줄을 읽으므로 형식을 바꾸지 않는다.
- 통과하면 `HANDOFF.md` 다음 행동을 `test-write`로 갱신하고 같은 세션에서 이어 간다. 이후 소스가 바뀌면 커밋 전에 다시 실행한다.
