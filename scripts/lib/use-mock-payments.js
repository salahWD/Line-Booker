// Imported first by the critical-flow checks: they pay through the local Whish stand-in, never the
// real gateway (even when WHISH_* credentials are in .env). Must run before config/env.js loads.
process.env.PAYMENT_PROVIDER = 'mock';
