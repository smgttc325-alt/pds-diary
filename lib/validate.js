import { UserError } from './http.js';

export function text(body, field, label, max) {
  const value = typeof body[field] === 'string' ? body[field].trim() : '';
  if (!value) throw new UserError(400, `${label}: 내용을 적어 주세요.`, field);
  if ([...value].length > max) throw new UserError(400, `${label}: ${max}자까지 적을 수 있습니다.`, field);
  if (value.includes('\0')) throw new UserError(400, `${label}: 쓸 수 없는 글자가 있습니다.`, field);
  return value;
}

export function date(body, field, label) {
  const value = body[field];
  const match = typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value);
  // A date like 02-30 rolls over to another day, so compare after parsing.
  const parsed = match ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new UserError(400, `${label}: 올바른 날짜를 골라 주세요.`, field);
  }
  return value;
}

export function integer(body, field, label, min, max) {
  const value = body[field];
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new UserError(400, `${label}: ${min}부터 ${max}까지의 정수로 넣어 주세요.`, field);
  }
  return value;
}

export function priority(body) {
  if (![1, 2, 3].includes(body.priority)) throw new UserError(400, '우선순위: 하나를 골라 주세요.', 'priority');
  return body.priority;
}

export function idempotencyKey(body) {
  const value = body.idempotency_key;
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new UserError(400, '화면을 새로고침한 뒤 다시 저장해 주세요.');
  }
  return value.toLowerCase();
}
