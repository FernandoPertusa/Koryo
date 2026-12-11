const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
});

// An idle connection can drop (database restart, network blip). Without a listener that error
// would crash the process; the pool replaces the connection on the next query.
pool.on('error', error => console.error('Postgres (client DB) idle connection error:', error.message));

module.exports = pool;