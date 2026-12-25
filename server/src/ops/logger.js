import pino from 'pino';
import { env } from '../config/env.js';

// One JSON object per line, so any log tool can search it. Anything that could carry a secret is redacted.
export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'slotwise-api', instance: env.INSTANCE_ID },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: ['password', '*.password', 'token', '*.token', 'cookie', '*.cookie', '*.headers.cookie', '*.headers.authorization'],
    censor: '[redacted]',
  },
});
