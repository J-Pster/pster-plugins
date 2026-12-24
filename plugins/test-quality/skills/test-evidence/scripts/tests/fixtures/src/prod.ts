export function buildClient() {
  if (process.env.NODE_ENV === 'test') {
    return stub();
  }
  return real();
}

export const flag = () => process.env.JEST_WORKER_ID !== undefined;

export class Svc {
  run() {
    return import.meta.env.MODE === 'test';
  }
  ok() {
    return process.env.NODE_ENV === 'production';
  }
}

export const agent = { rejectUnauthorized: false };
