# Plan-Do-See 다이어리

계획(Plan), 실행(Do), 회고(See)를 서버 데이터베이스에서 잇는 다이어리입니다. SKT ALEPH 무료과제 06이며, 만들고 있는 중입니다.

로그인이 없어 링크를 아는 사람은 누구나 데이터를 볼 수 있습니다.

## 구성

- `public/`: 화면 (HTML, CSS, JavaScript)
- `api/index.js`, `lib/`: API (Node.js, Vercel Functions)
- 데이터베이스: Neon Postgres

## 데이터 구조

- `contracts/pds-schema-v2.json`: 테이블, 컬럼, 제약, 관계, 집계 정의
- `db/migrations/`: 테이블을 만드는 SQL. 배포할 때 새 파일만 적용하고, 실제 DB 구조가 위 파일과 다르면 배포를 멈춥니다.
- 계획을 고치면 `plan_revisions`에 새 판이 쌓이고, 최초 계획(1판)은 바뀌지 않습니다.

## 로컬에서 실행

1. `npm install`
2. `.env.example`을 `.env.local`로 복사하고 `TEST_DATABASE_URL`에 이 컴퓨터의 시험용 Postgres 주소를 넣습니다.
3. `npm run migrate:test`로 테이블을 만듭니다.
4. `npm run dev`를 실행하고 http://localhost:5506 을 엽니다.
5. 자동 검사는 `npm test`로 돌립니다. 검사용 DB를 따로 만들었다가 지웁니다.

로컬 서버와 자동 검사는 시험용 데이터베이스만 사용합니다.

## 내보내기와 백업

- 첫 화면의 「전체 데이터 내보내기」(`/api/export`)는 모든 테이블을 JSON 파일 하나로 줍니다. 수정 이력, 취소한 완료, 삭제 표시한 행도 들어 있습니다.
- `node tools/compare-export.mjs <전> <후> [계획 번호]`: 내보낸 파일이나 공개 주소 둘을 비교해 바뀐 값을 알려 줍니다.
- `node tools/restore-backup.mjs <파일>`: 이 컴퓨터의 임시 DB에 되살려 백업과 같은지 확인하고 지웁니다. `--to-empty`를 붙이면 `RESTORE_DATABASE_URL`의 빈 DB에 되살립니다. 비어 있지 않으면 거부합니다.
- `node tools/scan-secrets.mjs <공개 주소>`: 브라우저 코드, 배포된 파일, 네트워크 응답, Git 이력에서 비밀값을 찾습니다. 건수만 보여 줍니다.
