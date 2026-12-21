import { z } from "zod";

const blankToNull = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? null : value;

const fields = {
  name: z.string().trim().min(1, "Name is required.").max(200, "Name is too long."),
  email: z.preprocess(
    blankToNull,
    z.string().trim().max(320).email("Enter a valid email address.").nullable(),
  ),
  phone: z.preprocess(
    blankToNull,
    z
      .string()
      .trim()
      .regex(/^[0-9+\s\-()]{7,20}$/, "Enter a valid phone number.")
      .nullable(),
  ),
  address: z.preprocess(blankToNull, z.string().trim().max(500).nullable()),
  notes: z.preprocess(
    blankToNull,
    z.string().trim().max(500, "Notes must be at most 500 characters.").nullable(),
  ),
};

// The tenant always comes from the session, so it is deliberately not a field here.
export const insertCustomerSchema = z.object({
  ...fields,
  email: fields.email.optional(),
  phone: fields.phone.optional(),
  address: fields.address.optional(),
  notes: fields.notes.optional(),
});
export const updateCustomerSchema = insertCustomerSchema.partial();

export type CustomerInput = z.infer<typeof insertCustomerSchema>;
