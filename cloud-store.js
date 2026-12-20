// PostgreSQL snapshot storage for the original application's data model.
const { Pool } = require('pg');
const { initializeTables, syncTables } = require('./relational-store');
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;

async function initialize(initial) {
  if (!pool) return;
  await pool.query('create schema if not exists korean_food');
  await pool.query('create table if not exists korean_food.app_state (id integer primary key, revision bigint not null default 0, data jsonb not null)');
  await pool.query('insert into korean_food.app_state(id, data) values (1, $1::jsonb) on conflict (id) do nothing', [JSON.stringify(initial)]);
  const client=await pool.connect();
  try {
    await client.query('begin');
    const result=await client.query('select data from korean_food.app_state where id = 1 for update');
    await initializeTables(client);
    await syncTables(client,result.rows[0].data);
    await client.query('commit');
  } catch(error) {
    await client.query('rollback'); throw error;
  } finally { client.release(); }
}
async function revision() {
  if (!pool) return null;
  const result = await pool.query('select revision from korean_food.app_state where id = 1');
  return result.rows[0].revision;
}
async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await client.query('select data from korean_food.app_state where id = 1 for update');
    const change = await work(result.rows[0].data);
    if (change.changed) {
      await syncTables(client,change.data);
      await client.query('update korean_food.app_state set data = $1::jsonb, revision = revision + 1 where id = 1', [JSON.stringify(change.data)]);
    }
    await client.query('commit');
    return change.response;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally { client.release(); }
}
module.exports = { enabled: !!pool, initialize, revision, transaction };
