import { getVercelOidcToken } from '@vercel/oidc';
import Stripe from 'stripe';
import { relayStripeSandbox } from '../relay.mjs';

export default {
  fetch(request) {
    return relayStripeSandbox(request, {
      verify: (raw, signature, secret) => Stripe.webhooks.constructEvent(raw, signature, secret, 300),
      oidc: getVercelOidcToken,
    });
  },
};
