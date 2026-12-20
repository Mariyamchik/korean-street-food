const normalize = s => String(s || '').toLowerCase().normalize('NFKC').replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const tags = {
  spicy:['spicy','острый','острое','острая','ащы','hot'],
  mild:['mild','неострый','неострое','жұмсақ'],
  vegetarian:['vegetarian','вегетарианский','вегетарианское','вегетарианская','вегетариандық'],
  beef:['beef','говядина','говядины','сиыр еті'],
  chicken:['chicken','курица','курицей','тауық'],
  drink:['drink','drinks','напитки','сусындар']
};
function textOf(value) { return typeof value==='object' && value ? Object.values(value).join(' ') : String(value||''); }
function dishText(d, category) {
  return normalize([textOf(d.name),d.note,textOf(category?.name),textOf(d.details?.ingredients),
    textOf(d.details?.description),d.details?.heat===2?'spicy острое ащы':''].join(' '));
}
function matches(text, query) {
  const words=normalize(query).split(' ').filter(Boolean);
  return words.length>0 && words.every(w=>text.includes(w));
}
function search(dishes,categories,query) {
  const q=normalize(query);
  if (!q) return {dishes:[],categories:[],tags:[]};
  const expanded=[q];
  for (const terms of Object.values(tags)) if (terms.some(t=>normalize(t)===q)) expanded.push(...terms.map(normalize));
  const hit=(s)=>expanded.some(term=>matches(s,term));
  const cats=categories.filter(c=>hit(normalize(textOf(c.name))));
  const found=dishes.filter(d=>hit(dishText(d,categories.find(c=>c.id===d.category_id))));
  const foundTags=Object.entries(tags).filter(([,terms])=>terms.some(t=>normalize(t)===q)).map(([key])=>key);
  return {dishes:found,categories:cats,tags:foundTags};
}
module.exports={normalize,textOf,dishText,matches,search,tags};
