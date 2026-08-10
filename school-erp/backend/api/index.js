// Vercel serverless entry point — re-exports the same Express app used for
// local dev (src/index.js only calls app.listen() when run directly, so
// requiring it here just gives Vercel the app to invoke per-request).
module.exports = require('../src/index.js');
