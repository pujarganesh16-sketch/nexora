import { z } from "zod"

const optionalEmail = z.union([z.string().trim().email(), z.literal("")]).optional()
const optionalText = (maxLength: number) =>
  z.string().trim().max(maxLength).optional().or(z.literal(""))

export const organizationNameSchema = z
  .string()
  .trim()
  .min(2, "Enter at least 2 characters.")
  .max(120, "Use 120 characters or fewer.")

export const customerInputSchema = z.object({
  name: z.string().trim().min(1).max(180),
  company: optionalText(180),
  email: optionalEmail,
  phone: optionalText(40),
  status: z.enum(["prospect", "active", "inactive", "archived"]).default("prospect"),
  notes: optionalText(5000),
})

export const taskInputSchema = z.object({
  title: z.string().trim().min(1).max(240),
  description: optionalText(10000),
  status: z.enum(["todo", "in_progress", "in_review", "blocked", "done", "cancelled"]).default("todo"),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
    .optional()
    .or(z.literal("")),
  customerId: z.string().uuid().nullable().optional(),
  assigneeName: optionalText(180),
  assignedTo: z.string().uuid().nullable().optional(),
})

export const invoiceInputSchema = z.object({
  customerId: z.string().uuid(),
  invoiceNumber: z.string().trim().min(1).max(80),
  status: z.enum(["draft", "sent", "partially_paid", "paid", "overdue", "void"]).default("draft"),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("")),
  currency: z.string().trim().length(3).default("INR"),
  subtotal: z.number().finite().min(0),
  taxAmount: z.number().finite().min(0),
  total: z.number().finite().min(0),
  notes: optionalText(5000),
})

export type CustomerInput = z.infer<typeof customerInputSchema>
export type TaskInput = z.infer<typeof taskInputSchema>
export type InvoiceInput = z.infer<typeof invoiceInputSchema>

