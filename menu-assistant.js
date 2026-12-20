const {normalize, textOf} = require('./menu-tools');

// Local mode works without an external service. Match ingredients and dish names
// before descriptions so a passing mention cannot dominate the result.
const foods = [
  ['chicken',/куриц|курин|курят|цыпл|chicken|тауық|тауык/],
  ['beef',/говядин|говяж|beef|сиыр/],
  ['pork',/свинин|свино|pork|шошқа/],
  ['fish',/рыб|лосос|тунец|fish|salmon|балық/],
  ['shrimp',/кревет|shrimp|prawn|асшаян/],
  ['tofu',/тофу|tofu/],
  ['kimchi',/кимчи|кимч|kimchi/],
  ['ramen',/рамен|рамён|ramen/],
  ['rice',/рис(?:а|ом|ов)?\b|rice|күріш/],
  ['vegetarian',/вегетариан|vegetarian|веган|vegan|етсіз/],
];
const aliases = {
  chicken:/куриц|курин|chicken|тауық|тауык|poultry/,
  beef:/говядин|говяж|beef|сиыр/,
  pork:/свинин|свин|pork|шошқа/,
  fish:/рыб|лосос|тунец|fish|salmon|балық/,
  shrimp:/кревет|shrimp|prawn|асшаян/,
  tofu:/тофу|tofu/, kimchi:/кимчи|кимч|kimchi/,
  ramen:/рамен|рамён|ramen/, rice:/рис|rice|күріш/,
  vegetarian:/вегетариан|vegetarian|веган|vegan|етсіз/
};
const drink = /напит|пить|попить|drink|beverage|сусын|чай\b|coffee|кофе|лимонад/;
const mild = /неостр|не ост|без остр|менее остр|mild|not spicy|no spicy|ащы емес|жұмсақ/;
const hot = /остр|spicy|hot\b|ащы/;
function language(q, preferred) {
  if (/[әіңғүұқөһ]/i.test(q)) return 'kk';
  if (/[а-яё]/i.test(q)) return 'ru';
  return preferred === 'kk' && !/[a-z]/i.test(q) ? 'kk' : 'en';
}
function ingredientText(d) {
  return normalize([textOf(d.name), textOf(d.details?.ingredients)].join(' '));
}
function isDrink(d,categories) {
  const c=categories.find(c=>c.id===d.category_id);
  return /напит|drink|beverage|сусын/.test(normalize([textOf(c?.name),c?.key].join(' ')));
}
const phrases = {
  ru:{ask:'Что вам хочется — например, курицу, рамен или что-то неострое?',none:'По этим условиям я не нашёл блюд в меню. Хотите изменить состав или бюджет?',intro:'Вот что я нашёл в меню',more:'Можно уточнить остроту или бюджет.'},
  en:{ask:'What sounds good? You can tell me an ingredient, dish or spice preference.',none:'I couldn’t find a menu item matching those preferences. Would you like to change the ingredient or budget?',intro:'Here are the matches I found',more:'You can also tell me your budget or spice preference.'},
  kk:{ask:'Не жегіңіз келеді? Мысалы, тауық еті, рамен немесе ащы емес тағам.',none:'Бұл шарттарға сай тағам табылмады. Құрамын немесе бюджетті өзгертеміз бе?',intro:'Мәзірден мыналарды таптым',more:'Ащылығын немесе бюджетті нақтылай аласыз.'}
};
function localReply(query, history, dishes, categories, preferred) {
  const q=normalize(query), lang=language(query,preferred), p=phrases[lang];
  const explicit=foods.filter(([,re])=>re.test(q)).map(([id])=>id);
  const follow=/^(а |и |а что |what about|and |then |ещ[её]|ещё|ал )|неостр|остр|spicy|mild|budget|дешев|подешев|дороже|до \d|under \d|дейін|ащы/.test(q);
  // Previous user turns supply context only for follow-up questions.
  const prior=follow ? (history||[]).filter(x=>x.role==='user').slice(-3).map(x=>normalize(x.text)).reverse() : [];
  const inherited=prior.map(x=>foods.filter(([,re])=>re.test(x)).map(([id])=>id)).find(x=>x.length)||[];
  const selected=explicit.length?explicit:inherited;
  const budgetMatch=q.match(/(?:до|under|below|бюджет|budget)\s*(\d{2,6})|(\d{2,6})\s*дейін/);
  const budget=budgetMatch?Number(budgetMatch[1]||budgetMatch[2]):0;
  const low=mild.test(q), high=!low && hot.test(q), wantsDrink=drink.test(q);
  const negative=[];
  for (const [id,re] of foods) {
    const words=q.split(' ');
    if(words.some((w,i)=>/^(без|without|no|безу|жоқ)$/.test(w) && re.test(words.slice(i+1,i+3).join(' ')))) negative.push(id);
  }
  const wanted=selected.filter(id=>!negative.includes(id));
  if(!wanted.length&&!negative.length&&!budget&&!low&&!high&&!wantsDrink&&!/голод|поесть|вкусн|hungry|meal|тағам|еда\b/.test(q))
    return {message:p.ask,dish_ids:[]};
  const results=dishes.filter(d=>{
    const text=ingredientText(d);
    return (wantsDrink===isDrink(d,categories)) && (!budget||d.price<=budget) &&
      (!low||d.details?.heat===0) && (!high||d.details?.heat===2) &&
      wanted.every(id=>aliases[id].test(text)) && negative.every(id=>!aliases[id].test(text));
  }).sort((a,b)=>a.price-b.price);
  const ids=results.slice(0,3).map(d=>d.id);
  return {message:ids.length?p.intro+':':p.none,dish_ids:ids};
}
async function reply(query, history, dishes, categories, preferred='ru') {
  const key=process.env.OPENAI_API_KEY;
  if(process.env.AI_ENABLED==='true' && key) {
    const menu=dishes.map(d=>({id:d.id,name:d.name,price:d.price,category:categories.find(c=>c.id===d.category_id)?.name,
      ingredients:d.details?.ingredients,heat:d.details?.heat}));
    const schema={type:'object',properties:{message:{type:'string'},dish_ids:{type:'array',items:{type:'integer'}}},
      required:['message','dish_ids'],additionalProperties:false};
    try {
      const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-4.1-mini',store:false,
          instructions:'You are a friendly Korean café menu assistant. Respond naturally in the user language. Use only the provided menu for facts, prices and ingredients. Interpret preferences and exclusions, including follow-ups. Recommend at most 3 matching IDs. If ambiguous or no match, ask a concise clarification or explain no match. Never invent items or claim allergen safety. Do not include drinks unless requested. Keep message short.',
          input:JSON.stringify({language:preferred,menu,history,query}),
          text:{format:{type:'json_schema',name:'menu_reply',strict:true,schema}}}),
        signal:AbortSignal.timeout(20000)});
      if(!r.ok) throw Error('Model unavailable');
      const data=await r.json();
      const raw=(data.output||[]).flatMap(x=>x.content||[]).find(x=>x.type==='output_text')?.text;
      const parsed=JSON.parse(raw);
      const valid=new Set(dishes.map(d=>d.id));
      if(typeof parsed.message!=='string'||!Array.isArray(parsed.dish_ids)) throw Error('Invalid response');
      return {message:parsed.message.slice(0,1200),dish_ids:[...new Set(parsed.dish_ids.filter(id=>valid.has(id)))].slice(0,3),mode:'model'};
    } catch { /* Continue in local mode if the model is unavailable. */ }
  }
  return {...localReply(query,history,dishes,categories,preferred),mode:'local'};
}
module.exports={reply,localReply};
