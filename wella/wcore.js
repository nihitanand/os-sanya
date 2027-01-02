/* Wella indent + ERP punching core – pure functions, used by /wella/ page and tests.
   Inputs are SheetJS header:1 arrays (A = rows of cells). */
(function(G){
const S=v=>v==null?'':String(v).trim();
const N=v=>{if(v==null||v==='')return 0;const n=+String(v).replace(/,/g,'');return isFinite(n)?n:0};
const code=v=>{let s=S(v);if(/^\d+\.0+$/.test(s))s=s.replace(/\.0+$/,'');if(/^\d+(\.\d+)?e\+\d+$/i.test(s))s=BigInt(Math.round(+s)).toString();return s};
const isPOSM=(c,n)=>!/^\d{6,}$/.test(c)||/SHADE CARD|POSM|SCRACH|PUMP|TESTER|GIFT|BAG/i.test(n);
const hdrRow=(A,first)=>A.findIndex(r=>S(r[0]).toLowerCase()===first.toLowerCase());
const colMap=r=>{const m={};r.forEach((h,i)=>{const k=S(h).replace(/\s+/g,' ');if(k&&!(k in m))m[k]=i;else if(k)m[k+'#'+i]=i});return m};
const dmy=s=>{const m=/(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);return m?new Date(+m[3],+m[2]-1,+m[1]):null};
const toISO=d=>d?new Date(d.getTime()-d.getTimezoneOffset()*6e4).toISOString().slice(0,10):'';
const xdate=v=>{if(v instanceof Date)return v;if(typeof v==='number'){return new Date(Math.round((v-25569)*864e5))}const s=S(v);const d=dmy(s);if(d)return d;const t=Date.parse(s);return isNaN(t)?null:new Date(t)};

/* Unisolve Sales & Stock Statement (batch-wise, with rates) */
function parseSSS(A){
  let from=null,to=null;for(const r of A.slice(0,8)){const t=r.map(S).join(' ');const m=/From\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+Upto\s+(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(t);if(m){from=dmy(m[1]);to=dmy(m[2])}}
  const h=hdrRow(A,'Code');if(h<0)throw new Error('SSS: header row "Code" not found');
  const H=A[h].map(S),ix=(name,nth=0)=>{let k=-1,c=0;for(let i=0;i<H.length;i++)if(H[i].replace(/\s+/g,' ')===name){if(c++===nth){k=i;break}}return k};
  const C={code:ix('Code'),name:ix('PRODUCT NAME'),pack:ix('PACKING'),iss:ix('Issue Qty.'),cl:ix('Closing Qty.'),clv:ix('Closing Balance Value'),mrp:ix('M.R.P.'),samp:ix('Qty.'),ret:ix('Ret Qty'),exp:ix('ExpDt'),rate:ix('Rate',3)};
  if(C.iss<0||C.cl<0)throw new Error('SSS: Issue / Closing columns not found');
  const P={};let div='';
  for(const r of A.slice(h+1)){const c=code(r[C.code]),n=S(r[C.name]);
    if(!c){if(n&&!N(r[C.iss])&&!N(r[C.cl]))div=n;continue}
    const p=P[c]||(P[c]={ucode:c,name:n,pack:S(r[C.pack]),iss:0,samp:0,ret:0,cl:0,clv:0,mrp:0,div});
    p.iss+=N(r[C.iss]);p.samp+=C.samp>=0?N(r[C.samp]):0;p.ret+=C.ret>=0?N(r[C.ret]):0;p.cl+=N(r[C.cl]);p.clv+=N(r[C.clv]);p.mrp=Math.max(p.mrp,N(r[C.mrp]))}
  const months=from&&to?Math.max(0.5,Math.round(((to-from)/864e5+1)/30.4*2)/2):null;
  return{from:toISO(from),to:toISO(to),months,items:Object.values(P)}
}

/* ERP (Navision) stock – new format (PARENT_PRODUCT_CODE / Main WH …) or old (PARENT PRODUCT CODE / QUANTITY) */
function parseERP(A){
  const h=A.findIndex(r=>r.some(x=>/^PARENT[_ ]PRODUCT[_ ]CODE$/i.test(S(x))));if(h<0)throw new Error('ERP stock: PARENT_PRODUCT_CODE column not found');
  const H=A[h].map(x=>S(x).toUpperCase().replace(/[_ ]+/g,' ')),f=(...ns)=>{for(const n of ns){const i=H.indexOf(n);if(i>=0)return i}return -1};
  const C={par:f('PARENT PRODUCT CODE'),pc:f('PRODUCTCODE','PRODUCT'),name:f('PRODUCT NAME','PRODUCT DESCRIPTION'),batch:f('BATCH NO'),mfg:f('MFG DATE'),exp:f('EXP DATE'),main:f('MAIN WH'),res:f('RESERVELS'),tr:f('INTRANSIT'),tot:f('TOTALQTY','QUANTITY'),mrp:f('MRP'),rlp:f('RLP'),bf:f('SUBBRANDFORM','SUB BRAND FORM'),cat:f('PRODUCT CATEGORY','CATEGORY')};
  const rows=[];
  for(const r of A.slice(h+1)){const par=code(r[C.par]);if(!par)continue;
    const good=C.main>=0?N(r[C.main])+(C.res>=0?N(r[C.res]):0):N(r[C.tot]);
    rows.push({par,pc:code(r[C.pc])||par,name:S(r[C.name]),batch:S(r[C.batch]),mfg:toISO(xdate(r[C.mfg])),exp:toISO(xdate(r[C.exp])),qty:good,tr:C.tr>=0?N(r[C.tr]):0,mrp:N(r[C.mrp]),rlp:N(r[C.rlp]),bf:S(r[C.bf]),cat:S(r[C.cat])})}
  return rows
}

/* Navision DCPurchaseIndent template (tab text or xlsx) */
function parseDCPI(A){const h=A.findIndex(r=>S(r[0]).toUpperCase()==='PRODUCTCODE');if(h<0)throw new Error('DCPurchaseIndent: PRODUCTCODE header not found');
  const H=A[h].map(S);return{head:H,rows:A.slice(h+1).filter(r=>S(r[0])).map(r=>{const o={};H.forEach((k,i)=>o[k]=r[i]);o.PRODUCTCODE=code(o.PRODUCTCODE);o.PARENT_PRODUCT_CODE=code(o.PARENT_PRODUCT_CODE);return o})}}

/* Wella tax invoice PDF text → material lines (transit) */
function parseInvoiceText(t){const m0=/(\d{10})\s+(\d{2}\.\d{2}\.\d{4})/.exec(t)||[],inv=m0[1]||'',dt=m0[2]||'';
  const L=[];const re=/(\d{8})\s+(\d{8,11})\s+(\d+)\s+PCE\s+(.+?)\s{2,}([\d,]+\.\d\d)/g;let m;while((m=re.exec(t)))L.push({par:m[2],qty:+m[3],name:m[4].trim(),mrp:N(m[5])});return{inv,date:dt,lines:L}}

/* merge everything into the mapping master; returns list of new parent codes */
function updateMaster(M,{erp=[],dcpi=null,old=[]}){const add=[],up=(par,o)=>{let m=M[par];if(!m){m=M[par]={par,pcs:{}};add.push(par)}for(const[k,v]of Object.entries(o))if(v!==''&&v!=null&&v!==0&&k!=='pc')m[k]=v;if(o.pc){m.pcs[o.pc]=o.mfg||m.pcs[o.pc]||'0'}};
  for(const r of [...old,...erp])up(r.par,{name:r.name,mrp:r.mrp,rlp:r.rlp,bf:r.bf,cat:r.cat,pc:r.pc,mfg:r.mfg||''});
  if(dcpi)for(const r of dcpi.rows)up(r.PARENT_PRODUCT_CODE,{name:S(r['PRODUCT NAME']),moq:N(r.MOQ),mrp:N(r.MRP),rlp:N(r.RLP),bf:S(r.SUBBRANDFORM),cat:S(r.CATEGORY),hsn:S(r.HSNCODE),dfu:S(r.DFU),nav:r.PRODUCTCODE,dcpi:1,pc:r.PRODUCTCODE});
  return add}
const latestPC=m=>{if(!m)return '';if(m.nav)return m.nav;const e=Object.entries(m.pcs||{});e.sort((a,b)=>String(b[1]).localeCompare(String(a[1])));return e.length?e[0][0]:m.par};

/* MOQ rounding: nearest multiple; up when the remainder is at least `th` of a MOQ, else down.
   Never rounds a real need to zero when there is no stock at all. */
function roundMOQ(q,moq,th=0.5,stock=0){if(q<=0)return 0;moq=moq>0?moq:1;const k=Math.floor(q/moq),r=q/moq-k;let n=(r>=th?k+1:k)*moq;if(n===0&&stock<=0)n=moq;return n}

/* indent rows */
function buildIndent({sss,erp,master={},umap={},transit={},lastMonth=null,opt='B',cover=1,times=1.5,th=0.5,months=null,today=new Date()}){
  const mo=months||sss.months||1,E={};for(const r of erp){const e=E[r.par]||(E[r.par]={qty:0,tr:0,near:0,rows:[]});e.qty+=r.qty;e.tr+=r.tr;e.rows.push(r);if(r.exp&&(new Date(r.exp)-today)/864e5<=180)e.near+=r.qty}
  const LM={};if(lastMonth)for(const i of lastMonth.items)LM[umap[i.ucode]||i.ucode]=(i.iss+i.samp-i.ret);
  const seen=new Set(),out=[];
  const one=(u,par)=>{const m=master[par],e=E[par]||{qty:0,tr:0,near:0},tr=(transit[par]||0)+e.tr;
    const sale=u?Math.max(0,u.iss+u.samp-u.ret):0,avg=sale/mo,lm=LM[par]??null,ucl=u?u.cl:0,ecl=e.qty;
    const moq=(m&&m.moq)||1;
    const A_=Math.max(0,sale*times-ucl-tr,sale*times-ecl-tr);
    const B_=Math.max(0,avg*cover-Math.min(ucl,ecl)-tr);
    const base=lm!=null?Math.max(avg,lm):avg,C_=Math.max(0,base*cover-Math.min(ucl,ecl)-tr);
    const raw={A:A_,B:B_,C:C_}[opt],slow=sale>0&&avg<0.5,sug=slow?0:roundMOQ(raw,moq,th,Math.min(ucl,ecl)+tr);
    const flags=[];if(!m)flags.push('New code – map');if(u&&isPOSM(u.ucode,u.name))flags.push('POSM');if(sale===0&&(ucl>0||ecl>0))flags.push('No sale – review');if(e.near>0)flags.push('Near expiry '+e.near);if(slow)flags.push('Slow mover');if(Math.abs(ucl-ecl)>0)flags.push('Stock diff '+(ecl-ucl));
    const posm=flags.includes('POSM');if(m&&!m.dcpi&&!posm&&sale>0)flags.push('Not in Navision template');
    return{ucode:u?u.ucode:'',par,pc:latestPC(m),name:(m&&m.name)||(u&&u.name)||'',pack:u?u.pack:'',bf:(m&&m.bf)||'',moq,mrp:(m&&m.mrp)||(u&&u.mrp)||0,rlp:(m&&m.rlp)||0,
      sale,avg:+avg.toFixed(2),lm,ucl,ecl,tr,A:Math.ceil(A_),B:Math.ceil(B_),C:Math.ceil(C_),sug:posm||flags.includes('No sale – review')?0:sug,ff:'',fin:null,flags}};
  for(const u of sss.items){const par=umap[u.ucode]||u.ucode;seen.add(par);out.push(one(u,par))}
  for(const par of Object.keys(E))if(!seen.has(par)&&E[par].qty>0)out.push(one(null,par));
  return out
}

/* PWD register (Unisolve customer-product wise sales) */
function parsePWD(A){const h=A.findIndex(r=>S(r[0])==='Product Code');if(h<0)throw new Error('PWD register: "Product Code" header not found');
  const H=A[h].map(S),ix=n=>H.indexOf(n),C={pc:0,name:ix('Product Name'),pack:ix('Packing'),bill:ix('Bill No.'),date:ix('Date'),batch:ix('Batch No.'),exp:ix('ExpDt'),qty:ix('Qty.'),free:ix('Freeqty'),rate:ix('Rate'),val:ix('Value')};
  const L=[];let party='',pc='',name='',pack='';
  for(const r of A.slice(h+1)){const c0=code(r[0]),nm=S(r[C.name]),bill=S(r[C.bill]);
    if(/^TOTAL/i.test(S(r[0]))||/^TOTAL/i.test(nm))continue;
    if(!c0&&!bill&&nm&&!N(r[C.qty])){party=nm;pc='';continue}
    if(c0){pc=c0;name=nm;pack=S(r[C.pack])}
    if(!bill)continue;
    L.push({party,pc,name,pack,bill,date:toISO(xdate(r[C.date])),batch:S(r[C.batch]),exp:S(r[C.exp]),qty:N(r[C.qty]),free:N(r[C.free]),val:N(r[C.val])})}
  return L}

/* give each line an ERP stock code: FEFO from current ERP stock (qty used up line by line), else latest code from master */
function punchPWD(lines,erp,master={},umap={}){const B={};for(const r of erp)if(r.qty>0)(B[r.par]=B[r.par]||[]).push({...r,left:r.qty});
  for(const k in B)B[k].sort((a,b)=>(a.exp||'9').localeCompare(b.exp||'9')||(a.mfg||'').localeCompare(b.mfg||''));
  const out=[];for(const l of lines){const par=umap[l.pc]||l.pc,need=l.qty+l.free,st=B[par]||[];
    let left=need;const parts=[];for(const b of st){if(left<=0)break;if(b.left<=0)continue;const t=Math.min(b.left,left);b.left-=t;left-=t;parts.push([b.pc,t])}
    if(!parts.length)out.push({...l,erp:latestPC(master[par])||'',avl:'N',note:master[par]?'No ERP stock':'Code not in ERP master'});
    else{parts.forEach(([pc,t],i)=>out.push({...l,qty:parts.length>1?t:l.qty,erp:pc,avl:'Y',note:parts.length>1?'Split '+(i+1)+'/'+parts.length:''}));if(left>0)out.push({...l,qty:left,free:0,val:0,erp:latestPC(master[par]),avl:'N',note:'Short '+left+' in ERP stock'})}}
  return out}

G.WCORE={S,N,code,parseSSS,parseERP,parseDCPI,parseInvoiceText,updateMaster,latestPC,roundMOQ,buildIndent,parsePWD,punchPWD,xdate,toISO};
if(typeof module!=='undefined')module.exports=G.WCORE;
})(typeof window!=='undefined'?window:globalThis);
