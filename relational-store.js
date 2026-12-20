// Readable relational projection of the application state, updated in the
// same PostgreSQL transaction as app_state. The server remains the writer.
const definitions = [
  ['categories', []],
  ['branches', []],
  ['users', []],
  ['dishes', [['category_id','categories']]],
  ['orders', [['user_id','users'],['branch_id','branches']]],
  ['order_items', [['order_id','orders'],['dish_id','dishes']]],
  ['reviews', [['user_id','users'],['dish_id','dishes']]]
];
const fields = {
  categories:['name'], branches:['name','address'], users:['name','email','role'],
  dishes:['name','price','category_id'], orders:['user_id','branch_id','total','status','payment_status'],
  order_items:['order_id','dish_id','qty','price'], reviews:['user_id','dish_id','rating','comment']
};
const typeOf = (field, refs) => refs.some(([key])=>key===field) ? 'integer' :
  ['price','total','qty','rating'].includes(field) ? 'numeric' : field==='name' ? 'jsonb' : 'text';
async function initializeTables(client) {
  for (const [table, refs] of definitions) {
    const columns = fields[table].map(field => {
      const ref=refs.find(([key])=>key===field);
      const type=typeOf(field,refs);
      return '"' + field + '" ' + type + (ref ? ' references korean_food.'+ref[1]+'(id) on delete set null' : '');
    });
    await client.query('create table if not exists korean_food.'+table+
      ' (id integer primary key, '+columns.join(', ')+', details jsonb not null)');
  }
}
async function syncTables(client, state) {
  // Remove children first. Existing app records can refer to deleted dishes
  // or users, so missing references are represented by NULL in the projection.
  for (const [table] of [...definitions].reverse()) {
    const ids=(state[table]||[]).map(row=>Number(row.id));
    await client.query('delete from korean_food.'+table+' where not (id = any($1::integer[]))',[ids]);
  }
  for (const [table, refs] of definitions) {
    const keys=fields[table];
    const rows=(state[table]||[]).map(row=>{
      const values=keys.map(key=>{
        const ref=refs.find(([field])=>field===key);
        if(ref) return (state[ref[1]]||[]).some(x=>x.id==row[key]) ? Number(row[key]) : null;
        return row[key] ?? null;
      });
      const details=table==='users' ? Object.fromEntries(
        ['id','name','email','role','language','active','created_at'].filter(k=>k in row).map(k=>[k,row[k]])
      ) : row;
      return Object.fromEntries([['id',row.id],...keys.map((k,i)=>[k,values[i]]),['details',details]]);
    });
    const names=['id',...keys,'details'];
    const types=names.map(k=>k==='id'?'integer':k==='details'?'jsonb':typeOf(k,refs));
    const columns=names.map(k=>'"'+k+'"').join(',');
    const declarations=names.map((k,i)=>'"'+k+'" '+types[i]).join(',');
    const updates=names.slice(1).map(k=>'"'+k+'"=excluded."'+k+'"');
    await client.query('insert into korean_food.'+table+' ('+columns+') select '+columns+
      ' from jsonb_to_recordset($1::jsonb) as r('+declarations+') on conflict(id) do update set '+updates.join(','),
      [JSON.stringify(rows)]);
  }
}
module.exports={initializeTables,syncTables};
