const fs = require('fs');

// PostgreSQL when DATABASE_URL is set, otherwise a local JSON file.
module.exports = file => {
  if (!process.env.DATABASE_URL) return {
    load: async () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : null,
    save: async db => fs.writeFileSync(file, JSON.stringify(db, null, 2))
  };
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  return {
    async load() {
      await pool.query('create table if not exists app_state (id int primary key, data jsonb not null)');
      return (await pool.query('select data from app_state where id = 1')).rows[0]?.data || null;
    },
    save: db => pool.query('insert into app_state values (1, $1) on conflict (id) do update set data = $1', [JSON.stringify(db)])
  };
};
