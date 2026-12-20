// QR version 1-L, byte mode, mask 0. Order references only.
function qr(text) {
 const bytes=Buffer.from(text,'utf8'); if(bytes.length>17) throw Error('Reference too long');
 let bits=[]; const put=(v,n)=>{for(let i=n-1;i>=0;i--)bits.push((v>>>i)&1);};
 put(4,4);put(bytes.length,8);for(const b of bytes)put(b,8);
 put(0,Math.min(4,152-bits.length));while(bits.length%8)bits.push(0);
 let data=[];for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((a,b)=>a*2+b,0));
 for(let i=0;data.length<19;i++)data.push(i%2?0x11:0xec);
 const mul=(a,b)=>{let z=0;for(let i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11d);z^=((b>>>i)&1)*a;}return z;};
 let gen=[1],root=1;
 for(let i=0;i<7;i++){let next=Array(gen.length+1).fill(0);gen.forEach((v,j)=>{next[j]^=v;next[j+1]^=mul(v,root);});gen=next;root=mul(root,2);}
 let rem=Array(7).fill(0);
 for(const b of data){const factor=b^rem.shift();rem.push(0);for(let j=0;j<7;j++)rem[j]^=mul(gen[j+1],factor);}
 const stream=[...data,...rem].flatMap(b=>Array.from({length:8},(_,i)=>(b>>>(7-i))&1));
 const n=21,m=Array.from({length:n},()=>Array(n).fill(false)), fixed=Array.from({length:n},()=>Array(n).fill(false));
 const set=(x,y,v)=>{if(x>=0&&y>=0&&x<n&&y<n){m[y][x]=!!v;fixed[y][x]=true;}};
 for(let i=0;i<n;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
 for(const [cx,cy] of [[3,3],[17,3],[3,17]])for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){
  const d=Math.max(Math.abs(dx),Math.abs(dy));set(cx+dx,cy+dy,d!==2&&d!==4);
 }
 const fmt=0x77c4,bit=i=>(fmt>>>i)&1;
 for(let i=0;i<=5;i++)set(8,i,bit(i));set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));
 for(let i=9;i<15;i++)set(14-i,8,bit(i));
 for(let i=0;i<8;i++)set(n-1-i,8,bit(i));
 for(let i=8;i<15;i++)set(8,n-15+i,bit(i));set(8,n-8,true);
 let k=0,up=true;
 for(let right=n-1;right>=1;right-=2){if(right===6)right=5;
  for(let j=0;j<n;j++){const y=up?n-1-j:j;for(let x=right;x>=right-1;x--)if(!fixed[y][x])m[y][x]=!!((stream[k++]||0)^((x+y)%2===0?1:0));}
  up=!up;
 }
 let path='';for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(m[y][x])path+=`M${x+4},${y+4}h1v1h-1z`;
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29" shape-rendering="crispEdges"><path fill="white" d="M0 0h29v29H0z"/><path fill="black" d="${path}"/></svg>`;
}
module.exports={qr};
