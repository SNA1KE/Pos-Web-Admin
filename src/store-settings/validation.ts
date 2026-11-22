import { z } from "zod";

export type InsertStoreSettings = {
  tenantId: string;
  storeId: string;
  businessName?: string;
  legalName?: string;
  address?: string;
  country?: string;
  timezone?: string;
  locale?: string;
  currencyCode?: string;
  currencyScale?: number;
  taxRate?: number;
  taxInclusive?: boolean;
  taxRounding?: string;
  phone?: string;
  email?: string;
  active?: boolean;
};

export type UpdateStoreSettings = {
  businessName?: string;
  legalName?: string;
  address?: string;
  country?: string;
  timezone?: string;
  locale?: string;
  currencyCode?: string;
  currencyScale?: number;
  taxRate?: number;
  taxInclusive?: boolean;
  taxRounding?: string;
  phone?: string;
  email?: string;
  active?: boolean;
};

export const insertStoreSettingsSchema = z.object({
  tenantId: z.string().uuid(),
  storeId: z.string().uuid(),
  businessName: z.string().max(200).optional(),
  legalName: z.string().max(200).optional(),
  address: z.string().max(500).optional(),
  country: z.string().length(2).regex(/^[A-Z]{2}$/, "Invalid ISO country code").optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/, "Invalid ISO 4217 currency code").optional(),
  currencyScale: z.number().int().min(0).max(4, "Currency scale must be 0-4").optional(),
  taxRate: z.number().min(0).max(1, "Tax rate must be 0-1").optional(),
  taxInclusive: z.boolean().optional(),
  taxRounding: z.string().regex(/^half_up$/, "Only 'half_up' rounding supported").optional(),
  phone: z.string().optional(),
  email: z.string().email("Invalid email format").optional(),
  active: z.boolean().optional(),
});

export const updateStoreSettingsSchema = z.object({
  storeId: z.string().uuid(),
  businessName: z.string().max(200).optional(),
  legalName: z.string().max(200).optional(),
  address: z.string().max(500).optional(),
  country: z.string().length(2).regex(/^[A-Z]{2}$/, "Invalid ISO country code").optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/, "Invalid ISO 4217 currency code").optional(),
  currencyScale: z.number().int().min(0).max(4, "Currency scale must be 0-4").optional(),
  taxRate: z.number().min(0).max(1, "Tax rate must be 0-1").optional(),
  taxInclusive: z.boolean().optional(),
  taxRounding: z.string().regex(/^half_up$/, "Only 'half_up' rounding supported").optional(),
  phone: z.string().optional(),
  email: z.string().email("Invalid email format").optional(),
  active: z.boolean().optional(),
});