---
name: api-publish
description: API 명세(docs/api/openapi.json, README.md)를 api-hub-with-claude 허브에 게시한다. PRD 승인 직후(designed)와 구현 커밋 직후(implemented)에 실행한다. "허브에 게시", "API 명세 올려줘", "허브 업데이트" 요청에 쓴다.
---

# 허브에 API 명세 게시

프론트엔드는 허브에 게시된 명세만 본다. 명세가 바뀌고 게시하지 않으면 프론트엔드는 이전 명세로 개발하게 된다.

| 시점 | 명령 | 조건 |
| --- | --- | --- |
| `PRD 승인` 기록 직후 | `node scripts/publish-api.mjs designed` | 명세 규칙 검사 통과 |
| 구현이 포함된 커밋 직후 | `node scripts/publish-api.mjs implemented F-##` | 위 조건 + `MOCK-VERIFY.md` 마지막 결론 `통과` |

- 이 feature에 API가 없으면 건너뛴다. 게시는 프로젝트 파일을 바꾸지 않으므로 커밋 뒤에 실행해도 작업 트리가 깨끗하다.
- 어느 허브로 보낼지는 게시할 때 묻지 않고 설정으로 정한다.
  - `docs/project.md`의 `API 허브`(`사용`·`사용 안 함`)와 `허브 프로젝트 ID`: `project-init`·`harness-adopt`·`harness-update`에서 사용자에게 확인받은 값
  - 허브 경로: `git config harness.apiHubPath`. PC마다 다르므로 프로젝트 파일에 적지 않는다
- 허브의 `projects.local.json` 등록과 명세 저장은 허브 경로의 `src/publish.mjs`가 한다. 허브 파일을 직접 고치지 않는다. 허브 서버가 꺼져 있어도 게시된다.
- Mock 실행 명령이 있으면 두 단계 모두에서 허브에 Mock 모드 켜기 설정이 등록된다. 포트는 허브가 정한다. 실제 DB나 장비에 연결되는 API 모드는 등록하지 않으며, 필요하면 사용자가 허브에 직접 추가한다.
- 출력 원문을 보고한다.
  - `허브 게시 완료`: 바뀐 API 목록과 새로 등록됐는지를 함께 전한다.
  - `허브 게시 건너뜀`: `사용 안 함`으로 정한 프로젝트다.
  - `[설정 오류]`: 값을 추측하지 않고 `AskUserQuestion`으로 물어 아래 "설정"대로 채운 뒤 다시 실행한다.
  - `게시 거부`·`허브가 게시를 거부함`: 원인을 고친 뒤 다시 게시한다. 검사를 우회하지 않는다.
- 게시에 실패해도 커밋을 되돌리지 않는다. 게시되지 않았다는 사실과 다시 실행할 명령을 반드시 알린다.

## 설정

1. 허브를 쓰는지 묻는다. 안 쓰면 `API 허브: 사용 안 함`으로 적고 끝낸다.
2. `git config harness.apiHubPath`가 비어 있으면 `api-hub-with-claude` 폴더의 경로를 묻는다. 그 폴더에 `src/publish.mjs`가 있는지 확인한 뒤 저장한다. PC에 한 번만 하면 다른 프로젝트에도 적용된다.

   ```bash
   git config --global harness.apiHubPath <절대 경로>
   ```

3. 프로젝트 ID는 저장소 폴더 이름을 영문 소문자·숫자·`-`로 바꾼 값을 제안하고 확인받는다.

커밋 뒤에 `docs/project.md`를 고치면 작업 트리가 다시 바뀐다. 이때는 값을 고친 사실을 알리고 다음 커밋에 넣는다.
