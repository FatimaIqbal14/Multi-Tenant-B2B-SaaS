import { z } from 'zod';

export const STATUSES = ['pending', 'confirmed', 'cancelled'];
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

const isoDateTime = z.string().datetime({ offset: true, message: 'Use an ISO 8601 date-time, e.g. 2026-12-01T09:00:00Z' });

/** Shared by create, update and the DB CHECK. Returns an error message or null. */
export function checkTimes(startsAt, endsAt) {
  const diff = new Date(endsAt) - new Date(startsAt);
  if (!(diff > 0)) return 'End time must be after the start time';
  if (diff > MAX_DURATION_MS) return 'A booking can’t be longer than 24 hours';
  return null;
}

const fields = {
  title: z.string().trim().min(2, 'Enter a title').max(120, 'Use 120 characters or fewer'),
  clientName: z.string().trim().min(2, 'Enter the client’s name').max(120, 'Use 120 characters or fewer'),
  clientEmail: z.preprocess(
    (v) => (v === '' ? null : v),
    z.string().trim().toLowerCase().max(254).email('Enter a valid email address').nullable(),
  ),
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  status: z.enum(STATUSES, { errorMap: () => ({ message: `Status must be one of: ${STATUSES.join(', ')}` }) }),
  notes: z.string().max(2000, 'Use 2,000 characters or fewer'),
};

const timeRule = (d, ctx) => {
  const msg = checkTimes(d.startsAt, d.endsAt);
  if (msg) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: msg });
};

export const createBookingSchema = z.object({
  title: fields.title,
  clientName: fields.clientName,
  clientEmail: fields.clientEmail.optional().default(null),
  startsAt: fields.startsAt,
  endsAt: fields.endsAt,
  status: fields.status.default('confirmed'),
  notes: fields.notes.default(''),
}).strict().superRefine(timeRule);

// `expectedVersion` = optimistic concurrency: "apply my change only if nobody changed the booking since I loaded it".
export const updateBookingSchema = z.object(fields).partial()
  .extend({ expectedVersion: z.number().int().min(1).optional() }).strict()
  .refine((d) => Object.keys(d).some((k) => k !== 'expectedVersion'), { message: 'Provide at least one field to update' })
  .superRefine((d, ctx) => {
    if (d.startsAt && d.endsAt) timeRule(d, ctx);  // when only one is sent, the route checks it against the stored value
  });

export const listQuerySchema = z.object({
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  status: z.enum(STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  order: z.enum(['asc', 'desc']).default('asc'),
}).strict();
