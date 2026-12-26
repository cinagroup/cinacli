import { z } from 'zod';
import { mismatch } from '../core/errors.js';

export const empty = z.strictObject({});
export const segment = z
  .string()
  .min(1)
  .max(256)
  .regex(/^(?!\.{1,2}$)[\p{L}\p{N}._:~-]+$/u);
export const id = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .refine((v) => Number(v) <= 2147483647);
export const wireId = z
  .union([id, z.int().positive().max(2147483647)])
  .transform(String)
  .pipe(z.string());
export const count = z.int().nonnegative();
export const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
export const pageFields = {
  page: z.int().min(1).max(100000).default(1),
  limit: z.int().min(1).max(100).default(20),
};
export function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  return r.success ? r.data : mismatch();
}
export const commits = {
  auth: 'ca3879b5680b2af332fe0aaabb52ef354d162575',
  seek: '5fd9e816c5a11965c1fd11a363e593cb1a5f7f86',
  seekPilot: '3c3f68f67d0ad6454e0942eda3e6eddef2195d15',
  token: '943f12a3c767675dc22559d39eb92c7c31225aeb',
  shop: '201b7f28267284e45c6647bf1d3f9ba98fbd17f4',
};
