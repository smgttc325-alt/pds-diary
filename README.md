# Plan-Do-See 다이어리

계획(Plan), 실행(Do), 회고(See)를 서버 데이터베이스에서 잇는 다이어리입니다. SKT ALEPH 무료과제 06이며, 만들고 있는 중입니다.

로그인이 없어 링크를 아는 사람은 누구나 데이터를 볼 수 있습니다.

## 구성

- `public/`: 화면 (HTML, CSS, JavaScript)
- `api/index.js`, `lib/`: API (Node.js, Vercel Functions)
- 데이터베이스: Neon Postgres

## 로컬에서 실행

1. `npm install`
2. `.env.example`을 `.env.local`로 복사하고 `TEST_DATABASE_URL`에 시험용 Postgres 주소를 넣습니다.
3. `npm run dev`를 실행하고 http://localhost:5506 을 엽니다.

로컬 서버는 시험용 데이터베이스만 사용합니다.
