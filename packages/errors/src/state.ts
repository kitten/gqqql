import type { ResponseError } from './index';

export const causes = new WeakMap<ResponseError, unknown>();
export const safeErrors = new WeakMap<object, ResponseError>();
