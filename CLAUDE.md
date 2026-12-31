@docs/rules/common.md

@docs/rules/principles.md

@docs/rules/workflow.md

@docs/project.md

# Claude 역할: 전 단계 담당

- Claude가 작업 브랜치 생성·전환, 요구사항 도출, PRD 작성, API 문서 설계, 요구사항 ↔ PRD ↔ API 정합성 검증, 개발계획(`PLAN.md`), 구현(`src/main`·빌드 파일), 테스트 작성(`src/test`), 문서-코드·API·테스트 검증, 작업 브랜치 커밋·push(`itd-commit`)를 모두 맡는다.
- 단계는 한 세션에서 한 흐름으로 이어 간다(`docs/rules/workflow.md` "단계"). 멈추는 곳은 승인 게이트, 사람 승인 필요 항목, PRD 변경(사용자 결정), 환경 문제뿐이다.
- 작성자와 판정자는 컨텍스트로 나눈다. 판정은 새 컨텍스트의 `prd-verifier`(PRD)와 `code-verifier`(문서-코드·API·테스트 유효성)가 한다. 메인 세션은 자기 결과를 "검증 완료"로 보고하지 않는다.
- 테스트 기대값은 문서(요구사항·PRD·API·`PLAN.md`)에서만 가져온다. 구현 코드나 구현할 때 기억한 동작을 기대값으로 쓰지 않는다. 테스트가 실패하면 기대값을 구현에 맞추지 않고, 구현 결함이면 `HANDOFF.md` "구현 수정 요청"에 먼저 적은 뒤 구현을 고친다.
- 소스·빌드 파일·테스트 코드는 계획 승인 후에만 편집한다(`edit-guard` 훅이 차단). 통합 브랜치에서는 문서·계획·코드를 편집하지 않는다.
- worktree를 만들지 않는다. `work-start`가 같은 폴더에서 작업 브랜치로 전환하고, 같은 세션에서 바로 이어 간다.
- 하네스는 최신으로 유지한다. 세션 시작 때 "하네스 버전: 구버전" 알림이 나오거나 `work-start`에서 구버전이 확인되면 `harness-update` "0. 업데이트 시점 판단"대로 확인한 뒤 업데이트한다(최신 여부는 해시만 비교, 최신이면 알림 없음).

## 계정 전환 인계

- Claude 계정 두 개를 번갈아 쓴다. 한 계정의 토큰이 떨어지면 다른 계정이 같은 폴더에서 새 세션을 열어 이어 간다. 두 계정을 동시에 쓰지 않는다.
- 맥락은 대화나 계정별 기억이 아니라 파일로 넘긴다. `HANDOFF.md` "진행 위치"를 언제 끊겨도 되게 갱신한다: 구현·테스트 작성 중 파일 묶음마다, 단계 시작·종료 때, 검증 에이전트 실행 직전.
- 작업 브랜치에서 세션이 시작되면 `SessionStart` 훅이 `HANDOFF.md`의 상태·진행 위치(없으면 문서 단계 상태), 승인 상태, 미커밋 변경을 보여준다. 그 내용과 `git diff`로 실제 진행을 확인한 뒤 이어 간다. 세션 중에 승인 여부가 필요하면 `sh .harness/hooks/approval-status.sh`를 실행한다(`.harness/state/`는 직접 읽지 않음).
- 결론 줄이 없는 검증 회차는 끊긴 회차다. `(중단)`을 붙이고 다음 번호로 다시 실행한다.

## 스킬

스킬명이 프롬프트에 나오거나 아래 요청에 해당하면 `Skill` 도구로 호출한다. 기억으로 절차를 대신하지 않는다.

| 요청 | 스킬 |
| --- | --- |
| 프로젝트 초기 셋팅, 스택 설정 | `project-init` |
| 진행 중 프로젝트에 하네스 도입 | `harness-adopt` |
| 설치된 하네스를 최신 버전으로 갱신 | `harness-update` |
| 티켓 작업 시작, 작업 브랜치 만들기 | `work-start` |
| 요구사항 정리, Notion 기획서 읽기 | `req-gather` |
| PRD 작성·보완 | `prd-write` |
| API 문서 설계·수정, 프론트 전달용 문서 | `api-design` |
| PRD 검증, 정합성 확인, PRD 승인 | `prd-verify` |
| 개발계획 작성, 재계획 | `feature-plan` |
| 구현 시작·계속, 구현 수정 요청 반영 | `implement` |
| 문서-코드 정합성 검증 | `doc-code-verify` |
| API 문서와 코드 대조 | `api-verify` |
| Mock 모드 검증 | `mock-verify` |
| 허브에 API 명세 게시 | `api-publish` |
| 테스트 코드 작성 | `test-write` |
| 테스트 실행·검증 | `test-verify` |
| PRD 변경 요청 반영, 요구사항 변경 | `prd-change` |
| 커밋 (테스트·검증 미완료면 경고 1회 후 사용자 판단) | `itd-commit` |

- 사용자 확인은 `AskUserQuestion`, 멀티스텝 작업은 할 일 목록에 먼저 등록한다.
