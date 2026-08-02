import { z } from 'zod';

import { POSTGRES_INTEGER_MAX } from '../../db/limits';

const nonBlankString = z
  .string()
  .refine((value) => value.trim().length > 0, 'Value must not be blank');

const nullableNonBlankString = z
  .string()
  .refine((value) => value.trim().length > 0, 'Value must not be blank')
  .nullable();

export const companyItemSchema = z
  .object({
    id: z.string().regex(/^c_\d{6}$/, 'Invalid source company id'),
    name: nonBlankString,
    category: nonBlankString,
    city: nonBlankString,
    address: nonBlankString,
    rating: z.number().finite().min(0).max(5).nullable(),
    reviews_count: z.number().int().nonnegative().max(POSTGRES_INTEGER_MAX),
    site: nullableNonBlankString,
    phone: nullableNonBlankString,
  })
  .strict();

export const pageSchema = z
  .object({
    page: z.number().int().positive(),
    per_page: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    items: z.array(companyItemSchema),
  })
  .strict();

export type CompanyItem = z.infer<typeof companyItemSchema>;
export type PagePayload = z.infer<typeof pageSchema>;
