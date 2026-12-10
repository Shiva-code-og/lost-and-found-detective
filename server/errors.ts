export class RequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function requireValue(condition: unknown, status: number, message: string): asserts condition {
  if (!condition) throw new RequestError(status, message);
}

export function stringField(value: unknown, label: string, min: number, max: number) {
  requireValue(typeof value === 'string', 400, `${label} is required.`);
  const cleaned = value.trim();
  requireValue(cleaned.length >= min && cleaned.length <= max, 400, `${label} must be ${min}–${max} characters.`);
  return cleaned;
}
