// GET /api/readonly/v1[/...] — read-only API for the management dashboard's server (contract: netlify/lib/readonly-api.mjs).
// This app keeps no saved records: vendor reply drafts and outreach email sequences are shown in the signed-in browser only and are never stored, so the
// API offers the app's status metadata only. It never generates, never reads the private configuration and never
// calls the model.
import { createReadonlyApi } from '../lib/readonly-api.mjs';

export const app = {
  id: 'sb-vendor-email', name: 'Vendor Email Reply', url: 'https://sb-vendor-email.netlify.app/',
  savedRecords: 'unavailable',
  notes: ['Vendor reply drafts and outreach email sequences are not stored by this app; there is no history to report.'],
};

export const readonlyHandler = createReadonlyApi({
  app,
  otherSecrets: ['TOOL_PASSWORD',  'ANTHROPIC_API_KEY',  'PREVIEW_PASSWORD'],
  datasets: {
    status: {
      description: 'What this app does and what it keeps. No saved records exist.',
      query: {},
      pollMinutes: 1440,
      list: async ({ env }) => ({
        data: {
          saved_records: 'unavailable',
          saved_records_reason: 'Vendor reply drafts and outreach email sequences are shown in the browser only and are not stored.',
          produces: 'vendor reply drafts and outreach email sequences',
          inputs: 'the vendor email or outreach details',
          history_available: false,
          deployment: {
            commit_ref: /^[0-9a-f]{7,40}$/.test(env.COMMIT_REF || '') ? env.COMMIT_REF.slice(0, 12) : null,
            context: ['production', 'deploy-preview', 'branch-deploy', 'dev'].includes(env.CONTEXT) ? env.CONTEXT : null,
          },
        },
        status_reasons: ['no_saved_records'],
      }),
    },
  },
});

export default async (req) => readonlyHandler(req, process.env);
export const config = { path: ['/api/readonly/v1', '/api/readonly/v1/*'] };
