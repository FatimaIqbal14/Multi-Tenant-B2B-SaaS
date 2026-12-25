import { HttpError } from '../lib/httpError.js';

/**
 * Validate + normalise req[source] ('body' | 'query') with a Zod schema.
 * Responds 422 VALIDATION_ERROR with a message per field. Schemas are .strict(), so unknown
 * fields are rejected instead of silently ignored.
 */
export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) {
    const fields = {};
    for (const issue of result.error.issues) {
      if (issue.code === 'unrecognized_keys') {
        for (const k of issue.keys) fields[[...issue.path, k].join('.')] ??= 'Unknown field';
      } else {
        fields[issue.path.join('.') || 'form'] ??= issue.message;
      }
    }
    return next(new HttpError(422, 'Please fix the highlighted fields.', fields));
  }
  req[source] = result.data;
  next();
};
