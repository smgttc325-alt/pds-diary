const MAX_BODY_BYTES = 20_000;

// An error whose message is safe and useful to show to the person using the app.
export class UserError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export function json(status, body, indent) {
  return new Response(JSON.stringify(body, null, indent), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

export async function readBody(request) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) {
    throw new UserError(415, 'JSON 형식으로 보내 주세요.');
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) throw new UserError(413, '내용이 너무 깁니다.');
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new UserError(400, '요청 내용을 읽을 수 없습니다.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new UserError(400, '요청 내용을 읽을 수 없습니다.');
  }
  return body;
}
