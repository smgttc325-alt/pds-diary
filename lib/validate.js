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

export function tags(body) {
  const list = body.tags;
  if (!Array.isArray(list)) throw new UserError(400, '태그: 목록으로 보내 주세요.', 'tags');
  const cleaned = list.map((tag) => text({ tags: tag }, 'tags', '태그', 30));
  // The form separates tags with commas, so a tag cannot contain one.
  if (cleaned.some((tag) => tag.includes(','))) throw new UserError(400, '태그: 쉼표는 쓸 수 없습니다.', 'tags');
  const unique = [...new Set(cleaned)];
  if (unique.length > 10) throw new UserError(400, '태그: 10개까지 붙일 수 있습니다.', 'tags');
  return unique;
}

// An optional search value from the address. Returns null when it is empty.
export function query(params, name, label, max) {
  const value = (params.get(name) ?? '').trim();
  return value ? text({ [name]: value }, name, label, max) : null;
}

export function optionalText(body, field, label, max) {
  const value = body[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new UserError(400, `${label}: 글자로 적어 주세요.`, field);
  return value.trim() ? text(body, field, label, max) : null;
}

// A moment in Seoul time, such as 2026-12-28T09:30:00+09:00.
export function timestamp(body, field, label) {
  const value = body[field];
  const match = typeof value === 'string' && /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+09:00$/.test(value);
  const time = match ? Date.parse(value) : NaN;
  // A day like 02-30 or an hour like 24 rolls over, so compare after parsing.
  const back = Number.isNaN(time) ? '' : new Date(time + 9 * 60 * 60 * 1000).toISOString().slice(0, 19);
  if (!match || back !== value.slice(0, 19)) {
    throw new UserError(400, `${label}: 날짜와 시각을 모두 골라 주세요.`, field);
  }
  return value;
}
