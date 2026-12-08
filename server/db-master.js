const { Pool } = require('pg');

const masterPool = new Pool({
  connectionString: process.env.MASTER_DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
});

module.exports = masterPool;
