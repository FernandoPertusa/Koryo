const { Pool } = require('pg');

const masterPool = new Pool({
  connectionString: process.env.MASTER_DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

module.exports = masterPool;
