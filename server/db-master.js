const { Pool } = require('pg');

const masterPool = new Pool({
  connectionString: process.env.MASTER_DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
});

// An idle connection can drop (database restart, network blip). Without a listener that error
// would crash the process; the pool replaces the connection on the next query.
masterPool.on('error', error => console.error('Postgres (master DB) idle connection error:', error.message));

module.exports = masterPool;
