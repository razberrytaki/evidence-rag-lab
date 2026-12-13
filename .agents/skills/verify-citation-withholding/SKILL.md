---
name: verify-citation-withholding
description: EvidenceRAG Lab의 POST /query에서 선택된 인용은 통과하고 선택되지 않은 인용은 응답을 보류하는지 재현하고 CI 증거를 확인한다.
---

# 인용 보류 검증

저장소 루트에서 Node.js 22와 pnpm 10.28.0을 사용한다.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @evidencerag/api exec vitest run test/query.citation-validation.test.ts --reporter=verbose
```

두 케이스 모두 실제 `POST /query`에 같은 질문을 보내고 결정적인 모델 응답을 받는다. PostgreSQL 쿼리와 공급자 HTTP 전송을 테스트 안에서 대체하므로 DB, 외부 모델 호출, 실제 API 키가 필요 없다.

- `returns the answer with a selected citation`은 HTTP 201, `generation.status = "answered"`, 답변과 선택된 인용 ID를 확인한다.
- `withholds the answer with an unselected citation`은 HTTP 201과 `generation.status = "rejected"`, `reason = "citation_validation_failed"`를 확인한다. 모델의 답변과 주장 목록은 응답의 `generation`과 `trace.generation`에서 빠진다.
- 두 케이스 모두 모델 호출과 동일한 `trace.selectedChunkIds`를 확인한다. 미선택 청크는 검색 후보였지만 오래된 출처로 제외된다. 모델 응답은 인용 ID만 바꾼다.

검증 범위는 인용의 문서 ID와 청크 ID가 선택된 컨텍스트에서 일치하는지까지다. 인용문이 주장의 의미를 뒷받침하는지 평가하려면 별도의 검증이 필요하다.

PR의 `CI / test`에서 `pnpm test` 단계의 API 로그에 `test/query.citation-validation.test.ts (2 tests)`가 있고 단계가 통과했는지 확인한다. PR에 표시된 head SHA와 확인한 검사 결과를 함께 기록한다. 로컬 테스트 결과와 GitHub Actions 결과는 각각 기록한다.
