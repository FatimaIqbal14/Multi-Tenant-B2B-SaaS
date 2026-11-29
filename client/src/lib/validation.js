import { z } from 'zod';

// Mirrors server/src/lib/schemas.js so users get instant feedback; the server re-validates everything.
const RESERVED = ['www', 'api', 'app', 'admin', 'auth', 'login', 'static', 'mail', 'billing', 'support'];

export const slug = z.string().trim().toLowerCase()
  .min(3, 'Use at least 3 characters')
  .max(30, 'Use 30 characters or fewer')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens')
  .refine((s) => !RESERVED.includes(s), 'That address is reserved');

export const email = z.string().trim().min(1, 'Enter your email').email('Enter a valid email address');

export const password = z.string()
  .min(8, 'Use at least 8 characters')
  .regex(/[a-z]/, 'Add a lowercase letter')
  .regex(/[A-Z]/, 'Add an uppercase letter')
  .regex(/\d/, 'Add a number');

const fullName = z.string().trim().min(2, 'Enter your full name');
const matches = (data) => data.password === data.confirmPassword;
const mismatch = { message: 'Passwords don’t match', path: ['confirmPassword'] };

export const orgStepSchema = z.object({
  orgName: z.string().trim().min(2, 'Enter your organization name').max(80),
  slug,
});
export const adminStepSchema = z.object({
  name: fullName, email, password, confirmPassword: z.string().min(1, 'Confirm your password'),
}).refine(matches, mismatch);

export const registerSchema = z.object({
  slug, name: fullName, email, password, confirmPassword: z.string().min(1, 'Confirm your password'),
}).refine(matches, mismatch);

export const loginSchema = z.object({ slug, email, password: z.string().min(1, 'Enter your password') });
export const forgotSchema = z.object({ slug, email });
export const resetSchema = z.object({
  slug, password, confirmPassword: z.string().min(1, 'Confirm your password'),
}).refine(matches, mismatch);

export const slugify = (s) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

// ------------------------------------------------------------------ bookings
export const STATUSES = ['confirmed', 'pending', 'cancelled'];

export const bookingFormSchema = z.object({
  title: z.string().trim().min(2, 'Enter a title').max(120, 'Use 120 characters or fewer'),
  clientName: z.string().trim().min(2, 'Enter the client’s name').max(120, 'Use 120 characters or fewer'),
  clientEmail: z.string().trim().max(254)
    .refine((v) => v === '' || z.string().email().safeParse(v).success, 'Enter a valid email address'),
  date: z.string().min(1, 'Choose a date'),
  startTime: z.string().min(1, 'Choose a start time'),
  endTime: z.string().min(1, 'Choose an end time'),
  status: z.enum(STATUSES),
  notes: z.string().max(2000, 'Use 2,000 characters or fewer'),
}).superRefine((d, ctx) => {
  if (d.startTime && d.endTime && d.endTime <= d.startTime) {
    ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'End time must be after the start time' });
  }
});
