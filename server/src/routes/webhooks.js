import { logger } from '../ops/logger.js';
import express from 'express';
import { Stripe } from '../billing/stripeClient.js';
import { processStripeEvent } from '../billing/webhooks.js';
import { env } from '../config/env.js';
import { HttpError } from '../lib/httpError.js';

/**
 * POST /api/webhooks/stripe
 *
 * Mounted BEFORE express.json(): signature verification needs the exact raw bytes Stripe sent.
 * Anyone can POST here, so nothing is trusted until the signature checks out.
 */
export const stripeWebhook = [
  express.raw({ type: 'application/json', limit: '1mb' }),
  async (req, res, next) => {
    try {
      if (!env.STRIPE_WEBHOOK_SECRET) {
        throw new HttpError(503, 'Webhooks aren’t configured: set STRIPE_WEBHOOK_SECRET.', undefined, 'BILLING_NOT_CONFIGURED');
      }

      let event;
      try {
        event = Stripe.webhooks.constructEvent(req.body, req.get('stripe-signature') ?? '', env.STRIPE_WEBHOOK_SECRET);
      } catch {
        throw new HttpError(400, 'Invalid webhook signature.', undefined, 'INVALID_SIGNATURE');
      }

      try {
        const outcome = await processStripeEvent(event);
        res.json({ received: true, outcome });
      } catch (err) {
        logger.error({ eventId: event.id, eventType: event.type, err: err.message }, 'webhook processing failed');
        // Any non-2xx makes Stripe retry this event automatically (hours of exponential backoff).
        throw new HttpError(500, 'Webhook processing failed; Stripe will retry.', undefined, 'WEBHOOK_PROCESSING_FAILED');
      }
    } catch (err) {
      next(err);
    }
  },
];
