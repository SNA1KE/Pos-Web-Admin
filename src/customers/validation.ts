import { z } from "zod";

export type InsertCustomer = {
  tenantId: string;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  notes?: string;
};

export type UpdateCustomer = {
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  notes?: string;
  status?: "active" | "archived";
};

export const insertCustomerSchema = z.object({
  tenantId: z.string().uuid(),
  name: z.string().min(1, "Name is required"),
  email: z.string().email("Invalid email format").optional(),
  phone: z.string().regex(/^[0-9+\s\-()]{7,20}$/, "Invalid phone format").optional(),
  address: z.string().optional(),
  notes: z.string().max(500, "Notes must be at most 500 characters").optional(),
});

export const updateCustomerSchema = z.object({
  name: z.string().min(1, "Name is required").optional(),
  email: z.string().email("Invalid email format").optional(),
  phone: z.string().regex(/^[0-9+\s\-()]{7,20}$/, "Invalid phone format").optional(),
  address: z.string().optional(),
  notes: z.string().max(500, "Notes must be at most 500 characters").optional(),
  status: z.enum(["active", "archived"]).optional(),
});

export type CustomerDto = {
  id: string;
  tenantId: string;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  notes?: string;
  status: "active" | "archived";
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
};