// Configure Unyx's password-authenticated local database account.
require('dotenv').config({quiet:true});
const fs = require('node:fs');
const crypto = require('node:crypto');
const {Pool} = require('pg');
(async()=>{
 const pool = new Pool({connectionString:process.env.DATABASE_URL, connectionTimeoutMillis:5000});
 try {
  const url = new URL(process.env.DATABASE_URL);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (database !== 'app_db' || url.hostname !== '127.0.0.1') throw new Error('Unexpected database');
  const role = 'zorvex_local';
  const password = crypto.randomBytes(32).toString('hex');
  const exists = await pool.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role]);
  if (exists.rows.length) throw new Error('Account already exists; will not reset its password');
  await pool.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE`);
  await pool.query(`GRANT CONNECT ON DATABASE app_db TO ${role}`);
  await pool.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${role}`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
  await pool.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
  await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`);
  await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${role}`);
  const hba = (await pool.query('SHOW hba_file')).rows[0].hba_file;
  const original=fs.readFileSync(hba,'utf8');
  fs.writeFileSync(hba+'.zorvex-backup',original,{flag:'wx',mode:0o600});
  fs.writeFileSync(hba,`# Password authentication for the Unyx background service only.\nhost app_db ${role} 127.0.0.1/32 scram-sha-256\n`+original);
  await pool.query('SELECT pg_reload_conf()');
  url.username=role; url.password=password;
  const env=fs.readFileSync('.env','utf8');
  fs.writeFileSync('.env', env.replace(/^DATABASE_URL=.*$/m,`DATABASE_URL=${url.toString()}`));
  fs.chmodSync('.env',0o600);
  console.log('Created the dedicated Unyx database login and enabled password authentication for the local app.');
 } catch(e) { console.error('Database configuration failed:',e.message); process.exitCode=1; } finally { await pool.end(); }
})();
