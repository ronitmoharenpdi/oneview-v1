"use strict";
/* ---------- Basics ---------- */
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const DMS=864e5, toDn=s=>Math.floor(Date.parse(s+"T00:00:00Z")/DMS), dnDate=d=>new Date(d*DMS), dnIso=d=>dnDate(d).toISOString().slice(0,10);
const MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const dLabel=(d,y=true)=>{const x=dnDate(d);return x.getUTCDate()+" "+MON[x.getUTCMonth()]+(y?" "+x.getUTCFullYear():"")};
function toast(m){const t=$("#toast");t.textContent=m;t.hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>t.hidden=true,4200)}

/* Results scroll inside the right panel (window scroll on small screens). */
const scroller=()=>{const m=$("#main");return m&&m.scrollHeight>m.clientHeight+1?m:null};
function mainY(){const m=scroller();return m?m.scrollTop:scrollY}
function scrollMain(y){const m=scroller();if(m)m.scrollTop=y;else scrollTo(0,y)}

/* ---------- Config ---------- */
const DEFAULT_CFG={client:"",domain:"",sections:"",types:"",competitors:"",brand:"",numberFormat:"in",threshold:10,updates:""};
let CFG={...DEFAULT_CFG};
const parseRules=t=>String(t||"").split("\n").map(l=>l.trim()).filter(Boolean).map(l=>{const i=l.indexOf("=");return i<1?null:{name:l.slice(0,i).trim(),rule:l.slice(i+1).trim()}}).filter(Boolean);
function safeRe(s){try{return new RegExp(s,"i")}catch(e){return null}}
/* Sections = the first folder of each URL path, worked out per project in classify():
   - a leading language/country folder (/en/, /hi/, /en-in/) is skipped, so /en/blog/x and /hi/blog/y are both "Blog";
   - a page that sits directly under the root and has no folder of its own (/about-us, /cart.php) goes to "Top-level pages";
   - file folders (/wp-content/, /cdn/, /_next/ …) go to "Files and assets";
   - folder names are matched without case, so /Investors/ and /investors/ are one section.
   Rules typed in Setup (Name=/folder/) still win over all of this. */
const SEC={kids:new Set(),loc:new Set()},
 SEC_LANGS=new Set("en hi mr ta te gu bn pa ml kn ur or as fr de es it pt nl ru ja zh ko ar pl cs cz da dk sv se fi no nb tr vi id th he el hu ro sk uk bg hr sr sl et lv lt fa ms".split(" ")),
 SEC_REGIONS=new Set("us gb au eu in mx br cn jp kr sg ae nz za at ch be".split(" ")),
 SEC_FILES=new Set("wp-content wp-includes wp-json wp-admin cdn cdn-cgi _next hubfs assets static images img uploads opt-assets fonts css js".split(" ")),
 SEC_LOC=/^([a-z]{2})(?:[-_]([a-z]{2,4}))?$/i;
function segsOf(url){let path=url;try{path=new URL(url).pathname}catch(e){}const s=path.split("/").filter(Boolean).map(x=>{try{return decodeURIComponent(x)}catch(e){return x}});return{path,s}}
function prepSections(urls){const looks=new Set(),firsts=[];for(const u of urls){const{s}=segsOf(u);firsts.push(s);if(s.length>1){const m=SEC_LOC.exec(s[0]);if(m&&(SEC_LANGS.has(m[1].toLowerCase())||SEC_REGIONS.has(s[0].toLowerCase())))looks.add(s[0].toLowerCase())}}
 SEC.loc=new Set([...looks].filter(c=>looks.size>=2||c==="en"||c.length>2));
 SEC.kids=new Set();for(let s of firsts){if(s.length&&SEC.loc.has(s[0].toLowerCase()))s=s.slice(1);if(s.length>1)SEC.kids.add(s[0].toLowerCase())}}
const SEC_ACR=new Set("us uk uae usa eu ipo etf api faq gst hsn sip emi nri nse bse kyc upi sme msme pan ca pm vm was ai seo crm erp hr it ui ux pdf csam iso b2b b2c d2c saas sap sql aws gcp iot".split(" ")),
 secName=k=>{const w=k.replace(/[-_+]+/g," ").replace(/\s+/g," ").trim().split(" ").map(x=>{const l=x.toLowerCase(),b=l.endsWith("s")&&SEC_ACR.has(l.slice(0,-1))?l.slice(0,-1):null;return SEC_ACR.has(l)?l.toUpperCase():b?b.toUpperCase()+"s":x.charAt(0).toUpperCase()+x.slice(1)}).join(" ");return(w.length>70?w.slice(0,w.lastIndexOf(" ",68)>40?w.lastIndexOf(" ",68):68)+"…":w)||"Home"};
function sectionOf(url){const{path,s}=segsOf(url);
 for(const r of parseRules(CFG.sections))if(path.toLowerCase().startsWith(r.rule.toLowerCase()))return r.name;
 const e=s.length&&SEC.loc.has(s[0].toLowerCase())?s.slice(1):s;if(!e.length)return"Home";const k=e[0].toLowerCase();
 if(SEC_FILES.has(k))return"Files and assets";
 if(e.length===1&&(!SEC.kids.has(k)||/\.[a-z0-9]{2,5}$/i.test(k)))return"Top-level pages";
 return secName(k)}
function typeOf(url){let path=url;try{path=new URL(url).pathname}catch(e){}
 for(const r of parseRules(CFG.types)){const re=safeRe(r.rule);if(re&&re.test(path))return r.name}return "Other"}
/* Brand words match with spaces, hyphens, underscores and dots ignored ("angelone" = "angel one"). Same rule as the server. */
const bnorm=x=>String(x||"").toLowerCase().replace(/[\s._-]/g,"");
const brandTerms=()=>String(CFG.brand||"").split(",").map(x=>x.trim()).filter(Boolean);
/* Competitors: names or domains, one per line. "tenable.com" matches searches that contain "tenable". */
const compTerms=()=>[...new Set(String(CFG.competitors||"").split(/[\n,]/).map(x=>x.trim().toLowerCase().replace(/^https?:\/\//,"").replace(/^www\./,"").split("/")[0]).map(x=>/\.[a-z]{2,}$/.test(x)?x.split(".")[0]:x).filter(x=>bnorm(x).length>=3))];
const hasTerm=(q,terms)=>{const n=bnorm(q),l=String(q||"").toLowerCase();return terms.map(bnorm).filter(b=>b.length>=3).some(b=>b.length>=4?n.includes(b):new RegExp("(^|[^a-z0-9])"+b.replace(/[^a-z0-9]/g,"")+"([^a-z0-9]|$)").test(l))};
const isBrand=q=>hasTerm(q,brandTerms()),isRival=q=>hasTerm(q,compTerms());
/* What the Query type filter asks BigQuery for: the competitor view is the "contains these words" view with other words. */
const qTerms=()=>S.brand==="comp"?compTerms():brandTerms(),qMode=()=>S.brand==="comp"?"brand":S.brand;
/* Confirmed ranking updates from Google's Search Status Dashboard (status.search.google.com), checked 16 Dec 2026.
   The December 2026 core update was only pre-announced on 24 Nov with no start date, so it is not listed. */
const GOOGLE_UPDATES="March 2025 core update=2025-03-13\nJune 2025 core update=2025-06-30\nAugust 2025 spam update=2025-08-26\nDecember 2025 core update=2025-12-11\nMarch 2026 spam update=2026-03-24\nMarch 2026 core update=2026-03-27\nMay 2026 core update=2026-05-21\nJune 2026 spam update=2026-06-24\nAugust 2026 spam update=2026-08-18\nSeptember 2026 spam update=2026-09-24\nNovember 2026 core update=2026-11-10\nDecember 2026 spam update=2026-12-08";
function parseUpdates(){return parseRules(GOOGLE_UPDATES+"\n"+(CFG.updates||"")).map(r=>({name:r.name,day:toDn(r.rule)})).filter(u=>Number.isFinite(u.day))}

/* ---------- Number and delta formatting ---------- */
const loc=()=>CFG.numberFormat==="in"?"en-IN":"en-US";
const N=(v,d=0)=>v==null||!isFinite(v)?"–":v.toLocaleString(loc(),{maximumFractionDigits:d,minimumFractionDigits:d});
function compact(v){const a=Math.abs(v);const f=(x,s)=>(+x.toFixed(x>=100?0:1))+s;const sg=v<0?"−":"";
 if(CFG.numberFormat==="in"){if(a>=1e7)return sg+f(a/1e7," Cr");if(a>=1e5)return sg+f(a/1e5," L");if(a>=1e3)return sg+f(a/1e3,"K");return sg+Math.round(a)}
 if(a>=1e9)return sg+f(a/1e9,"B");if(a>=1e6)return sg+f(a/1e6,"M");if(a>=1e3)return sg+f(a/1e3,"K");return sg+Math.round(a)}
const sign=(v,d=0)=>(v>0?"+":v<0?"−":"")+N(Math.abs(v),d);
const pct=(a,b)=>b>0?(a-b)/b*100:null;
const pctS=p=>p==null?"new":(p>0?"+":p<0?"−":"")+Math.abs(p).toFixed(p!==0&&Math.abs(p)<.1?2:1)+"%";
function dl(cur,prev,o={}){ // absolute + % always side by side
 if(prev==null||!WIN().hasC)return '<span class="flat">n/a</span>';
 const d=cur-prev,dec=o.dec??0;if(Math.abs(d)<(dec?Math.pow(10,-dec)/2:.5))return '<span class="flat">● 0'+(o.unit||"")+'</span>';
 const good=o.inv?d<0:d>0,arrow=good?"▲":"▼";
 const p=o.noPct?"":" ("+pctS(pct(cur,prev))+")";
 return `<span class="${good?"up":"down"}">${arrow} ${sign(d,dec)}${o.unit||""}${p}</span>`}
const posDl=(c,p)=>c==null||p==null?'<span class="flat">–</span>':dl(c,p,{inv:true,dec:1,noPct:true});

/* ---------- Data store. Each series is one page + keyword, sparse by day. ---------- */
let DB=null;
function indexDB(db){db.byPage=db.pages.map(()=>[]);db.byKw=db.kws.map(()=>[]);db.series.forEach((s,i)=>{db.byPage[s.p].push(i);db.byKw[s.k].push(i)});
 db.devices=db.devices||["mobile","desktop","tablet"];db.countries=db.countries||[];classify(db);return db}
function classify(db){prepSections(db.pages.filter(p=>!p.synthetic).map(p=>p.url));db.pages.forEach(p=>{p.section=p.synthetic?"Outside export":sectionOf(p.url);p.type=p.synthetic?"Outside export":typeOf(p.url)});
db.kws.forEach(k=>{k.brand=!k.synthetic&&isBrand(k.q);k.rival=!k.synthetic&&isRival(k.q)})}

/* ---------- App state and date logic ---------- */
const S={view:"overview",page:null,kw:null,stack:[],preset:"l28",from:null,to:null,cmp:"prev",cfrom:null,cto:null,section:"all",device:"all",country:"all",brand:"all",ptype:"all",gran:"d",m:{clicks:true,impressions:false,ctr:false,position:true},overlay:true,pop:false,kwTab:"moving",pageTab:"all",tables:{}};
const PRESETS={l7:"Last 7 days",l28:"Last 28 days",l3m:"Last 3 months",l6m:"Last 6 months",l12m:"Last 12 months",l16m:"Last 16 months",tw:"This week",lw:"Last week",tm:"This month",lm:"Last month",custom:"Custom range"};
const CMPS={prev:"Previous period",yoy:"Same period last year",wow:"Same days last week",mom:"Same days last month",custom:"Custom range",none:"No comparison"};
const weekday=d=>(dnDate(d).getUTCDay()+6)%7;
function monthsBack(d,m){const x=dnDate(d);const t=new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()-m,x.getUTCDate()));if(t.getUTCDate()!==x.getUTCDate())t.setUTCDate(0);return Math.floor(t/DMS)}
const monthStart=d=>{const x=dnDate(d);return Math.floor(Date.UTC(x.getUTCFullYear(),x.getUTCMonth(),1)/DMS)};
const monthEnd=d=>{const x=dnDate(d);return Math.floor(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+1,0)/DMS)};
function rangeFor(p){const e=DB.end;switch(p){case"l7":return[e-6,e];case"l28":return[e-27,e];case"l3m":return[monthsBack(e,3)+1,e];case"l6m":return[monthsBack(e,6)+1,e];case"l12m":return[monthsBack(e,12)+1,e];case"l16m":return[monthsBack(e,16)+1,e];
 case"tw":return[e-weekday(e),e];case"lw":{const m=e-weekday(e);return[m-7,m-1]}case"tm":return[monthStart(e),e];case"lm":{const l=monthStart(e)-1;return[monthStart(l),l]}
 default:return[S.from??e-27,S.to??e]}}
let _w=null;
/* Chart grouping follows the date range: up to 3 months daily, up to 13 months weekly, longer monthly. */
const GRAN=()=>{const L=WIN().len;return L<=92?"d":L<=400?"w":"m"};
function WIN(){const k=[DB.start,DB.end,S.preset,S.from,S.to,S.cmp,S.cfrom,S.cto].join();if(_w&&_w.k===k)return _w;
 let[a,b]=rangeFor(S.preset);a=Math.max(a,DB.start);b=Math.min(b,DB.end);if(b<a)b=a;const len=b-a+1;let ca=null,cb=null;
 if(S.cmp==="prev"){cb=a-1;ca=a-len}else if(S.cmp==="yoy"){ca=a-364;cb=b-364}else if(S.cmp==="wow"){ca=a-7;cb=b-7}else if(S.cmp==="mom"){ca=monthsBack(a,1);cb=monthsBack(b,1)}else if(S.cmp==="custom"){ca=S.cfrom;cb=S.cto}
 const hasC=ca!=null&&cb!=null&&ca>=DB.start&&cb<=DB.end&&cb>=ca;
 return _w={k,a,b,len,ca:hasC?ca:null,cb:hasC?cb:null,hasC,wanted:S.cmp!=="none",ai:a-DB.start,bi:b-DB.start,cai:hasC?ca-DB.start:-1,cbi:hasC?cb-DB.start:-1}}
const fkey=()=>[DB.meta?.site||"",WIN().k,S.section,S.device,S.country,S.brand,S.ptype,DB.series.length,DB.rev||0,S.brand!=="all"&&bdReady()?"bd":""].join("|");
function lb(arr,v){if(arr.length&&arr[arr.length-1]-arr[0]===arr.length-1){const o=v-arr[0];return o<0?0:o>arr.length?arr.length:o}let l=0,h=arr.length;while(l<h){const m=l+h>>1;arr[m]<v?l=m+1:h=m}return l}
function sum(s,a,b){let c=0,i=0,ps=0;if(a<0||b<a)return{c,i,ps};const st=lb(s.d,a),en=lb(s.d,b+1);for(let j=st;j<en;j++){const im=s.i[j];c+=s.c[j];i+=im;ps+=im*s.po[j]}return{c,i,ps}}
const devIdx=()=>DB.devices.indexOf(S.device), ctyIdx=()=>DB.countries.indexOf(S.country);
function fac(s,d,c){return(d<0?1:s.dv[d])*(c<0?1:s.cy[c])}
function brandOK(k){if(S.brand==="all")return true;const K=DB.kws[k];if(S.brand==="comp")return !!K.rival;return !K.synthetic&&(S.brand==="brand")===!!K.brand}
function pageOK(p){const P=DB.pages[p];return(S.section==="all"||P.section===S.section)&&(S.ptype==="all"||P.type===S.ptype)}
const mk=(x)=>({...x,pos:x.i>0?x.ps/x.i:null,pos0:x.i0>0?x.ps0/x.i0:null,ctr:x.i>0?x.c/x.i*100:0,ctr0:x.i0>0?x.c0/x.i0*100:0,dc:x.c-x.c0,di:x.i-x.i0});

/* Roll every page, keyword and section up for the current filters. Re-run only when filters change. */
let _r=null;
function roll(){const key=fkey();if(_r&&_r.key===key)return _r;const W=WIN(),d=devIdx(),cy=ctyIdx();
 const exact=S.brand!=="all"&&bdReady(),P=DB.pages.map(()=>({c:0,i:0,ps:0,c0:0,i0:0,ps0:0,kw:0})),K=DB.kws.map(()=>({c:0,i:0,ps:0,c0:0,i0:0,ps0:0,best:-1,bc:-1}));const T={c:0,i:0,ps:0,c0:0,i0:0,ps0:0};
 for(const s of DB.series){if(!brandOK(s.k)||!pageOK(s.p))continue;const f=fac(s,d,cy);if(!f)continue;const x=sum(s,W.ai,W.bi),y=W.hasC?sum(s,W.cai,W.cbi):{c:0,i:0,ps:0};
  const c=x.c*f,i=x.i*f,ps=x.ps*f,c0=y.c*f,i0=y.i*f,ps0=y.ps*f;(exact?[K[s.k]]:[P[s.p],K[s.k],T]).forEach(o=>{o.c+=c;o.i+=i;o.ps+=ps;o.c0+=c0;o.i0+=i0;o.ps0+=ps0});P[s.p].kw++;if(c>K[s.k].bc){K[s.k].bc=c;K[s.k].best=s.p}}
 if(exact)for(const s of BP.series){if(!pageOK(s.p))continue;const x=sum(s,W.ai,W.bi),y=W.hasC?sum(s,W.cai,W.cbi):{c:0,i:0,ps:0};[P[s.p],T].forEach(o=>{o.c+=x.c;o.i+=x.i;o.ps+=x.ps;o.c0+=y.c;o.i0+=y.i;o.ps0+=y.ps})}
 const pages=[],kws=[],secs=new Map();
 DB.pages.forEach((p,id)=>{if(p.synthetic||!pageOK(id)||(exact&&!(P[id].i||P[id].i0||P[id].c||P[id].c0)))return;const o=mk({...P[id],id,url:p.url,section:p.section,type:p.type,status:p.status,index:p.index,path:pathOf(p.url)});pages.push(o);
  const g=secs.get(p.section)||{name:p.section,c:0,i:0,ps:0,c0:0,i0:0,ps0:0,n:0};["c","i","ps","c0","i0","ps0"].forEach(f=>g[f]+=P[id][f]);g.n++;secs.set(p.section,g)});
 DB.kws.forEach((k,id)=>{const o=K[id];if(k.synthetic||o.c+o.i+o.c0+o.i0===0)return;kws.push(mk({...o,id,q:k.q,brand:k.brand,vol:k.vol,aio:k.aioFrom!=null||!!k.aioPresent,aioNew:!!k.aioNew,page:o.best}))});
 if(siteExact({kind:"site"})){const D=daily([],{kind:"site"});for(const k of["c","i","ps","c0","i0","ps0"])T[k]=D[k].reduce((a,b)=>a+b,0)}
 return _r={key,total:mk(T),pages,kws,sections:[...secs.values()].map(mk).sort((a,b)=>a.dc-b.dc)}}
function pathOf(u){try{const x=new URL(u);return x.pathname+x.search}catch(e){return u}}

/* ---------- Trend calculation with Daily / Weekly / Monthly buckets ---------- */
/* The daily series behind a chart or sparkline. Section lists are grouped once per filter change, not once per row. */
let _sl={key:null,by:null};
function scopeList(sc){const brand=S.brand!=="all"&&bdReady();if(sc.kind==="kw")return DB.byKw[sc.id].map(i=>DB.series[i]);
 if(sc.kind==="page")return brand?BP.byPage.get(sc.id)||[]:DB.byPage[sc.id].map(i=>DB.series[i]).filter(s=>brandOK(s.k));
 const all=()=>brand?BP.series.filter(s=>pageOK(s.p)):DB.series.filter(s=>brandOK(s.k)&&pageOK(s.p));if(!sc.section)return all();
 const key=fkey();if(_sl.key!==key){const by=new Map();for(const s of all()){const n=DB.pages[s.p].section;let a=by.get(n);if(!a)by.set(n,a=[]);a.push(s)}_sl={key,by}}return _sl.by.get(sc.section)||[]}
/* Live projects: with no filter, the site's totals and trend are Search Console's site figures. URL figures stay
   as Search Console reports them per URL, and those can add up to more than the site (one search can show two URLs). */
const siteExact=sc=>!!(DB.live&&DB.siteDaily&&sc&&sc.kind==="site"&&!sc.section&&S.section==="all"&&S.ptype==="all"&&(S.brand==="all"||bdReady()));
function siteRange(o,from,to,kC,kI,kP){if(S.brand!=="all"){const j=S.brand==="nonbrand"?4:1;for(let d=from;d<=to;d++){const r=BD.rows.get(d);if(!r)continue;kC[d-from]+=r[j];kI[d-from]+=r[j+1];kP[d-from]+=r[j+1]*r[j+2]}return}
 const L=DB.siteDaily;for(let d=from;d<=to;d++){const r=L.rows[d-L.start];if(!r)continue;kC[d-from]+=r[0];kI[d-from]+=r[1];kP[d-from]+=r[1]*r[2]}}
/* Query type filter (brand / non-brand): exact numbers from every keyword Google reports, computed in BigQuery:
   BD = the whole site per day, BP = every URL per day. The old view stays on screen until both have arrived. */
const BD={key:null,rows:null},BP={key:null,series:[],byPage:new Map()},BQ={busy:null,cache:new Map()};
const bdKey=()=>{const W=WIN();return[DB.meta?.site,dnIso(W.a),dnIso(W.b),W.hasC?dnIso(W.ca):"",W.hasC?dnIso(W.cb):"",S.brand==="comp"?"comp":S.brand,qTerms().join()].join("|")};
const bdReady=()=>!!(BD.rows&&DB&&DB.meta&&BD.key===bdKey());
const BDC=new Map();
function brandDaily(q){const k=JSON.stringify(q);if(!BDC.has(k)){if(BDC.size>20)BDC.delete(BDC.keys().next().value);BDC.set(k,apiCall("/api/gsc/brand_daily",q).catch(e=>{BDC.delete(k);throw e}))}return BDC.get(k)}
const datesQ=()=>{const W=WIN();return{site_url:DB.meta.site,start_date:dnIso(W.a),end_date:dnIso(W.b),compare_start:W.hasC?dnIso(W.ca):null,compare_end:W.hasC?dnIso(W.cb):null}};
/* Brand vs non-brand clicks for the whole website, from every keyword Google reports, plus the share Google hides. */
function brandCard(host){const q={...datesQ(),brand_terms:brandTerms()},W=WIN(),site=DB.meta.site;host.innerHTML=skeleton(5);
 brandDaily(q).then(j=>{if(!host.isConnected||DB?.meta?.site!==site)return;let b=0,b0=0,n=0,n0=0;for(const r of j.rows||[]){const d=toDn(r[0]);if(d>=W.a&&d<=W.b){b+=r[1];n+=r[4]}if(W.hasC&&d>=W.ca&&d<=W.cb){b0+=r[1];n0+=r[4]}}
  const t=Math.max(siteSum(W.a,W.b,0)||0,b+n),hid=t-b-n,sh=v=>t?v/t*100:0,row=(c,name,v,v0)=>`<div><span><i style="background:${c}"></i>${name}</span><span>${N(v)} <small>${sh(v).toFixed(0)}%</small> ${v0!=null&&W.hasC?dl(v,v0):""}</span></div>`;
  host.innerHTML=`<div class="split" aria-hidden="true"><i style="width:${sh(b)}%;background:var(--s1)"></i><i style="width:${sh(n)}%;background:var(--s2)"></i></div><div class="splitrows">${row("var(--s1)","Brand searches",b,b0)}${row("var(--s2)","Non-brand searches",n,n0)}${row("var(--line)","Hidden by Google (privacy)",hid)}</div><p class="note">Whole website. Brand words: ${esc(brandTerms().join(", ")||"none set")}</p>`})
 .catch(e=>{if(host.isConnected)host.innerHTML=`<p class="note">${esc(gscError(e))}</p>`})}
async function loadBrand(){const k=bdKey();if(BQ.busy===k)return;BQ.busy=k;busy(true);
 try{let hit=BQ.cache.get(k);if(!hit){const q={...datesQ(),brand_terms:qTerms()};
   const[a,b]=await Promise.all([brandDaily(q),apiCall("/api/gsc/brand_pages",{...q,brand:qMode()})]);hit=[a,b];BQ.cache.set(k,hit);if(BQ.cache.size>8)BQ.cache.delete(BQ.cache.keys().next().value)}
  if(BQ.busy!==k)return;const[a,b]=hit,m=new Map();for(const r of a.rows||[])m.set(toDn(r[0]),r);
  const off=toDn(b.start)-DB.start,even=[1/3,1/3,1/3],series=[],by=new Map();
  for(const[url,,str]of b.ents||[]){const p=pidOf(url);if(p<0||!str)continue;const d=[],c=[],im=[],po=[];for(const part of str.split(";")){const x=part.split(","),t=+x[0]+off;if(t<0||t>=DB.n)continue;d.push(t);c.push(+x[1]);im.push(+x[2]);po.push(+x[3])}
   if(d.length){const o={p,k:-1,d:Uint16Array.from(d),c:Float32Array.from(c),i:Float32Array.from(im),po:Float32Array.from(po),dv:even,cy:[]};series.push(o);by.set(p,[o])}}
  BD.rows=m;BD.key=k;BP.series=series;BP.byPage=by;BP.key=k;BQ.busy=null;busy(false);if(DB&&S.brand!=="all"&&bdKey()===k){_r=null;swap(render)}}
 catch(e){if(BQ.busy!==k)return;BQ.busy=null;busy(false);toast(gscError(e));S.brand="all";if(DB)render()}}
/* Share of the site's clicks that Google hides (anonymized searches): in neither the brand nor the non-brand group. */
function daily(list,sc){const W=WIN(),L=W.len,CL=W.hasC?W.cb-W.ca+1:0,L0=Math.max(L,CL),o={c:new Float64Array(L),i:new Float64Array(L),ps:new Float64Array(L),c0:new Float64Array(L0),i0:new Float64Array(L0),ps0:new Float64Array(L0)},dv=devIdx(),cy=ctyIdx();
 /* The comparison keeps all of its days (it can be longer than the selected dates), so its totals are complete. */
 if(siteExact(sc)){siteRange(o,W.a,W.b,o.c,o.i,o.ps);if(W.hasC)siteRange(o,W.ca,W.cb,o.c0,o.i0,o.ps0);return o}
 const add=(s,from,to,kC,kI,kP,base)=>{const f=fac(s,dv,cy);if(!f)return;const st=lb(s.d,from),en=lb(s.d,to+1);for(let j=st;j<en;j++){const t=s.d[j]-base;kC[t]+=s.c[j]*f;kI[t]+=s.i[j]*f;kP[t]+=s.i[j]*s.po[j]*f}};
 for(const s of list){add(s,W.ai,W.bi,o.c,o.i,o.ps,W.ai);if(W.hasC)add(s,W.cai,W.cbi,o.c0,o.i0,o.ps0,W.cai)}return o}
function buckets(){const W=WIN(),out=[];let d=W.a;while(d<=W.b){let e=d,s=d;
  if(GRAN()==="w"){s=d-weekday(d);e=Math.min(s+6,W.b)}else if(GRAN()==="m"){s=monthStart(d);e=Math.min(monthEnd(d),W.b)}
  const fullEnd=GRAN()==="w"?s+6:GRAN()==="m"?monthEnd(d):d;
  out.push({a:d,b:e,partial:GRAN()!=="d"&&(d>s||fullEnd>e)});d=e+1}return out}
function trend(sc){const D=daily(scopeList(sc),sc),W=WIN();return buckets().map(k=>{const r={...k,c:0,i:0,ps:0,c0:0,i0:0,ps0:0};for(let t=k.a-W.a;t<=k.b-W.a;t++){r.c+=D.c[t];r.i+=D.i[t];r.ps+=D.ps[t];r.c0+=D.c0[t];r.i0+=D.i0[t];r.ps0+=D.ps0[t]}
  r.clicks=r.c;r.impressions=r.i;r.ctr=r.i?r.c/r.i*100:null;r.position=r.i?r.ps/r.i:null;r.clicks0=W.hasC?r.c0:null;r.impressions0=W.hasC?r.i0:null;r.ctr0=r.i0?r.c0/r.i0*100:null;r.position0=r.i0?r.ps0/r.i0:null;return r})}

/* ---------- Generic data table: sort, search, paginate, export ---------- */
const INFO={clicks:"Google Search Console: clicks",impr:"Google Search Console: impressions",ctr:"Calculated from GSC: clicks ÷ impressions",pos:"Google Search Console: impression-weighted average position",kw:"Google Search Console: query",url:"Google Search Console: page",vol:"SEMrush: monthly search volume",aio:"SEMrush: AI Overview on the results page",status:"Crawl data: HTTP status and index directive",fluct:"Calculated from daily GSC position: highest minus lowest",why:"Generated from GSC, SEMrush and Ahrefs signals",sec:"Grouped by the first folder of the URL",type:"Worked out from words in the URL",rd:"Ahrefs: referring domains"};
const TABLES={};
function table(host,id,cols,rows,o={}){TABLES[id]={cols,rows,o};host.innerHTML=`<div class="phead"><div class="tools"><input type="search" id="q-${id}" aria-label="Search ${esc(o.title||"table")}" placeholder="${esc(o.ph||"Search")}"><button class="btn" data-export="${id}">Export CSV</button></div><span class="asof" id="count-${id}"></span></div><div class="tw" id="tw-${id}"></div><div class="pager" id="pg-${id}"></div>`;
 const st=S.tables[id]=S.tables[id]||{q:"",sort:o.sort,dir:o.dir||1,page:0,size:25};$("#q-"+id,host).value=st.q;$("#q-"+id,host).oninput=e=>{st.q=e.target.value;st.page=0;drawTable(id)};if(!o.remote)drawTable(id)}
function tableRows(id){const{cols,rows,o}=TABLES[id],st=S.tables[id];let x=rows;if(st.q){const q=st.q.toLowerCase(),f=o.searchKeys||["q","url"];x=x.filter(r=>f.some(k=>String(r[k]??"").toLowerCase().includes(q)))}
 const col=cols.find(c=>c.k===st.sort);if(col){const v=col.v||(r=>r[col.k]),d=st.dir;x=[...x].sort((a,b)=>{const p=v(a),q=v(b);if(p==null&&q==null)return 0;if(p==null)return 1;if(q==null)return-1;return(typeof p==="string"?p.localeCompare(q):p-q)*d})}return x}
/* Remote tables (every keyword of a live project): BigQuery sorts, searches and pages them. */
function rtable(host,id,cols,fetcher,o={}){table(host,id,cols,[],{...o,remote:true});TABLES[id].remote=fetcher;const q=$("#q-"+id,host);let t;q.oninput=e=>{S.tables[id].q=e.target.value;S.tables[id].page=0;clearTimeout(t);t=setTimeout(()=>drawTable(id),350)};drawTable(id)}
const skeleton=n=>`<div class="skel" aria-hidden="true">${"<i></i>".repeat(n)}</div>`;
async function drawRemote(id){const T=TABLES[id],st=S.tables[id],tw=$("#tw-"+id);if(!tw)return;const tok=T.tok=(T.tok||0)+1;const slow=setTimeout(()=>{if(tok!==T.tok||!$("#tw-"+id))return;if(tw.firstChild)tw.classList.add("dim");else tw.innerHTML=skeleton(12);$("#count-"+id).textContent="Loading…"},tw.firstChild?140:0);let r;try{r=await T.remote({search:st.q,sort:st.sort==="spark"?"c":st.sort,dir:st.dir,offset:st.page*st.size,limit:st.size})}catch(e){if(tok===T.tok&&$("#tw-"+id)){clearTimeout(slow);tw.classList.remove("dim");tw.innerHTML=`<p class="note" style="padding:12px">${esc(gscError(e))}</p>`;$("#count-"+id).textContent=""}return}clearTimeout(slow);
 if(tok!==T.tok||!$("#tw-"+id))return;tw.classList.remove("dim");if(!r.rows.length&&st.page>0&&r.total>0){st.page=0;return drawRemote(id)}T.rows=r.rows;paintTable(id,r.rows,r.total)}
function drawTable(id){if(TABLES[id].remote)return drawRemote(id);const st=S.tables[id],all=tableRows(id),pages=Math.max(1,Math.ceil(all.length/st.size));st.page=Math.min(st.page,pages-1);paintTable(id,all.slice(st.page*st.size,(st.page+1)*st.size),all.length)}
function paintTable(id,view,total){const cols=TABLES[id].cols.filter(c=>!c.hidden),st=S.tables[id],pages=Math.max(1,Math.ceil(total/st.size)),all={length:total},tw=$("#tw-"+id);if(!tw)return;
 tw.innerHTML=`<table><thead><tr>${cols.map(c=>`<th class="${c.t?"t":""}" data-sort="${id}:${c.k}" aria-sort="${st.sort===c.k?(st.dir>0?"ascending":"descending"):"none"}" tabindex="0"><span${c.i?` title="${esc(INFO[c.i])}"`:""}>${esc(c.h)}</span>${st.sort===c.k?(st.dir>0?" ↑":" ↓"):""}</th>`).join("")}</tr></thead><tbody>${view.length?view.map(r=>`<tr>${cols.map(c=>`<td class="${c.t?"t":""} ${c.u?"u":""}">${c.r?c.r(r):esc(r[c.k])}</td>`).join("")}</tr>`).join(""):`<tr><td class="t" colspan="${cols.length}">No rows match this search or filter.</td></tr>`}</tbody></table>`;
 $("#count-"+id).textContent=N(all.length)+" rows";
 $("#pg-"+id).innerHTML=`<span>Showing ${all.length?N(st.page*st.size+1):0} to ${N(Math.min(all.length,(st.page+1)*st.size))} of ${N(all.length)}</span><span class="row"><label>Rows <select data-size="${id}" aria-label="Rows per page">${[25,50,100,250].map(n=>`<option ${n===st.size?"selected":""}>${n}</option>`).join("")}</select></label><button class="btn" data-pg="${id}:-1" ${st.page?"":"disabled"}>Previous</button><span>Page ${N(st.page+1)} of ${N(pages)}</span><button class="btn" data-pg="${id}:1" ${st.page<pages-1?"":"disabled"}>Next</button></span>`}
async function exportCsv(id){const{cols}=TABLES[id],st=S.tables[id];let rows;if(TABLES[id].remote){toast("Preparing the export…");try{rows=(await TABLES[id].remote({search:st.q,sort:st.sort==="spark"?"c":st.sort,dir:st.dir,offset:0,limit:100000})).rows}catch(e){toast(gscError(e));return}}else rows=tableRows(id);const cell=v=>{if(v==null)return"";if(typeof v==="number")return String(Math.round(v*100)/100);let s=String(v);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
 const ex=cols.filter(c=>!c.noCsv),csv=[ex.map(c=>cell(c.h)).join(","),...rows.map(r=>ex.map(c=>cell(c.x?c.x(r):c.v?c.v(r):r[c.k])).join(","))].join("\n"),W=WIN(),filename=`${id}-${dnIso(W.a)}-to-${dnIso(W.b)}.csv`;
 try{
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2e3);toast("Exported "+N(rows.length)+" rows")}
 catch(e){toast(e&&e.code==="declined"?"Export cancelled":"This view cannot save files. Open the dashboard in a browser tab and try again.")}}

/* ---------- Sparklines follow the Daily / Weekly / Monthly toggle ---------- */
/* Long ranges are grouped into at most SPARK_POINTS averaged buckets so the line stays readable in a
   small cell at any date range; the colour compares the average of the second half with the first half. */
const SPARK_POINTS=24;
function roll0(sc){const R=roll();if(sc.kind==="page"){const p=R.pages.find(x=>x.id===sc.id);return p?p.c0:0}if(sc.kind==="kw"){const k=R.kws.find(x=>x.id===sc.id);return k?k.c0:0}if(sc.kind==="section"){const g=R.sections.find(x=>x.name===sc.section);return g?g.c0:0}return R.total.c0}
function sparkPoints(t){if(t.length<=SPARK_POINTS)return t;const g=Math.ceil(t.length/SPARK_POINTS),o=[];for(let i=0;i<t.length;i+=g){const s=t.slice(i,i+g);o.push(s.reduce((a,b)=>a+b,0)/s.length)}return o}
function sparkTone(t){const h=Math.max(1,Math.floor(t.length/2)),avg=a=>a.reduce((x,y)=>x+y,0)/a.length;return avg(t.slice(-h))>=avg(t.slice(0,h))?"var(--good)":"var(--bad)"}
/* Line colour matches the change number next to it: red when clicks fell against the comparison period,
   green when they rose, grey when nothing changed or there were no clicks at all. */
function spark(sc,c0){const tr=trend(sc),W=WIN(),t=sparkPoints(tr.map(x=>x.clicks)),w=84,h=22;if(t.length<2)return"";const mx=Math.max(...t,1),mn=Math.min(...t),flat=Math.max(...t)===mn,rg=mx-mn||1,pts=t.map((v,i)=>[(i/(t.length-1))*(w-4)+2,flat?h/2:h-3-((v-mn)/rg)*(h-6)]);
 const C=tr.reduce((a,x)=>a+x.c,0),C0=W.hasC?(c0!=null?c0:roll0(sc)):null;
 const ln=pts.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" "),l=pts[pts.length-1],tone=C0!=null?(Math.round(C)===Math.round(C0)?"var(--ink-3)":C>C0?"var(--good)":"var(--bad)"):flat?"var(--ink-3)":sparkTone(t);
 return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Clicks trend"><polygon points="2,${h} ${ln} ${l[0].toFixed(1)},${h}" fill="${tone}" opacity=".13"/><polyline points="${ln}" fill="none" stroke="${tone}" stroke-width="1.5" stroke-linejoin="round"/><circle cx="${l[0].toFixed(1)}" cy="${l[1].toFixed(1)}" r="2" fill="${tone}"/></svg>`}

/* ---------- Trend chart ---------- */
const METRICS={clicks:{n:"Clicks",c:"--s1",f:v=>N(v),ax:compact},impressions:{n:"Impressions",c:"--s3",f:v=>N(v),ax:compact},ctr:{n:"CTR",c:"--s4",f:v=>v==null?"–":v.toFixed(2)+"%",ax:v=>v.toFixed(1)+"%"},position:{n:"Position",c:"--s2",f:v=>v==null?"–":v.toFixed(1),ax:v=>v.toFixed(1),inv:true}};
let CHARTS=[];
function chartPanel(host,sc,o={}){const id="c"+CHARTS.length;host.innerHTML=`<div class="phead"><h2>${esc(o.title||"Trend")}</h2><div class="tools"><span class="row" role="group" aria-label="Metrics">${Object.entries(METRICS).map(([k,m])=>`<button class="mt" data-metric="${k}" aria-pressed="${!!S.m[k]}"><i style="background:var(${m.c})"></i>${m.n}</button>`).join("")}</span><button class="mt" data-overlay aria-pressed="${S.overlay}"><i style="background:repeating-linear-gradient(90deg,var(--ink-2) 0 3px,transparent 3px 5px)"></i>Comparison</button></div></div><div class="chart" id="${id}"></div><p class="note" id="${id}-n"></p>`;
 const c={id,sc,o};CHARTS.push(c);drawChart(c)}
function drawChart(c){const el=document.getElementById(c.id);if(!el)return;const data=trend(c.sc),W=WIN(),w=Math.max(280,el.clientWidth),h=el.clientHeight||290,active=Object.keys(METRICS).filter(k=>S.m[k]);const pad={l:54,r:active.length>1?54:14,t:18,b:28},iw=w-pad.l-pad.r,ih=h-pad.t-pad.b,css=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
 if(!active.length){el.innerHTML='<p class="note">Turn on at least one metric to draw the chart.</p>';return}
 const x=i=>pad.l+(data.length>1?i/(data.length-1)*iw:iw/2),sc={};active.forEach(k=>{const vals=[];data.forEach(d=>{if(d[k]!=null)vals.push(d[k]);if(d[k+"0"]!=null)vals.push(d[k+"0"])/* counted even when Comparison is hidden, so the scale and the main lines never move */});let mn=vals.length?Math.min(...vals):0,mx=vals.length?Math.max(...vals):1;if(k==="position"){const p=Math.max(.3,(mx-mn)*.12);mn=Math.max(1,mn-p);mx+=p}else{mn=0;mx=mx*1.08||1}if(mx===mn)mx=mn+1;sc[k]={mn,mx,y:v=>METRICS[k].inv?pad.t+(v-mn)/(mx-mn)*ih:pad.t+ih-(v-mn)/(mx-mn)*ih}});
 const grid=[0,.25,.5,.75,1],A=active[0],B=active[1];let g="";grid.forEach(t=>{const y=pad.t+t*ih;g+=`<line x1="${pad.l}" x2="${w-pad.r}" y1="${y}" y2="${y}" stroke="var(--line)" stroke-width="1"/>`;const lab=(k,anchor,px)=>{const s=sc[k],v=METRICS[k].inv?s.mn+t*(s.mx-s.mn):s.mx-t*(s.mx-s.mn);return `<text x="${px}" y="${y+4}" text-anchor="${anchor}" font-size="11" fill="var(--ink-3)">${METRICS[k].ax(v)}</text>`};g+=lab(A,"end",pad.l-6);if(B)g+=lab(B,"start",w-pad.r+6)});
 g+=`<text x="4" y="11" font-size="10" fill="var(--ink-3)">${METRICS[A].n}</text>`;if(B)g+=`<text x="${w-4}" y="11" text-anchor="end" font-size="10" fill="var(--ink-3)">${METRICS[B].n}${METRICS[B].inv?" (lower is better)":""}</text>`;
 /* Axis labels at a regular step, so no month (or week/day) is skipped unevenly; monthly charts label every month when it fits. */
 const step=Math.max(1,Math.ceil(data.length/Math.max(2,Math.floor(iw/(GRAN()==="m"?46:86)))));for(let i=0;i<data.length;i+=step){const anchor=i===0?"start":i===data.length-1?"end":"middle";g+=`<text x="${x(i)}" y="${h-8}" text-anchor="${anchor}" font-size="11" fill="var(--ink-3)">${esc(bLabel(data[i]))}</text>`}
 const dayX=d=>{const idx=data.findIndex(b=>d>=b.a&&d<=b.b);return idx<0?null:x(idx)};
 parseUpdates().forEach(u=>{const ux=u.day>=W.a&&u.day<=W.b?dayX(u.day):null;if(ux!=null)g+=`<line x1="${ux}" x2="${ux}" y1="${pad.t}" y2="${pad.t+ih}" stroke="var(--gold)" stroke-dasharray="2 3" stroke-width="1.5"/><text x="${Math.min(ux+4,w-pad.r-120)}" y="${pad.t+ih-6}" font-size="10.5" fill="var(--gold)">${esc(u.name)}</text>`});
 const path=(k,sfx)=>{let dd="",on=false;data.forEach((b,i)=>{const v=b[k+sfx];if(v==null){on=false;return}dd+=(on?"L":"M")+x(i).toFixed(1)+" "+sc[k].y(v).toFixed(1);on=true});return dd};
 active.forEach(k=>{if(S.overlay&&W.hasC)g+=`<path d="${path(k,"0")}" fill="none" stroke="var(${METRICS[k].c})" stroke-width="1.5" stroke-dasharray="4 4" opacity=".62" class="cmpline"/>`});
 active.forEach(k=>{g+=`<path d="${path(k,"")}" fill="none" stroke="var(${METRICS[k].c})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;data.forEach((b,i)=>{if(b.partial&&b[k]!=null)g+=`<circle cx="${x(i)}" cy="${sc[k].y(b[k])}" r="4" fill="var(--surface)" stroke="var(${METRICS[k].c})" stroke-width="2"/>`})});
 el.innerHTML=`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Trend chart for ${esc(active.map(k=>METRICS[k].n).join(", "))}">${g}<g class="hv"></g><rect class="hit" x="${pad.l}" y="${pad.t}" width="${iw}" height="${ih}" fill="transparent"/></svg><div class="tip" hidden></div>`;
 const hv=$(".hv",el),tip=$(".tip",el),hit=$(".hit",el);
 const move=e=>{const bx=el.getBoundingClientRect(),px=(e.clientX-bx.left)*(w/bx.width),i=Math.max(0,Math.min(data.length-1,Math.round((px-pad.l)/iw*(data.length-1||1)))),b=data[i];let m=`<line x1="${x(i)}" x2="${x(i)}" y1="${pad.t}" y2="${pad.t+ih}" stroke="var(--ink-3)"/>`;active.forEach(k=>{if(b[k]!=null)m+=`<circle cx="${x(i)}" cy="${sc[k].y(b[k])}" r="4.5" fill="var(${METRICS[k].c})" stroke="var(--surface)" stroke-width="2"/>`});hv.innerHTML=m;
  const shift=b.a-W.a,ca=W.hasC?W.ca+shift:null,cb=W.hasC?W.ca+(b.b-W.a):null;tip.innerHTML=`<b>${esc(rangeLabel(b.a,b.b))}${b.partial?" (incomplete)":""}</b>`+active.map(k=>`<div><span>${METRICS[k].n}</span><b>${METRICS[k].f(b[k])}</b></div>`).join("")+(S.overlay&&W.hasC?`<span style="opacity:.8">vs ${esc(rangeLabel(ca,cb))}</span>`+active.map(k=>`<div><span>${METRICS[k].n}</span><span>${METRICS[k].f(b[k+"0"])}</span></div>`).join(""):"");tip.hidden=false;const tw=tip.offsetWidth,lx=(x(i)/w)*bx.width;tip.style.left=Math.max(0,lx+12+tw>bx.width?lx-tw-12:lx+12)+"px";tip.style.top="8px"};
 hit.onpointermove=move;hit.onpointerdown=move;hit.onpointerleave=()=>{hv.innerHTML="";tip.hidden=true};
 const notes=[];if(data.some(b=>b.partial))notes.push("Hollow points are incomplete weeks or months.");if(S.overlay&&W.hasC)notes.push("Dotted line: "+rangeLabel(W.ca,W.cb)+".");$("#"+c.id+"-n").textContent=notes.join(" ")}
/* Year on the start date only when it differs from the end date ("15 Dec 2025 to 15 Jun 2026"). */
const rangeLabel=(a,b)=>a===b?dLabel(a):dLabel(a,dnDate(a).getUTCFullYear()!==dnDate(b).getUTCFullYear())+" to "+dLabel(b);
function bLabel(b){if(GRAN()==="m"){const x=dnDate(b.a);return MON[x.getUTCMonth()]+" "+String(x.getUTCFullYear()).slice(2)}return dLabel(b.a,false)}

/* ---------- Shared view blocks ---------- */
/* ---------- ProtoAI insights: the only written analysis on the page ----------
   Whole website: written automatically for the default dates and the first date change. A section, filter, page or
   keyword: a saved insight is shown if there is one, otherwise a "Generate insight" button, so tokens are only spent
   when someone asks. */
const AI={seen:new Set(),got:new Map(),state:new Map(),on:null};
const aiWhole=k=>k.section==="all"&&k.ptype==="all"&&k.brand==="all"&&!k.page&&!k.kw;
function aiKey(){const W=WIN(),pg=S.view==="page",kw=S.view==="kw",sub=pg||kw;return{site:DB.meta.site,start:dnIso(W.a),end:dnIso(W.b),cstart:W.hasC?dnIso(W.ca):"",cend:W.hasC?dnIso(W.cb):"",fresh:W.b>DB.end-4?dnIso(DB.end):"",
 section:sub?"all":S.section,ptype:sub?"all":S.ptype,brand:kw?"all":S.brand,page:pg?DB.pages[S.page].url:"",kw:kw?DB.kws[S.kw].q:""}}
function aiScope(k){if(k.kw)return`Only the keyword "${k.kw}"`;const b={brand:"brand searches",nonbrand:"non-brand searches",comp:"competitor searches"}[k.brand];
 if(k.page)return`Only the page ${pathOf(k.page)}${b?", "+b:""}`;const x=[k.section!=="all"&&`the "${k.section}" section`,k.ptype!=="all"&&`"${k.ptype}" pages`,b].filter(Boolean);return x.length?"Only "+x.join(", "):"The whole website"}
async function aiSummary(k,T){const W=WIN(),R=roll(),f=v=>v==null?null:+(+v).toFixed(1),
 row=p=>({page:p.path||pathOf(p.url),section:p.section,clicks:N(p.c),before:N(p.c0),change:sign(p.dc),impressions:N(p.i),impressions_before:N(p.i0),ctr:(+p.ctr||0).toFixed(2)+"%",ctr_before:(+p.ctr0||0).toFixed(2)+"%",avg_position:f(p.pos),position_before:f(p.pos0)}),
 krow=x=>({keyword:x.q,brand:isBrand(x.q),clicks:N(x.c),before:N(x.c0),change:sign(x.dc),impressions:N(x.i),impressions_before:N(x.i0),avg_position:f(x.pos),position_before:f(x.pos0)}),
 out={website:CFG.client||DB.meta.site,scope:aiScope(k),period:rangeLabel(W.a,W.b),compared_with:W.hasC?rangeLabel(W.ca,W.cb):"no comparison",
  totals:{clicks:N(T.c),clicks_before:N(T.c0),clicks_change:sign(T.dc)+" ("+pctS(pct(T.c,T.c0))+")",impressions:N(T.i),impressions_before:N(T.i0),ctr:T.ctr.toFixed(2)+"%",ctr_before:T.ctr0.toFixed(2)+"%",avg_position:f(T.pos),avg_position_before:f(T.pos0)},
  google_updates_in_period:parseUpdates().filter(u=>u.day>=(W.hasC?W.ca:W.a)&&u.day<=W.b).map(u=>u.name+", "+dLabel(u.day))};
 if(k.kw){out.urls_ranking=DB.byKw[S.kw].map(i=>{const s=DB.series[i],a=sum(s,W.ai,W.bi),b=W.hasC?sum(s,W.cai,W.cbi):{c:0,i:0,ps:0};return mk({url:DB.pages[s.p].url,section:DB.pages[s.p].section,...a,c0:b.c,i0:b.i,ps0:b.ps})}).sort((a,b)=>b.i-a.i).slice(0,8).map(row);return out}
 const whole=aiWhole(k),filtered=k.section!=="all"||k.ptype!=="all";
 if(whole){const y=siteYoY(W);if(y!=null&&W.hasC)out.impressions_change_same_dates_last_year=pctS(y)}
 if(!filtered){const o=k.page?{page:k.page}:{},get=x=>kwApi({tab:"all",search:"",offset:0,...o,...x}).then(r=>r.rows.map(kwRow));
  const[lose,gain,near]=await Promise.all([get({sort:"dc",dir:1,limit:10}),get({sort:"dc",dir:-1,limit:8}),get({sort:"i",dir:-1,limit:8,tab:"near"})]);
  out.biggest_keyword_drops=lose.filter(x=>x.dc<0).map(krow);out.biggest_keyword_gains=gain.filter(x=>x.dc>0).map(krow);out.near_page_one_keywords=near.map(krow)}
 if(k.page){out.section=DB.pages[S.page].section;return out}
 const pg=R.pages;out.biggest_page_drops=[...pg].filter(p=>p.dc<0).sort((a,b)=>a.dc-b.dc).slice(0,6).map(row);out.biggest_page_gains=[...pg].filter(p=>p.dc>0).sort((a,b)=>b.dc-a.dc).slice(0,6).map(row);
 out.high_impressions_low_ctr_pages=[...pg].filter(p=>p.i>200).sort((a,b)=>(b.i*.03-b.c)-(a.i*.03-a.c)).slice(0,5).map(row);
 if(k.section==="all")out.biggest_section_changes=[...R.sections].sort((a,b)=>Math.abs(b.dc)-Math.abs(a.dc)).slice(0,6).map(g=>({section:g.name,clicks:N(g.c),before:N(g.c0),change:sign(g.dc)}));
 return out}
const aiPost=body=>fetch("api/insight",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(r=>r.json());
/* Look for a saved insight first; write a new one only when allowed (write). */
async function aiStart(k,T,write){const kk=JSON.stringify(k),set=x=>{AI.state.set(kk,x);aiPaint(kk)};
 try{let j=null;if(!AI.state.has(kk)){set("checking");j=await aiPost({key:k,generate:false})}
  if(j&&j.enabled!=null)AI.on=j.enabled;
  if(j&&j.status==="missing"&&AI.on===false){set("off");return}
  if(!j||(j.status==="missing"&&write)){if(!DB||S.view==="ga4"||S.view==="pages"||S.view==="keywords"||JSON.stringify(aiKey())!==kk){AI.state.delete(kk);return}set("writing");const sum=await aiSummary(k,T);if(aiWhole(k)&&g4Has()){const g=await g4Load();if(g&&g.connected)sum.ga4=g4Summary(g)}j=await aiPost({key:k,summary:sum,generate:true,update:AI.got.has(kk)})}
  if(j.status==="saved"||j.status==="new"){AI.got.set(kk,j);set("done")}else{if(AI.got.has(kk))toast("The insight could not be updated right now");set(AI.got.has(kk)?"done":j.status==="missing"?"ask":j.status==="off"?"off":"error")}}
 catch(e){set(AI.got.has(kk)?"done":"error")}}
function aiWhen(t){const d=new Date(t);return isNaN(d)?t:d.toLocaleString("en-IN",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})}
function aiBody(kk){const st=AI.state.get(kk),rec=AI.got.get(kk),btn=t=>`<button class="btn primary" data-aigen="1">${t}</button>`;
 if(rec)return `<ul class="ai-points">${rec.points.map(x=>`<li>${esc(x)}</li>`).join("")}</ul><p class="ai-foot">${rec.status==="new"?"Just written":"Saved"}${rec.created?" "+esc(aiWhen(rec.created)):""} · from ${rec.ga4?"Search Console + GA4 data":"Search Console data"}</p>${st==="writing"?'<p class="ai-old">ProtoAI is updating this insight…</p>':rec.outdated?`<div class="ai-old"><span>The data was updated after this was written, so some numbers can differ slightly.</span>${rec.enabled?'<button class="btn" data-aigen="1">Update insight</button>':""}</div>`:""}`;
 if(st==="none")return '<p class="ai-line">There is no Search Console data for this selection, so there is nothing to analyse.</p>';
 if(st==="ask")return `<div class="ai-ask"><span>Get ProtoAI’s analysis of this view.</span>${btn("Generate insight")}</div>`;
 if(st==="error")return `<div class="ai-ask"><span>The insight could not be written right now.</span>${btn("Try again")}</div>`;
 if(st==="off")return '<p class="ai-line">No saved insight for this view. ProtoAI’s key is not set up on this copy, so it cannot write a new one here.</p>';
 return `<div class="ai-load"><p class="ai-line">${st==="writing"?"ProtoAI is writing the insight…":"Looking for a saved insight…"}</p>${skeleton(4)}</div>`}
function aiPaint(kk){const b=$("#aiBox");if(b&&b.dataset.kk===kk)b.lastElementChild.innerHTML=aiBody(kk)}
let AIT=null;
function insightHTML(T){const k=aiKey(),kk=JSON.stringify(k);AIT=T;let write=false;if(aiWhole(k)){AI.seen.add(kk);write=AI.seen.size<=2}
 if(!(T.c||T.i||T.c0||T.i0))AI.state.set(kk,"none");else if(!AI.state.has(kk))setTimeout(()=>{if(!AI.state.has(kk))aiStart(k,T,write)},0);
 return `<section class="panel ai-box" id="aiBox" data-kk="${esc(kk)}" aria-live="polite"><span class="ai-tag">ProtoAI insight</span><div>${aiBody(kk)}</div></section>`}
/* Small trend line under each number: green = better than the comparison dates, red = worse, grey = no change. Position is
   drawn like the big chart, so up is always better. */
function kpiSpark(t,k,good){let v=t.map(x=>k==="ctr"?(x.i?x.c/x.i:null):k==="pos"?(x.i?-x.ps/x.i:null):x[k]).filter(x=>x!=null);if(v.length<2)return'<svg class="kspark" aria-hidden="true"></svg>';const g=Math.ceil(v.length/60),o=[];for(let i=0;i<v.length;i+=g){const a=v.slice(i,i+g);o.push(a.reduce((x,y)=>x+y,0)/a.length)}v=o;
 const w=160,h=30,lo=Math.min(...v),r=Math.max(...v)-lo,pts=v.map((y,i)=>`${(i/Math.max(1,v.length-1)*w).toFixed(1)},${(r?h-2-(y-lo)/r*(h-4):h/2).toFixed(1)}`).join(" ");
 return `<svg class="kspark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="var(--${good==null?"ink-3":good?"good":"bad"})" stroke-width="1.75" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`}
function kpisHTML(T,sc={kind:"site"}){const t=trend(sc),hc=WIN().hasC,up=(a,b,e)=>!hc||a==null||b==null||Math.abs(a-b)<e?null:a>b,c=(n,src,v,dl_,k,good)=>`<div class="kpi"><span title="${esc(src)}">${n}</span><b>${v}</b><em>${dl_}</em>${kpiSpark(t,k,good)}</div>`;
 return `<section class="kpis" aria-label="Key metrics">${c("Clicks",INFO.clicks,N(T.c),dl(T.c,T.c0),"c",up(T.c,T.c0,.5))}${c("Impressions",INFO.impr,N(T.i),dl(T.i,T.i0),"i",up(T.i,T.i0,.5))}${c("CTR",INFO.ctr,T.ctr.toFixed(2)+"%",dl(T.ctr,T.ctr0,{dec:2,unit:" pts"}),"ctr",up(T.ctr,T.ctr0,.005))}${c("Average position",INFO.pos,T.pos==null?"–":T.pos.toFixed(1),posDl(T.pos,T.pos0),"pos",T.pos==null||T.pos0==null?null:up(T.pos0,T.pos,.05))}</section>`}
const go=(type,id,txt,title)=>`<button class="lnk" data-go="${type}:${id}" title="${esc(title||txt)}">${esc(txt)}</button>`;

function pageCols(){;return[{k:"path",h:"URL",t:1,u:1,i:"url",r:r=>go("page",r.id,r.path,r.url),x:r=>r.url},{k:"section",h:"Section",t:1,i:"sec",r:r=>`<button class="lnk" data-sec="${esc(r.section)}">${esc(r.section)}</button>`},{k:"type",h:"Type",t:1,i:"type"},{k:"spark",h:"Trend",noCsv:1,r:r=>spark({kind:"page",id:r.id},r.c0),v:r=>r.c},{k:"c",h:"Clicks",i:"clicks",r:r=>N(r.c)},{k:"dc",h:"Clicks Δ",i:"clicks",r:r=>dl(r.c,r.c0)},{k:"i",h:"Impr.",i:"impr",r:r=>N(r.i)},{k:"di",h:"Impr. Δ",i:"impr",r:r=>dl(r.i,r.i0)},{k:"ctr",h:"CTR",i:"ctr",r:r=>r.ctr.toFixed(2)+"%"},{k:"pos",h:"Pos.",i:"pos",r:r=>r.pos==null?"–":r.pos.toFixed(1)},{k:"dp",h:"Pos. Δ",i:"pos",v:r=>r.pos!=null&&r.pos0!=null?r.pos-r.pos0:null,r:r=>posDl(r.pos,r.pos0)}]}
const kwLink=r=>r.id>=0?go("kw",r.id,r.q):`<button class="lnk" data-kwq="${esc(r.q)}" title="${esc(r.q)}">${esc(r.q)}</button>`;
function kidOf(q){if(!DB._kid){DB._kid=new Map();DB.kws.forEach((k,i)=>{if(!k.synthetic)DB._kid.set(k.q,i)})}const i=DB._kid.get(q);return i==null?-1:i}
function pidOf(u){if(!DB._pid){DB._pid=new Map();DB.pages.forEach((p,i)=>{if(!p.synthetic)DB._pid.set(p.url,i)})}const i=DB._pid.get(u);return i==null?-1:i}
const KWC=new Map();
function kwApi(o){const W=WIN(),q={site_url:DB.meta.site,start_date:dnIso(W.a),end_date:dnIso(W.b),compare_start:W.hasC?dnIso(W.ca):null,compare_end:W.hasC?dnIso(W.cb):null,brand:qMode(),brand_terms:qTerms(),...o},k=JSON.stringify(q);
 if(!KWC.has(k)){if(KWC.size>150)KWC.delete(KWC.keys().next().value);KWC.set(k,apiCall("/api/gsc/keywords",q).catch(e=>{KWC.delete(k);throw e}))}return KWC.get(k)}
const kwRow=([q,url,c,i,pos,c0,i0,pos0])=>{const id=kidOf(q),k=id>=0?DB.kws[id]:null;return mk({id,q,url,page:url?pidOf(url):-1,c,i,ps:pos==null?0:pos*i,c0,i0,ps0:pos0==null?0:pos0*i0,brand:isBrand(q),vol:k?k.vol:null,aio:!!(k&&(k.aioFrom!=null||k.aioPresent)),aioNew:!!(k&&k.aioNew)})};
/* Opening a keyword that is not in the project's loaded history: fetch its daily history on every URL, add it,
   and take those clicks out of each URL's "(Other and anonymized queries)" row so totals stay the same. */
async function openKw(q){let id=kidOf(q);if(id>=0)return nav("kw",{kw:id});if(PROJ.busy)return;PROJ.busy=true;busy(true);try{const r=await apiCall("/api/gsc/keyword_history",{site_url:DB.meta.site,query:q,start_date:dnIso(DB.start),end_date:dnIso(DB.end)}),off=toDn(r.start)-DB.start,even=[1/3,1/3,1/3];
  id=DB.kws.length;DB.kws.push({id,q,vol:null,smPos:null,smPrev:null,kd:null,aioPresent:false,aioNew:false,aioFrom:null,comp:null,synthetic:false,brand:isBrand(q),rival:isRival(q)});DB.byKw.push([]);DB._kid.set(q,id);
  for(const[url,,str]of r.ents||[]){let p=pidOf(url);if(p<0){p=DB.pages.length;DB.pages.push({id:p,url,status:200,index:"indexable",rd:null,rd0:null,synthetic:false,section:sectionOf(url),type:typeOf(url)});DB.byPage.push([]);DB._pid.set(url,p)}
   const ds=[],cs=[],is=[],ps=[];for(const part of(str||"").split(";")){if(!part)continue;const x=part.split(","),d=+x[0]+off;if(d<0||d>=DB.n)continue;ds.push(d);cs.push(+x[1]);is.push(+x[2]);ps.push(+x[3])}if(!ds.length)continue;
   const rest=DB.byPage[p].map(i=>DB.series[i]).find(s=>DB.kws[s.k].synthetic);if(rest)for(let j=0;j<ds.length;j++){const t=lb(rest.d,ds[j]);if(t<rest.d.length&&rest.d[t]===ds[j]){const ri=rest.i[t],w=ri*rest.po[t]-is[j]*ps[j],ni=Math.max(0,ri-is[j]);rest.c[t]=Math.max(0,rest.c[t]-cs[j]);rest.i[t]=ni;if(ni>0)rest.po[t]=Math.min(100,Math.max(1,w/ni))}}
   const sIdx=DB.series.length;DB.series.push({p,k:id,d:Uint16Array.from(ds),c:Float32Array.from(cs),i:Float32Array.from(is),po:Float32Array.from(ps),dv:even,cy:[]});DB.byPage[p].push(sIdx);DB.byKw[id].push(sIdx)}
  DB.rev=(DB.rev||0)+1;_r=null;PROJ.busy=false;busy(false);nav("kw",{kw:id})}catch(e){PROJ.busy=false;busy(false);toast(gscError(e))}}
function kwCols(){return[{k:"q",h:"Keyword",t:1,u:1,i:"kw",r:kwLink},{k:"page",h:"Top URL",t:1,u:1,i:"url",v:r=>r.page>=0?pathOf(DB.pages[r.page].url):r.url||"",x:r=>r.page>=0?DB.pages[r.page].url:r.url||"",r:r=>r.page>=0?go("page",r.page,pathOf(DB.pages[r.page].url),DB.pages[r.page].url):r.url?esc(pathOf(r.url)):"–"},{k:"spark",h:"Trend",noCsv:1,r:r=>r.id>=0?spark({kind:"kw",id:r.id},r.c0):'<span class="flat">–</span>',v:r=>r.c},{k:"pos",h:"Pos.",i:"pos",r:r=>r.pos==null?"–":r.pos.toFixed(1)},{k:"pos0",h:"Prev.",i:"pos",r:r=>r.pos0==null?"–":r.pos0.toFixed(1)},{k:"dp",h:"Change",i:"pos",v:r=>r.pos!=null&&r.pos0!=null?r.pos-r.pos0:null,r:r=>posDl(r.pos,r.pos0)},{k:"c",h:"Clicks",i:"clicks",r:r=>N(r.c)},{k:"dc",h:"Clicks Δ",i:"clicks",r:r=>dl(r.c,r.c0)},{k:"i",h:"Impr.",i:"impr",r:r=>N(r.i)},{k:"di",h:"Impr. Δ",i:"impr",r:r=>dl(r.i,r.i0)}]}
/* Bars: on the Overview only the 10 biggest movers (all sections are in the Sections tab). */
function barsHTML(R,top){const all=R.sections,secs=top?[...all].sort((a,b)=>Math.abs(b.dc)-Math.abs(a.dc)).slice(0,top).sort((a,b)=>a.dc-b.dc):all,mx=Math.max(1,...secs.map(s=>Math.abs(s.dc)));return `<div class="bars">${secs.map(s=>{const w=Math.abs(s.dc)/mx*50,good=s.dc>=0;return `<button class="bar ${S.section===s.name?"on":""}" data-sec="${esc(s.name)}" title="${esc(s.name)}: ${N(s.c0)} to ${N(s.c)} clicks"><span>${esc(s.name)}</span><span class="track"><i style="${good?"left:50%":"right:50%"};width:${w}%;background:var(--${good?"good":"bad"})"></i></span><span class="v">${dl(s.c,s.c0)}</span></button>`}).join("")}</div>${top&&all.length>top?`<p class="note"><button class="lnk" data-view="sections">See all ${N(all.length)} sections</button></p>`:""}`}
function secCols(){return[{k:"name",h:"Section",t:1,i:"sec",r:r=>`<button class="lnk" data-sec="${esc(r.name)}">${esc(r.name)}</button>`},{k:"n",h:"URLs",r:r=>N(r.n)},{k:"spark",h:"Trend",noCsv:1,r:r=>spark({kind:"section",section:r.name},r.c0),v:r=>r.c},{k:"c",h:"Clicks",i:"clicks",r:r=>N(r.c)},{k:"dc",h:"Clicks Δ",i:"clicks",r:r=>dl(r.c,r.c0)},{k:"i",h:"Impr.",i:"impr",r:r=>N(r.i)},{k:"di",h:"Impr. Δ",i:"impr",r:r=>dl(r.i,r.i0)},{k:"ctr",h:"CTR",i:"ctr",r:r=>r.ctr.toFixed(2)+"%"},{k:"pos",h:"Pos.",i:"pos",r:r=>r.pos==null?"–":r.pos.toFixed(1)},{k:"dp",h:"Pos. Δ",i:"pos",v:r=>r.pos!=null&&r.pos0!=null?r.pos-r.pos0:null,r:r=>posDl(r.pos,r.pos0)}]}
function metaBar(crumbs){const W=WIN();return `<div class="meta"><div class="crumbs">${S.stack.length?'<button data-back>← Back</button><span>·</span>':""}${crumbs.map((c,i)=>i===crumbs.length-1?`<span class="cur">${esc(c.n)}</span>`:`<button data-crumb="${esc(c.to)}">${esc(c.n)}</button><span>→</span>`).join("")}</div><span class="asof">${esc(rangeLabel(W.a,W.b))}${W.hasC?" vs "+esc(rangeLabel(W.ca,W.cb)):""} · Data as of ${dLabel(DB.end)} · Source: ${S.view==="ga4"?"Google Analytics 4":"Google Search Console"}</span></div>`}

/* ---------- Project selector: live Search Console properties ---------- */
const GSC_SERVER="host:searchconsole-ai",ROW_BATCH=5000;
const PROJ={list:null,q:"",msg:"",busy:false,token:0,raw:new Map(),dbs:new Map()};
const siteLabel=s=>String(s||"").replace(/^sc-domain:/,"").replace(/^https?:\/\//,"").replace(/\/$/,"");
/* Default brand words when the project has none saved: the website's main name (khanacademy for hi.khanacademy.org,
   axis for axis.bank.in) plus the project name, each also with spaces / hyphens / no spaces ("angel one", "angelone"). */
const BRAND_TLDS=new Set("com org net in co io ai uk us au ie de fr eu ca gov ac edu bank biz info app dev me tv cc xyz fans store shop online site tech cloud live world global studio agency digital media".split(" "));
function defaultBrand(meta){const host=siteLabel(meta.site).split("/")[0].toLowerCase().replace(/^www\./,""),parts=host.split(".").filter(Boolean);while(parts.length>1&&BRAND_TLDS.has(parts[parts.length-1]))parts.pop();
 const out=new Set(),add=t=>{t=String(t||"").toLowerCase().trim();if(t.length<3)return;out.add(t);if(/[\s_-]/.test(t)){out.add(t.replace(/[\s_-]+/g,""));out.add(t.replace(/[\s_-]+/g," "));out.add(t.replace(/[\s_-]+/g,"-"))}};
 add(parts[parts.length-1]);const n=String(meta.client||"").replace(/\.(com|in|org|net|co|io)(\.[a-z]{2})?$/i,"");if(n&&!n.includes(".")&&!n.includes("/"))add(n);return[...out].join(",")}
function baseCfg(meta,sem){const stem=siteLabel(meta.site).split("/")[0].replace(/^www\./,"").split(".")[0],own=meta.cfg||{};return{client:meta.client||stem,domain:meta.domain,sections:own.sections||"",types:own.types||"Home=^/?$\nCalculator=calculator\nNews=/news/\nBlog / article=/blog|/article|/knowledge|/learn|/guide|/resources/|/insights/|/wiki|how-to|what-is\nProduct=/products?/|/shop/|/item/|/p/\nCategory=/category/|/categories/|/collections/|/c/\nAccount and sign-up=login|signin|sign-in|signup|sign-up|register|account|open-.*account\nSupport and contact=/support|/help|/faq|/contact|/customer-care\nCareers=/careers?|/jobs\nAbout and legal=/about|/privacy|/terms|/disclaimer|/investor",competitors:own.competitors||(sem?.competitors||[]).map(c=>c[0]).join("\n"),brand:own.brand||defaultBrand(meta),numberFormat:own.numberFormat||"in",threshold:10,updates:own.updates||""}}
/* Live data: the tool's own backend serves the client data from BigQuery in the same shape the
   Search Console connector used, so the loading, the engine and every view stay unchanged. */
async function apiCall(url,body){const r=await fetch(url,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{});let j=null;try{j=await r.json()}catch(e){}if(!r.ok)throw{code:(j&&j.code)||"server_unavailable",message:(j&&j.error)||("HTTP "+r.status)};return j}
function expandRows(p){if(!p||!p.compact)return p;const D=p.dates,P=p.pages,Q=p.queries;p.rows=p.rows.map(r=>{const o={date:D[r[0]],clicks:r[3],impressions:r[4],position:r[5]};if(r[1]>=0)o.page=P[r[1]];if(r[2]>=0)o.query=Q[r[2]];return o});return p}
const API_CLIENT={async callTool(server,tool,args){if(tool==="list_properties"){const p=await apiCall("/api/projects");PROJ.info=new Map((p.properties||[]).map(x=>[x.site_url,{enabled:x.enabled!==false,name:x.name,settings:x.settings||{},status:x.status||"ready",progress:x.progress,loadedTo:x.loaded_to,ga4:x.has_ga4,hasData:x.has_data!==false}]));return{payload:p}}if(tool==="get_advanced_search_analytics")return{payload:expandRows(await apiCall("/api/gsc/query",args))};throw{code:"tool_error",message:"Unsupported request: "+tool}}};
async function gscClient(){return API_CLIENT}
function gscError(e){const c=e&&e.code;if(c==="server_not_connected")return(("BigQuery is not connected here yet, so no websites can be loaded."));if(c==="needs_reauth")return"Reconnect Search Console, then try again.";if(c==="not_in_manifest"||c==="approval_required"||c==="consent_required")return"Allow Search Console access for this dashboard, then try again.";if(c==="cancelled")return"The Search Console request was cancelled.";if(c==="server_unavailable")return"BigQuery did not respond. Check the BigQuery sign-in on this computer (gcloud auth application-default login), then try again.";if(c==="tool_error"){const t=String(e.message||"");return"The data could not be loaded: "+t.slice(0,180)}return"Search Console could not be reached. Try again."}
async function listProjects(){if(PROJ.list)return;PROJ.msg="";const m=await gscClient();if(!m){PROJ.msg=(("BigQuery is not connected here yet, so no websites can be loaded."));return}try{const r=await m.callTool(GSC_SERVER,"list_properties",{},{cache:{staleTime:36e5,gcTime:864e5}}),p=r.payload||{},ok=p.connection_confirmation?.available_site_urls||(p.properties||[]).filter(x=>x.permission_level!=="siteUnverifiedUser").map(x=>x.site_url);PROJ.list=[...new Set(ok)].sort((a,b)=>((PROJ.info?.get(a)?.status||"ready")!=="ready")-((PROJ.info?.get(b)?.status||"ready")!=="ready")||siteLabel(a).localeCompare(siteLabel(b)))}catch(e){PROJ.msg=gscError(e)}}
function activateProject(db){DB=db;CFG=db.cfg;AI.seen.clear();KWC.clear();PROJ.q="";_r=null;_w=null;Object.assign(S,{view:"overview",page:null,kw:null,stack:[],preset:"l28",from:null,to:null,cmp:"prev",cfrom:null,cto:null,section:"all",device:"all",country:"all",brand:"all",ptype:"all",kwTab:"moving",pageTab:"all",tables:{},pop:false});render();scrollMain(0)}
async function gscRows(m,site,dimensions,start_date,end_date,row_limit,start_row){const r=await m.callTool(GSC_SERVER,"get_advanced_search_analytics",{site_url:site,start_date,end_date,dimensions,type:"web",data_state:"all",row_limit,start_row,fetch_all:false},{cache:{staleTime:864e5,gcTime:6048e5}}),p=r.payload;if(!p||typeof p!=="object"||!Array.isArray(p.rows))throw{code:"tool_error",message:typeof p==="string"?p:"unexpected response"};return p}
function demoNotice(p){for(const k of Object.keys(p||{}))if(/demo/i.test(k)){const v=p[k];return typeof v==="string"?v:(v&&v.message)||"This connector returned a synthetic sample."}return ""}
/* Page and keyword detail covers the same window as the site totals (16 months); it was 56 days in the connector version. */
function buildProject(site,raw){const end=toDn(raw.daily[raw.daily.length-1].date),first=toDn(raw.daily[0].date),start=first,span=end-start,dm=new Map(raw.daily.map(r=>[toDn(r.date),r])),daily=[];for(let d=first;d<=end;d++){const r=dm.get(d);daily.push(r?[r.clicks,r.impressions,r.position]:[0,0,0])}
 const urls=[],pid=new Map(),P=u=>{let i=pid.get(u);if(i==null){i=urls.length;pid.set(u,i);urls.push(u)}return i},kws=["(Other and anonymized queries)"],kid=new Map(),K=q=>{let i=kid.get(q);if(i==null){i=kws.length;kid.set(q,i);kws.push(q)}return i},key=(p,d)=>p*1000+d,series=[];
 /* Packed rows from the server: [url, keyword|null, "day,clicks,impr,pos;..."] with days counted from its own start. */
 const each=(pk,fn)=>{const off=toDn(pk.start)-start;for(const[pg,q,str]of pk.ents||[]){const ds=[],cs=[],is=[],ps=[];if(str)for(const part of str.split(";")){const x=part.split(","),d=+x[0]+off;if(d<0||d>span)continue;ds.push(d);cs.push(+x[1]);is.push(+x[2]);ps.push(+x[3])}fn(pg,q,ds,cs,is,ps)}};
 const qd=new Map();let qc=0;
 each(raw.queries,(pg,q,ds,cs,is,ps)=>{if(!ds.length)return;const p=P(pg),k=K(q);series.push([p,k,ds,cs,is,ps]);for(let j=0;j<ds.length;j++){const kk=key(p,ds[j]),e=qd.get(kk)||[0,0,0];e[0]+=cs[j];e[1]+=is[j];e[2]+=is[j]*ps[j];qd.set(kk,e);qc+=cs[j]}});
 const sd=Array.from({length:span+1},()=>[0,0,0]),used=new Set();
 /* Each URL's clicks not covered by its listed keywords become its "(Other and anonymized queries)" row. */
 each(raw.pages,(pg,q,ds,cs,is,ps)=>{const p=P(pg),rd=[],rc=[],ri=[],rp=[];for(let j=0;j<ds.length;j++){const d=ds[j],kk=key(p,d),a=qd.get(kk);let c=cs[j],i=is[j],w=is[j]*ps[j];if(a){used.add(kk);c=Math.max(c,a[0]);if(a[1]>i){i=a[1];w=a[2]}}sd[d][0]+=c;sd[d][1]+=i;sd[d][2]+=w;const ac=a?a[0]:0,ai=a?a[1]:0,aw=a?a[2]:0,oc=Math.max(0,c-ac),oi=Math.max(0,i-ai);if(oi>0||oc>0){rd.push(d);rc.push(oc);ri.push(Math.max(oi,oc));rp.push(Math.min(100,Math.max(1,oi>0?(w-aw)/oi:(i?w/i:1))))}}if(rd.length)series.push([p,0,rd,rc,ri,rp])});
 for(const[kk,a]of qd)if(!used.has(kk)){const d=kk%1000;sd[d][0]+=a[0];sd[d][1]+=a[1];sd[d][2]+=a[2]}
 const outside=urls.length,od=[],oc_=[],oi_=[],op=[];let ct=0,pc=0;for(let d=0;d<=span;d++){const r=dm.get(start+d);if(!r)continue;ct+=r.clicks;pc+=Math.min(r.clicks,sd[d][0]);const c=Math.max(0,r.clicks-sd[d][0]),i=Math.max(0,r.impressions-sd[d][1]);if(i>0||c>0){od.push(d);oc_.push(c);oi_.push(Math.max(i,c));op.push(Math.min(100,Math.max(1,i>0?(r.position*r.impressions-sd[d][2])/i:r.position)))}}if(od.length)series.push([outside,0,od,oc_,oi_,op]);
 const label=siteLabel(site),info=PROJ.info?.get(site)||{},meta={site,domain:label,client:info.name||label.split("/")[0].replace(/^www\./,""),cfg:info.settings||{},start:dnIso(start),end:dnIso(end),coverage:{pageClicks:ct?+(pc/ct*100).toFixed(1):0,queryClicks:ct?+(qc/ct*100).toFixed(1):0},urls:urls.length,keywords:kws.length-1,notice:raw.notice||""};return{meta,dailyStart:dnIso(first),daily,pages:[...urls,"(Clicks Google does not assign to a URL)"],kws,series}}
function projectLoading(site,step){const n=+(/Step (\d)/.exec(step)||[0,1])[1];if(!$("#pload")){$("#main").innerHTML=`<section class="panel" id="pload"><span class="label">Opening</span><p class="lead">${esc(PROJ.info?.get(site)?.name||siteLabel(site))}</p><p class="lead-sub" role="status"></p><div class="pbar"><i></i></div></section><section class="panel">${skeleton(9)}</section>`;scrollTo(0,0)}$("#pload .lead-sub").textContent=step;$("#pload .pbar i").style.width=[8,20,55][n-1]+"%"}
const OPENED=new Set();function sayOpened(site){if(OPENED.has(site))return;OPENED.add(site);fetch("api/opened",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({site})}).catch(()=>{})}
async function switchProject(site){if(DB?.meta?.site===site)return;sayOpened(site);if(PROJ.dbs.has(site)){PROJ.token++;swap(()=>activateProject(PROJ.dbs.get(site)));return}const token=++PROJ.token,back=DB,m=await gscClient();if(token!==PROJ.token)return;if(!m){toast((("BigQuery is not connected here yet, so no websites can be loaded.")));return}
 try{projectLoading(site,"Step 1 of 3: site trend");const to=dnIso(Math.floor(Date.now()/DMS)-1),from=dnIso(monthsBack(Math.floor(Date.now()/DMS)-1,17)+1),a=await gscRows(m,site,"date",from,to,600,0);if(token!==PROJ.token)return;if(!a.rows.length)throw{code:"empty"};const e=toDn(a.rows[a.rows.length-1].date),st=a.rows[0].date,en=dnIso(e);projectLoading(site,"Step 2 of 3: every URL (big sites take up to a minute)");const b=await gscRows(m,site,"date,page",st,en,ROW_BATCH,0);if(token!==PROJ.token)return;projectLoading(site,"Step 3 of 3: keyword history");const c=await gscRows(m,site,"date,page,query",st,en,ROW_BATCH,0);if(token!==PROJ.token)return;
  const raw={daily:a.rows,pages:b,queries:c,st,en,notice:demoNotice(a)},db=loadReal(buildProject(site,raw));db.cfg=CFG;db.live=true;PROJ.dbs.set(site,db);swap(()=>activateProject(db))}
 catch(err){if(token!==PROJ.token)return;CFG=back?.cfg||CFG;DB=back;render();toast(err&&err.code==="empty"?siteLabel(site)+" has no Search Console data for this period.":gscError(err))}}
/* push(...rows) overflows the call stack for very large batches, so append in a loop. */

/* ---------- Crawl and index evidence ---------- */

/* ---------- Real-data helpers ---------- */
function siteSum(a,b,k){const L=DB.siteDaily;if(a<L.start||b>=L.start+L.rows.length)return null;let x=0;for(let d=a;d<=b;d++)x+=L.rows[d-L.start][k];return x}
function siteYoY(W){if(!DB.siteDaily)return null;const a=siteSum(W.a-364,W.b-364,1),b=siteSum(W.ca-364,W.cb-364,1);return a==null||b==null?null:pct(a,b)}
function drawLong(el){const L=DB.siteDaily,W=WIN(),wk=[];let d=L.start+((7-weekday(L.start))%7);for(;d+6<L.start+L.rows.length;d+=7){let c=0;for(let j=0;j<7;j++)c+=L.rows[d+j-L.start][0];wk.push({a:d,b:d+6,c})}if(wk.length<2){el.hidden=true;return}
 const cur=siteSum(W.a,W.b,0),ly=siteSum(W.a-364,W.b-364,0);el.innerHTML=`<div class="phead"><h2>16-month organic clicks, weekly${S.brand!=="all"||S.section!=="all"||S.ptype!=="all"?" (whole site, filters not applied)":""}</h2><span class="asof">${ly!=null?`Selected period vs last year: ${dl(cur,ly).replace(/^<span class="flat">n\/a<\/span>$/,"n/a")}`:"Last year comparison unavailable"}</span></div><div class="chart" id="longc" style="height:200px"></div><p class="note">Full Search Console totals. URL and keyword detail covers ${dLabel(DB.start)} to ${dLabel(DB.end)}.</p>`;
 const c=$("#longc",el),w=Math.max(280,c.clientWidth),h=200,p={l:54,r:12,t:10,b:26},iw=w-p.l-p.r,ih=h-p.t-p.b,mx=Math.max(...wk.map(x=>x.c))*1.06,x=i=>p.l+i/(wk.length-1)*iw,y=v=>p.t+ih-v/mx*ih;let g="";[0,.5,1].forEach(t=>{const yy=p.t+t*ih;g+=`<line x1="${p.l}" x2="${w-p.r}" y1="${yy}" y2="${yy}" stroke="var(--line)"/><text x="${p.l-6}" y="${yy+4}" text-anchor="end" font-size="11" fill="var(--ink-3)">${compact(mx*(1-t))}</text>`});
 /* One label per month, at the first week that starts in it; every 2nd/3rd month if they would crowd. */
 const ms=[];wk.forEach((k,i)=>{const q=dnDate(k.a),key=q.getUTCFullYear()*12+q.getUTCMonth();if(!ms.length||ms[ms.length-1].key!==key)ms.push({key,i,q})});
 const every=Math.max(1,Math.ceil(ms.length/Math.max(2,Math.floor(iw/48))));let lastX=-99;ms.forEach((m,j)=>{if(j%every)return;const xx=x(m.i);if(xx-lastX<46)return;lastX=xx;const anchor=xx<p.l+20?"start":xx>w-p.r-20?"end":"middle";g+=`<text x="${xx}" y="${h-7}" text-anchor="${anchor}" font-size="11" fill="var(--ink-3)">${MON[m.q.getUTCMonth()]} ${String(m.q.getUTCFullYear()).slice(2)}</text>`});
 const i0=wk.findIndex(k=>k.b>=W.a),i1=wk.reduce((m,k,i)=>k.a<=W.b?i:m,-1);if(i0>=0&&i1>=i0)g+=`<rect x="${x(i0)}" y="${p.t}" width="${Math.max(2,x(i1)-x(i0))}" height="${ih}" fill="var(--s2)" opacity=".13"/>`;
 const line=wk.map((k,i)=>`${i?"L":"M"}${x(i).toFixed(1)} ${y(k.c).toFixed(1)}`).join("");g+=`<path d="${line} L${x(wk.length-1)} ${p.t+ih} L${p.l} ${p.t+ih}Z" fill="var(--s1)" opacity=".1"/><path d="${line}" fill="none" stroke="var(--s1)" stroke-width="2"/>`;
 c.innerHTML=`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Weekly organic clicks over 16 months">${g}<g class="hv"></g><rect class="hit" x="${p.l}" y="${p.t}" width="${iw}" height="${ih}" fill="transparent"/></svg><div class="tip" hidden></div>`;const hv=$(".hv",c),tip=$(".tip",c),hit=$(".hit",c),mv=e=>{const b=c.getBoundingClientRect(),px=(e.clientX-b.left)*(w/b.width),i=Math.max(0,Math.min(wk.length-1,Math.round((px-p.l)/iw*(wk.length-1)))),k=wk[i];hv.innerHTML=`<line x1="${x(i)}" x2="${x(i)}" y1="${p.t}" y2="${p.t+ih}" stroke="var(--ink-3)"/><circle cx="${x(i)}" cy="${y(k.c)}" r="4.5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/>`;tip.innerHTML=`<b>${esc(rangeLabel(k.a,k.b))}</b><div><span>Clicks</span><b>${N(k.c)}</b></div>`;tip.hidden=false;const tw=tip.offsetWidth,lx=x(i)/w*b.width;tip.style.left=Math.max(0,lx+12+tw>b.width?lx-tw-12:lx+12)+"px";tip.style.top="8px"};hit.onpointermove=mv;hit.onpointerdown=mv;hit.onpointerleave=()=>{hv.innerHTML="";tip.hidden=true}}
function loadReal(x){CFG=baseCfg(x.meta,x.semrush);
 const even=[1/3,1/3,1/3],start=toDn(x.meta.start),end=toDn(x.meta.end),pages=x.pages.map((url,id)=>({id,url,status:200,index:"indexable",rd:null,rd0:null,synthetic:url.startsWith("(")})),kws=x.kws.map((q,id)=>{const m=x.semrush?.kws?.[id],mv=x.semrush?.moves?.[id];return{id,q,vol:m?m[0]:null,smPos:m?m[1]:null,smPrev:m?m[2]:null,kd:m?m[3]:null,aioPresent:!!(m&&m[4]),aioNew:!!(m&&m[5]),aioFrom:null,comp:mv?{name:mv,day:0}:null,synthetic:q.startsWith("(")}}),series=x.series.map(([p,k,d,c,i,po])=>({p,k,d:Uint16Array.from(d),c:Float32Array.from(c),i:Float32Array.from(i),po:Float32Array.from(po),dv:even,cy:[]}));
 if(x.crawl){pages.forEach(p=>{if(p.synthetic)return;p.crawled=true;const c=x.crawl.pages?.[p.id],g=x.crawl.inspected?.[p.id];if(c){if(c.s!=null)p.status=c.s;if(c.n)p.index="noindex";p.redirect=c.l||null;p.canonical=c.c||null;p.noCanonical=!!c.nc}if(g)p.insp={coverage:g[0],last:g[1],google:g[2],declared:g[3]}})}
 return indexDB({crawl:x.crawl||null,demo:false,sampled:true,noDev:true,start,n:end-start+1,end,pages,kws,series,countries:[],devices:["mobile","desktop","tablet"],siteDaily:{start:toDn(x.dailyStart),rows:x.daily},meta:x.meta,semrush:x.semrush||null,sources:{gsc:"Connected",semrush:x.semrush?"Connected":"Not loaded",ahrefs:"Not loaded"}})}

/* ---------- Views ---------- */
/* The 5 pages that lost and the 5 that gained the most clicks. */
function moversHTML(pages){if(!WIN().hasC)return '<p class="note">Turn on a comparison to see which pages moved.</p>';const L=pages.filter(p=>p.dc<0).sort((a,b)=>a.dc-b.dc).slice(0,5),G=pages.filter(p=>p.dc>0).sort((a,b)=>b.dc-a.dc).slice(0,5),mx=Math.max(1,...[...L,...G].map(p=>Math.abs(p.dc))),
 li=p=>`<button class="mover" data-go="page:${p.id}" title="${esc(p.url)}"><span class="mv-u">${esc(p.path)}</span><span class="mv-v">${dl(p.c,p.c0)}</span><i style="width:${(Math.abs(p.dc)/mx*100).toFixed(1)}%;background:var(--${p.dc>0?"good":"bad"})"></i></button>`,
 col=(t,a,none)=>`<div><span class="label">${t}</span>${a.length?a.map(li).join(""):`<p class="note">${none}</p>`}</div>`;
 return `<div class="movers">${col("Losing clicks",L,"No pages lost clicks.")}${col("Gaining clicks",G,"No pages gained clicks.")}</div>`}
function vOverview(m){const R=roll();m.innerHTML=metaBar([{n:"Overview"}])+insightHTML(R.total)+kpisHTML(R.total)+`<section class="panel" id="ch"></section>${DB.siteDaily?'<section class="panel" id="long"></section>':""}<div class="grid2"><section class="panel"><div class="phead"><h2>Clicks change by section</h2><span class="asof">Biggest changes · click a bar to filter</span></div>${barsHTML(R,10)}</section><section class="panel"><div class="phead"><h2>Brand vs non-brand clicks</h2></div><div id="bsplit"></div></section></div><section class="panel"><div class="phead"><h2>Biggest page moves</h2><button class="lnk" data-view="pages">See all ${N(R.pages.length)} pages</button></div>${moversHTML(R.pages)}</section><section class="panel"><div class="phead"><h2>All URLs (${N(R.pages.length)})</h2>${pageTabs()}</div><div id="tbl"></div></section>`;
 chartPanel($("#ch",m),{kind:"site"},{title:"Organic traffic trend"});if(DB.siteDaily)drawLong($("#long",m));brandCard($("#bsplit",m));table($("#tbl",m),"urls",pageCols(),filterPages(R.pages),{title:"URLs",ph:"Search all URLs",sort:"dc",dir:S.pageTab==="up"?-1:1,searchKeys:["url"]})}
/* Decline alert: clicks fell by at least CFG.threshold %. Fewer than 10 clicks before is too small to judge. */
const isAlert=r=>WIN().hasC&&r.c0>=10&&(r.c0-r.c)/r.c0*100>=CFG.threshold;

function pageTabs(){const al=roll().pages.filter(isAlert).length;return `<div class="tabs" role="group" aria-label="URL filter">${[["all","All"],["down","Declining"],["alert",`Down ${CFG.threshold}%+ (${N(al)})`],["up","Growing"],["zero","Zero traffic"]].map(([k,n])=>`<button data-ptab="${k}" class="${S.pageTab===k?"on":""}">${n}</button>`).join("")}</div>`}
function filterPages(p){return S.pageTab==="down"?p.filter(x=>x.dc<0):S.pageTab==="alert"?p.filter(isAlert):S.pageTab==="up"?p.filter(x=>x.dc>0):S.pageTab==="zero"?p.filter(x=>x.i===0):p}
/* Sections tab shows one table at a time: all sections, or (after clicking a section) only that section's URLs. */
function vSections(m){const R=roll(),on=S.section!=="all";m.innerHTML=metaBar(on?[{n:"Overview",to:"overview"},{n:"Sections",to:"section:all"},{n:S.section}]:[{n:"Overview",to:"overview"},{n:"Sections"}])+insightHTML(R.total)+(on?kpisHTML(R.total)+'<section class="panel" id="ch"></section>'+`<section class="panel"><div class="phead"><h2>${esc(S.section)} URLs (${N(R.pages.length)})</h2>${pageTabs()}</div><div id="tbl"></div></section>`:`<section class="panel"><div class="phead"><h2>All sections (${N(R.sections.length)})</h2><span class="asof">Click a section to see its URLs</span></div><div id="sec"></div></section>`);
 if(on){chartPanel($("#ch",m),{kind:"site"},{title:S.section+" trend"});table($("#tbl",m),"section-urls",pageCols(),filterPages(R.pages),{title:"URLs",ph:"Search URLs",sort:"dc",dir:S.pageTab==="up"?-1:1,searchKeys:["url"]})}
 else table($("#sec",m),"sections",secCols(),R.sections,{title:"sections",ph:"Search sections",sort:"dc",dir:1,searchKeys:["name"]})}
function vPages(m){const R=roll();m.innerHTML=metaBar([{n:"Overview",to:"overview"},{n:"Pages"}])+`<section class="panel"><div class="phead"><h2>All URLs (${N(R.pages.length)})</h2>${pageTabs()}</div><div id="tbl"></div></section>`;table($("#tbl",m),"pages",pageCols(),filterPages(R.pages),{title:"URLs",ph:"Search all URLs",sort:"dc",dir:S.pageTab==="up"?-1:1,searchKeys:["url"]})}
/* The URL tabs (Declining, Growing ...) only change the table, so the rest of the page stays still. */
function setPageTab(t){S.pageTab=t;const id={overview:"urls",sections:"section-urls",pages:"pages"}[S.view],st=S.tables[id];if(!st)return;Object.assign(st,{page:0,sort:"dc",dir:t==="up"?-1:1});TABLES[id].rows=filterPages(roll().pages);$$("[data-ptab]").forEach(b=>b.classList.toggle("on",b.dataset.ptab===t));drawTable(id)}
const KTABS=[["moving","Moving"],["up","Improved"],["down","Declined"],["new","New"],["lost","Lost"],["near","Close to page 1"],["left","Left top 10"],["all","All"]];
const kSort=t=>t==="near"?{sort:"i",dir:-1}:{sort:"dc",dir:t==="up"||t==="new"?-1:1};
function vKeywords(m){m.innerHTML=metaBar([{n:"Overview",to:"overview"},{n:"Keywords"}])+`<section class="panel"><div class="phead"><h2>Keyword rankings</h2><div class="tabs" role="group" aria-label="Keyword group">${KTABS.map(([k,n])=>`<button data-ktab="${k}" class="${S.kwTab===k?"on":""}">${n} <span class="kc" data-kc="${k}"></span></button>`).join("")}</div></div><div id="tbl"></div><p class="note">Every keyword Google reports for these dates. Searches Google hides for privacy are not listed by name.</p></section>`;
 rtable($("#tbl",m),"keywords",kwCols(),async o=>{const tab=S.kwTab,r=await kwApi({...o,tab});KTABS.forEach(([k])=>{const e=$(`[data-kc="${k}"]`);if(e)e.textContent="("+N(r.counts[k])+")"});return{rows:r.rows.map(kwRow),total:r.counts[tab]}},{title:"keywords",ph:"Search all keywords",...kSort(S.kwTab),searchKeys:["q"]})}
function setKwTab(t){S.kwTab=t;Object.assign(S.tables.keywords,{page:0,...kSort(t)});$$("[data-ktab]").forEach(b=>b.classList.toggle("on",b.dataset.ktab===t));drawTable("keywords")}
function fluct(s,W){const st=lb(s.d,W.ai),en=lb(s.d,W.bi+1);let lo=Infinity,hi=-Infinity;for(let j=st;j<en;j++){if(s.i[j]>0){if(s.po[j]<lo)lo=s.po[j];if(s.po[j]>hi)hi=s.po[j]}}return hi>=lo?hi-lo:null}
function vPage(m){const P=DB.pages[S.page],W=WIN(),list=scopeList({kind:"page",id:S.page}),T={c:0,i:0,ps:0,c0:0,i0:0,ps0:0};for(const s of list){const a=sum(s,W.ai,W.bi),b=W.hasC?sum(s,W.cai,W.cbi):{c:0,i:0,ps:0};T.c+=a.c;T.i+=a.i;T.ps+=a.ps;T.c0+=b.c;T.i0+=b.i;T.ps0+=b.ps}const tt=mk(T);
 const http=/^https?:\/\//i.test(P.url),cols=[{k:"q",h:"Keyword",t:1,u:1,i:"kw",r:r=>DB.kws[r.id].synthetic?`<span class="flat" title="Google hides these queries or they fall outside the export">${esc(r.q)}</span>`:go("kw",r.id,r.q)},{k:"spark",h:"Trend",noCsv:1,r:r=>DB.kws[r.id].synthetic?"–":spark({kind:"kw",id:r.id},r.c0),v:r=>r.c},{k:"dc",h:"Clicks lost / gained",i:"clicks",r:r=>dl(r.c,r.c0)},{k:"c",h:"Clicks",i:"clicks",r:r=>N(r.c)},{k:"di",h:"Impr. lost / gained",i:"impr",r:r=>dl(r.i,r.i0)},{k:"i",h:"Impr.",i:"impr",r:r=>N(r.i)},{k:"pos",h:"Pos.",i:"pos",r:r=>r.pos==null?"–":r.pos.toFixed(1)},{k:"pos0",h:"Prev.",i:"pos",r:r=>r.pos0==null?"–":r.pos0.toFixed(1)},{k:"dp",h:"Change",i:"pos",v:r=>r.pos!=null&&r.pos0!=null?r.pos-r.pos0:null,r:r=>posDl(r.pos,r.pos0)},{k:"fluct",h:"Fluctuation",i:"fluct",r:r=>r.fluct==null?"–":r.fluct.toFixed(1)+" pos"}];
 m.innerHTML=metaBar([{n:"Overview",to:"overview"},{n:P.section,to:"section:"+P.section},{n:pathOf(P.url)}])+`<div class="row" style="justify-content:space-between"><h1>${esc(pathOf(P.url))}</h1><span class="row"><span class="pill n">${esc(P.type)}</span>${http&&!DB.demo?`<a class="btn" href="${esc(P.url)}" target="_blank" rel="noopener noreferrer">Open live page ↗</a>`:""}</span></div>`+insightHTML(tt)+kpisHTML(tt,{kind:"page",id:S.page})+`<section class="panel" id="ch"></section><section class="panel"><div class="phead"><h2 id="kwh">Keywords </h2><span class="asof">Sorted by impact on clicks</span></div><div id="tbl"></div><p class="note" id="anon"></p></section>`;
 chartPanel($("#ch",m),{kind:"page",id:S.page},{title:"Page trend"});
 cols[0].r=kwLink;cols[1].r=r=>r.id>=0?spark({kind:"kw",id:r.id},r.c0):'<span class="flat">–</span>';const mine=new Map(DB.byPage[S.page].map(i=>[DB.series[i].k,DB.series[i]]));
 rtable($("#tbl",m),"live-page-"+S.page,cols,async o=>{const r=await kwApi({...o,page:P.url,tab:"all"}),h=$("#kwh");if(h)h.textContent=`Keywords (${N(r.counts.all)})`;const a=$("#anon");if(a&&!o.search){const hc=Math.max(0,tt.c-r.totals.c);a.textContent=hc>0?`${N(hc)} of this URL's ${N(tt.c)} clicks (${Math.round(hc/Math.max(1,tt.c)*100)}%) came from searches Google hides for privacy, so they are not listed by keyword.`:""}
  return{rows:r.rows.map(x=>{const o2=kwRow(x),s=o2.id>=0?mine.get(o2.id):null;o2.fluct=s?fluct(s,W):null;return o2}),total:r.counts.all}},{title:"keywords",ph:"Search this page's keywords",sort:"dc",dir:tt.dc>0?-1:1,searchKeys:["q"]})}
function vKw(m){const K=DB.kws[S.kw],W=WIN(),dv=devIdx(),cy=ctyIdx(),T={c:0,i:0,ps:0,c0:0,i0:0,ps0:0},rows=DB.byKw[S.kw].map(i=>{const s=DB.series[i],f=fac(s,dv,cy),a=sum(s,W.ai,W.bi),b=W.hasC?sum(s,W.cai,W.cbi):{c:0,i:0,ps:0},r=mk({id:s.p,url:DB.pages[s.p].url,path:pathOf(DB.pages[s.p].url),c:a.c*f,i:a.i*f,ps:a.ps*f,c0:b.c*f,i0:b.i*f,ps0:b.ps*f,fluct:fluct(s,W)});["c","i","ps","c0","i0","ps0"].forEach(k=>T[k]+=r[k]);return r}),tt=mk(T),from=S.page!=null?DB.pages[S.page]:DB.pages[rows.slice().sort((a,b)=>b.c-a.c)[0]?.id];
 const cols=[{k:"path",h:"Ranking URL",t:1,u:1,i:"url",r:r=>go("page",r.id,r.path,r.url),x:r=>r.url},{k:"spark",h:"Trend",noCsv:1,r:r=>spark({kind:"page",id:r.id},r.c0),v:r=>r.c},{k:"c",h:"Clicks",i:"clicks",r:r=>N(r.c)},{k:"dc",h:"Clicks Δ",i:"clicks",r:r=>dl(r.c,r.c0)},{k:"i",h:"Impr.",i:"impr",r:r=>N(r.i)},{k:"di",h:"Impr. Δ",i:"impr",r:r=>dl(r.i,r.i0)},{k:"pos",h:"Pos.",i:"pos",r:r=>r.pos==null?"–":r.pos.toFixed(1)},{k:"pos0",h:"Prev.",i:"pos",r:r=>r.pos0==null?"–":r.pos0.toFixed(1)},{k:"dp",h:"Change",i:"pos",v:r=>r.pos!=null&&r.pos0!=null?r.pos-r.pos0:null,r:r=>posDl(r.pos,r.pos0)},{k:"fluct",h:"Fluctuation",i:"fluct",r:r=>r.fluct==null?"–":r.fluct.toFixed(1)+" pos"}];
 const crumbs=[{n:"Overview",to:"overview"}];if(from){crumbs.push({n:from.section,to:"section:"+from.section});crumbs.push({n:pathOf(from.url),to:"page:"+from.id})}crumbs.push({n:K.q});
 m.innerHTML=metaBar(crumbs)+`<div class="row" style="justify-content:space-between"><h1>${esc(K.q)}</h1><span class="row"><span class="pill n">${K.brand?"Brand":"Non-brand"}</span>${rows.length>1?`<span class="pill n">${rows.length} URLs ranking</span>`:""}</span></div>`+insightHTML(tt)+kpisHTML(tt,{kind:"kw",id:S.kw})+`<section class="panel" id="ch"></section><section class="panel"><div class="phead"><h2>URLs ranking for this keyword (${N(rows.length)})</h2></div><div id="tbl"></div></section>`;
 chartPanel($("#ch",m),{kind:"kw",id:S.kw},{title:"Keyword trend"});table($("#tbl",m),"kw-"+S.kw,cols,rows,{title:"URLs",ph:"Search URLs",sort:"c",dir:-1,searchKeys:["url"]})}
/* ---------- Start screen: every website in BigQuery. A dashboard opens only after one is picked. ---------- */
const siteState=s=>{const i=PROJ.info?.get(s)||{},st=i.status||"ready";return st==="ready"&&i.hasData===false?"nodata":st};
function vStart(){document.body.classList.add("start");document.body.classList.remove("admpage");document.title="OneView";$("#client").textContent="OneView";$("#domain").textContent="";["#nav","#filters"].forEach(x=>setHTML($(x),""));
 $("#main").innerHTML=`<section class="ov-hero"><div class="ov-hero-l"><span class="ov-kicker">NP Digital · Search performance</span><h1>Welcome to <b>OneView</b></h1><p>See how every client website performs in Google Search, and why traffic went up or down. Pick a website to start.</p></div>
 <div class="ov-hero-r"><label for="ovQ">Find a website</label><input type="search" id="ovQ" placeholder="Search by client or website" value="${esc(PROJ.q)}"><small id="ovN" role="status"></small></div></section>
 <section class="panel ov-pick"><div class="phead"><h2>Choose a website</h2></div><div class="ov-tiles" id="ovTiles"></div></section>`;
 $("#ovQ").oninput=e=>{PROJ.q=e.target.value;drawTiles()};drawTiles()}
function drawTiles(){const b=$("#ovTiles");if(!b)return;if(!PROJ.list){$("#ovN").textContent=PROJ.msg?"":"Loading websites…";b.innerHTML=`<p class="note">${esc(PROJ.msg||"Loading websites…")}</p>`;return}
 const q=PROJ.q.trim().toLowerCase(),name=s=>PROJ.info?.get(s)?.name||siteLabel(s).replace(/^www\./,""),rows=PROJ.list.filter(s=>(siteLabel(s)+" "+name(s)).toLowerCase().includes(q)).sort((a,b)=>(siteState(a)!=="ready")-(siteState(b)!=="ready")||name(a).localeCompare(name(b))),all=PROJ.list.length;
 $("#ovN").textContent=q?`${N(rows.length)} of ${N(all)} websites`:`${N(all)} website${all===1?"":"s"} available`;
 b.innerHTML=rows.length?rows.map(s=>{const st=siteState(s),ok=st==="ready",nm=name(s),host=siteLabel(s);
  return `<button class="ov-tile${ok?"":" off"}" data-project="${esc(s)}" ${ok?"":"disabled"} title="${esc(host)}"><span class="ov-av" aria-hidden="true">${esc((nm[0]||"?").toUpperCase())}</span><span class="ov-tt"><b>${esc(nm)}</b><small>${esc(host)}</small></span>${ok&&PROJ.info?.get(s)?.enabled===false?`<em class="ov-st hid" title="Turned off in Admin: only admins can see this website">Hidden</em>`:`<em class="ov-st ${st}">${ok?"Ready":st==="nodata"?"No data":st==="error"?"Error":"Loading"}</em>`}</button>`}).join(""):`<p class="note">No website matches “${esc(PROJ.q)}”.</p>`}
function goHome(){PROJ.token++;PROJ.q="";DB=null;S.pop=false;S.stack=[];if(S.view==="admin")S.view="overview";render();scrollTo(0,0)}

/* ---------- Top bar ---------- */
/* Filter menus (Section, Query type, Page type, Device, Country): a button that opens a list like the project
   picker. Lists longer than 8 get a search box and scroll; the number beside each option is its URL count. */
const PK={open:null,q:""},PKO={};
function pickHTML(key,label,opts,noun){PKO[key]={opts,noun};const v=String(S[key]),cur=opts.find(o=>String(o[0])===v)||opts[0],open=PK.open===key,search=opts.length>9;
 return `<div class="f pickwrap"><label for="pk-${key}">${esc(label)}</label><button class="projbtn pickbtn${v!=="all"?" set":""}" id="pk-${key}" data-pkopen="${key}" aria-haspopup="listbox" aria-expanded="${open}"><span>${esc(cur[1])}</span><span aria-hidden="true">▾</span></button>${open?`<div class="pop projpop pickpop">${search?`<input type="search" id="pkQ" aria-label="Search ${esc(noun)}" placeholder="Search ${N(opts.length-1)} ${esc(noun)}" value="${esc(PK.q)}">`:""}<div class="projlist" id="pkList" role="listbox" aria-label="${esc(label)}"></div></div>`:""}</div>`}
function drawPickList(){const b=$("#pkList");if(!b||!PK.open||!PKO[PK.open])return;const key=PK.open,{opts}=PKO[key],q=PK.q.trim().toLowerCase(),rows=q?opts.filter((o,i)=>i>0&&String(o[1]).toLowerCase().includes(q)):opts,cur=String(S[key]);
 b.innerHTML=rows.length?rows.map(([v,n,c])=>`<button role="option" data-pkv="${esc(v)}" class="${cur===String(v)?"on":""}" aria-selected="${cur===String(v)}"><span>${esc(n)}</span>${c!=null&&c!==""?`<small>${esc(c)}</small>`:""}</button>`).join(""):`<p class="note">Nothing matches “${esc(PK.q)}”.</p>`}
function wirePick(){if(!PK.open)return;drawPickList();const q=$("#pkQ");if(q){q.oninput=()=>{PK.q=q.value;drawPickList()};q.onkeydown=e=>{if(e.key==="Enter"){const f=$("#pkList [data-pkv]");if(f)f.click()}};q.focus()}else($("#pkList .on")||$("#pkList [data-pkv]"))?.focus();const on=$("#pkList .on");if(on&&!PK.q)on.scrollIntoView({block:"nearest"})}
function closePick(){if(!PK.open)return false;const k=PK.open;PK.open=null;PK.q="";drawFilters();$("#pk-"+k)?.focus();return true}
const urls=n=>N(n)+(n===1?" URL":" URLs");
function filterMenus(real){const cnt=(f,g)=>{const m=new Map();if(S[f==="type"?"ptype":"section"]!=="all")m.set(S[f==="type"?"ptype":"section"],0);real.forEach(p=>{if(g==="section"?S.section==="all"||p.section===S.section:S.ptype==="all"||p.type===S.ptype)m.set(p[f],(m.get(p[f])||0)+1)});return[...m].sort((a,b)=>b[1]-a[1]||String(a[0]).localeCompare(String(b[0])))},tot=a=>a.reduce((x,y)=>x+y[1],0);
 /* Each list only offers what exists together with the other filter, so a choice never leads to an empty page. */
 const secs=cnt("section","type"),types=cnt("type","section");
 return pickHTML("section","Section",[["all","All sections",urls(tot(secs))],...secs.map(([n,c])=>[n,n,urls(c)])],"sections")
  +(DB.noDev?"":pickHTML("device","Device",[["all","All devices"],["mobile","Mobile"],["desktop","Desktop"],["tablet","Tablet"]],"devices"))
  +(DB.countries.length?pickHTML("country","Country",[["all","All countries"],...DB.countries.map(c=>[c,c])],"countries"):"")
  +pickHTML("brand","Query type",[["all","Brand + non-brand","All searches"],["brand","Brand","Searches with the company name"],["nonbrand","Non-brand","All other searches"],...(compTerms().length?[["comp","Competitor","Searches with a competitor name"]]:[])],"query types")
  +pickHTML("ptype","Page type",[["all","All page types",urls(tot(types))],...types.map(([n,c])=>[n,n,urls(c)])],"page types")}
let _fm={key:null,real:null};
function drawFilters(){const on=S.section!=="all"||S.brand!=="all"||S.ptype!=="all",act=S.view==="page"?"pages":S.view==="kw"?"keywords":S.view,W=WIN();
 document.title=CFG.client+" · OneView";$("#client").textContent="OneView";$("#domain").textContent=CFG.client+(CFG.domain&&CFG.domain.toLowerCase()!==CFG.client.toLowerCase()?" · "+CFG.domain:"");
 setHTML($("#nav"),[["overview","Overview"],["sections","Sections"],["pages","Pages"],["keywords","Keywords"],["ga4","GA4"]].map(([k,n])=>`<button data-view="${k}">${n}</button>`).join(""));$$("#nav button").forEach(b=>b.classList.toggle("on",b.dataset.view===act));
 const fk=DB.meta.site+"|"+DB.pages.length;if(_fm.key!==fk)_fm={key:fk,real:DB.pages.filter(p=>!p.synthetic)};
 setHTML($("#filters"),`<div class="f dw"><label>Date range and comparison</label><div class="datewrap"><button class="datebtn" id="dateBtn" aria-expanded="${S.pop}">${esc(rangeLabel(W.a,W.b))}${W.hasC?" vs "+esc(rangeLabel(W.ca,W.cb)):W.wanted?" · comparison unavailable":""}</button>${S.pop?popHTML():""}</div></div>`+filterMenus(_fm.real)+`<button class="btn clearf" data-clear="all" ${on?"":'style="visibility:hidden" tabindex="-1"'}>Clear filters</button>`);wirePick()}
/* Simplified date menu: 7 ranges + custom, 3 comparisons + custom. Duplicate "quick comparisons" and the
   partial This week / Last week / This month presets were removed (they repeated other combinations). */
const DKEYS=["preset","from","to","cmp","cfrom","cto","customOpen"];let DBACK=null;
function popOpen(){DBACK=Object.fromEntries(DKEYS.map(k=>[k,S[k]]));S.pop=true;drawFilters()}
function popDraw(){_w=null;drawFilters()}
function popCancel(){if(DBACK)Object.assign(S,DBACK);DBACK=null;S.pop=false;_w=null;drawFilters()}
function popApply(){const same=DBACK&&DKEYS.every(k=>k==="customOpen"||DBACK[k]===S[k]);DBACK=null;S.pop=false;_w=null;if(same)drawFilters();else swap(render)}
function popHTML(){const W=WIN(),P=["l7","l28","l3m","l6m","l12m","l16m","lm"],mn=dnIso(DB.start),mx=dnIso(DB.end),showCustom=S.preset==="custom"||S.customOpen;return `<div class="pop" id="pop"><div><h4>Date range</h4><div class="opts">${P.map(k=>`<button data-preset="${k}" class="${S.preset===k?"on":""}" ${rangeFor(k)[0]<DB.start-14?'disabled title="Needs older data than is loaded"':""}>${PRESETS[k]}</button>`).join("")}<button data-customtoggle="1" class="${showCustom?"on":""}">Custom range</button></div>${showCustom?`<div class="row" style="margin-top:7px"><input type="date" id="d-from" aria-label="Start date" min="${mn}" max="${mx}" value="${dnIso(W.a)}"><span>to</span><input type="date" id="d-to" aria-label="End date" min="${mn}" max="${mx}" value="${dnIso(W.b)}"></div>`:""}</div><div><h4>Compare to</h4><div class="opts">${["prev","yoy","none","custom"].map(k=>`<button data-cmp="${k}" class="${S.cmp===k?"on":""}">${CMPS[k]}</button>`).join("")}</div>${S.cmp==="custom"?`<div class="row" style="margin-top:7px"><input type="date" id="c-from" aria-label="Comparison start" min="${mn}" max="${mx}" value="${S.cfrom!=null?dnIso(S.cfrom):""}"><span>to</span><input type="date" id="c-to" aria-label="Comparison end" min="${mn}" max="${mx}" value="${S.cto!=null?dnIso(S.cto):""}"></div>`:""}<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-closepop>Cancel</button><button class="btn primary" data-applypop>Apply</button></div></div></div>`}

/* ---------- GA4 tab: read live from GA4 for exactly the dates on screen, so every number matches the GA4 interface ----------
   Totals and channel rows = GA4 > Reports > Acquisition > Traffic acquisition (Session primary channel group).
   Landing pages = GA4 > Reports > Engagement > Landing page. Search Console filters do not apply here. */
const G4={got:new Map(),busy:new Map()},G4C=["#fbbf24","#5eead4","#d5dbe6","#fb7185","#c9a27a","#7d8799"];
function g4Has(){const i=DB&&DB.live&&DB.meta&&PROJ.info&&PROJ.info.get(DB.meta.site);return !!(i&&i.ga4)}
function g4Key(){const W=WIN();return [DB.meta.site,dnIso(W.a),dnIso(W.b),W.hasC?dnIso(W.ca):"",W.hasC?dnIso(W.cb):""].join("|")}
function g4Load(){const k=g4Key();if(G4.got.has(k))return Promise.resolve(G4.got.get(k));if(G4.busy.has(k))return G4.busy.get(k);const [site,a,b,ca,cb]=k.split("|");
 const p=fetch("api/ga4/report",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({site_url:site,start_date:a,end_date:b,compare_start:ca||null,compare_end:cb||null})})
  .then(r=>r.json()).then(j=>j&&typeof j.connected==="boolean"?j:{connected:false,reason:"error",detail:(j&&(j.error||j.message))||"GA4 request failed"})
  .catch(e=>({connected:false,reason:"error",detail:String(e&&e.message||e)}))
  .then(j=>{G4.got.set(k,j);G4.busy.delete(k);return j});
 G4.busy.set(k,p);return p}
function g4Money(v,cur){try{return new Intl.NumberFormat(loc(),{style:"currency",currency:cur||"USD",maximumFractionDigits:v>=1000?0:2}).format(v||0)}catch(e){return N(v,2)}}
function g4Off(d){const r=d&&d.reason,none=!r||r==="no_property",msg=none?"There is no Google Analytics 4 property linked to this website.":r==="no_login"||r==="login_error"?"The Google login for this website’s GA4 property is not available on this copy of OneView.":"GA4 did not answer. Please try again in a minute.";
 return `<section class="panel g4-off"><h2>${none?"GA4 not connected":"GA4 numbers are not available right now"}</h2><p class="note">${msg}</p>${none?"":'<button class="btn" data-g4retry>Try again</button>'}</section>`}
function g4Bars(rows,total,prevTotal,color){if(!rows.length)return '<p class="note">No data.</p>';return rows.map(r=>{const v=r.now?r.now.sessions:0,share=total?v/total*100:0,b=r.before?r.before.sessions:null;
 return `<div style="margin:0 0 10px"><div style="display:flex;justify-content:space-between;gap:10px;font-size:13px"><span>${esc(r.key[0]||"(not set)")}</span><span>${N(v)} · ${share.toFixed(1)}% ${WIN().hasC?dl(v,b):""}</span></div><div style="height:6px;background:var(--surface-2);border-radius:3px;margin-top:4px"><div style="width:${Math.min(100,share).toFixed(2)}%;height:6px;background:${color};border-radius:3px"></div></div></div>`}).join("")}
/* GA4 charts: same look and hover as the Overview chart (pills to turn lines on/off, dotted comparison, crosshair + tooltip). */
const G4V={off:new Set(),cmpOff:new Set(),charts:[]}; /* cmpOff: charts whose own Comparison button is off */
const g4Day=iso=>{const d=new Date(iso+"T00:00:00Z");return isNaN(d)?iso:d.toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"})};
const g4DayY=iso=>{const d=new Date(iso+"T00:00:00Z");return isNaN(d)?iso:d.toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})};
function g4ChartBox(id,title,note,series,days,cdays){G4V.charts.push({id,series,days,cdays});
 const pills=series.map(s=>`<button class="mt" data-g4s="${esc(id+":"+s.n)}" aria-pressed="${!G4V.off.has(id+":"+s.n)}"><i style="background:${s.c}"></i>${esc(s.n)}${s.total!=null?` <span style="color:var(--ink-3)">${N(s.total)}</span>`:""}</button>`).join("");
 const cmp=cdays&&cdays.length?`<button class="mt" data-g4cmp="${esc(id)}" aria-pressed="${!G4V.cmpOff.has(id)}"><i style="background:repeating-linear-gradient(90deg,var(--ink-2) 0 3px,transparent 3px 5px)"></i>Comparison</button>`:"";
 return `<section class="panel"><div class="phead"><h2>${esc(title)}</h2><div class="tools"><span class="row" role="group" aria-label="Lines" style="flex-wrap:wrap">${pills}</span>${cmp}</div></div><div class="chart" id="${id}"></div><p class="note">${note}</p></section>`}
function g4Draw(c){const el=document.getElementById(c.id);if(!el)return;const n=c.days.length,w=Math.max(280,el.clientWidth),h=el.clientHeight||290,pad={l:54,r:14,t:18,b:28},iw=w-pad.l-pad.r,ih=h-pad.t-pad.b,
 vis=c.series.filter(s=>!G4V.off.has(c.id+":"+s.n)),cmp=!!(!G4V.cmpOff.has(c.id)&&c.cdays&&c.cdays.length);
 if(!vis.length){el.innerHTML='<p class="note">Turn on at least one line to draw the chart.</p>';return}
 let mx=0;vis.forEach(s=>{s.v.forEach(v=>mx=Math.max(mx,v));if(s.cv)s.cv.forEach(v=>mx=Math.max(mx,v||0))});mx=(mx*1.08)||1;
 const x=i=>pad.l+(n>1?i/(n-1)*iw:iw/2),y=v=>pad.t+ih-(v/mx)*ih;let g="";
 [0,.25,.5,.75,1].forEach(t=>{const yy=pad.t+t*ih;g+=`<line x1="${pad.l}" x2="${w-pad.r}" y1="${yy}" y2="${yy}" stroke="var(--line)" stroke-width="1"/><text x="${pad.l-6}" y="${yy+4}" text-anchor="end" font-size="11" fill="var(--ink-3)">${esc(compact(mx*(1-t)))}</text>`});
 g+=`<text x="4" y="11" font-size="10" fill="var(--ink-3)">${esc(c.series.yName||"Sessions")}</text>`;
 const step=Math.max(1,Math.ceil(n/Math.max(2,Math.floor(iw/86))));for(let i=0;i<n;i+=step)g+=`<text x="${x(i)}" y="${h-8}" text-anchor="${i===0?"start":x(i)>w-pad.r-30?"end":"middle"}" font-size="11" fill="var(--ink-3)">${esc(g4Day(c.days[i]))}</text>`;
 const path=v=>v.map((val,i)=>(i?"L":"M")+x(i).toFixed(1)+","+y(val||0).toFixed(1)).join("");
 if(cmp)vis.forEach(s=>{if(s.cv)g+=`<path d="${path(s.cv)}" fill="none" stroke="${s.c}" stroke-width="1.5" stroke-dasharray="4 4" opacity=".55" class="cmpline"/>`});
 vis.forEach(s=>{g+=n>1?`<path d="${path(s.v)}" fill="none" stroke="${s.c}" stroke-width="2" ${s.dash?'stroke-dasharray="6 4"':""} stroke-linejoin="round" stroke-linecap="round"/>`:`<circle cx="${x(0)}" cy="${y(s.v[0])}" r="4" fill="${s.c}"/>`});
 el.innerHTML=`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(c.id)} chart">${g}<line class="g4x" x1="0" x2="0" y1="${pad.t}" y2="${pad.t+ih}" stroke="var(--ink-3)" stroke-width="1" visibility="hidden"/><g class="g4dots"></g><rect x="${pad.l-6}" y="0" width="${iw+12}" height="${h}" fill="transparent" class="g4hit"/></svg><div class="tip" hidden></div>`;
 const svg=el.querySelector("svg"),hit=el.querySelector(".g4hit"),ln=el.querySelector(".g4x"),dots=el.querySelector(".g4dots"),tip=el.querySelector(".tip");
 const show=ev=>{const r=svg.getBoundingClientRect(),px=(ev.touches?ev.touches[0].clientX:ev.clientX)-r.left,i=Math.max(0,Math.min(n-1,Math.round(n>1?(px-pad.l)/iw*(n-1):0))),xx=x(i);
  ln.setAttribute("x1",xx);ln.setAttribute("x2",xx);ln.setAttribute("visibility","visible");
  dots.innerHTML=vis.map(s=>`<circle cx="${xx}" cy="${y(s.v[i]||0)}" r="4" fill="${s.c}" stroke="var(--surface)" stroke-width="2"/>`).join("");
  const row=(s,v)=>`<div><span><b style="color:${s.c}">●</b> ${esc(s.n)}</span><b>${N(v||0)}</b></div>`;
  tip.innerHTML=`<b>${esc(g4DayY(c.days[i]))}</b>${vis.map(s=>row(s,s.v[i])).join("")}${cmp&&c.cdays[i]?`<div style="margin-top:6px;opacity:.75"><span>vs ${esc(g4DayY(c.cdays[i]))}</span></div>${vis.filter(s=>s.cv).map(s=>row(s,s.cv[i])).join("")}`:""}`;
  tip.hidden=false;const tw=tip.offsetWidth||190;tip.style.left=Math.min(w-tw-4,xx+14>w-tw-4?xx-tw-14:xx+14)+"px";tip.style.top="8px"};
 const hide=()=>{ln.setAttribute("visibility","hidden");dots.innerHTML="";tip.hidden=true};
 hit.addEventListener("mousemove",show);hit.addEventListener("touchstart",show,{passive:true});hit.addEventListener("touchmove",show,{passive:true});hit.addEventListener("mouseleave",hide)}
document.addEventListener("click",e=>{const b=e.target.closest("[data-g4s],[data-g4cmp]");if(!b)return;
 /* A button only changes the chart it belongs to. */
 const cmp=b.dataset.g4cmp!=null,k=cmp?b.dataset.g4cmp:b.dataset.g4s,set=cmp?G4V.cmpOff:G4V.off,id=k.split(":")[0];
 set.has(k)?set.delete(k):set.add(k);b.setAttribute("aria-pressed",!set.has(k));const c=G4V.charts.find(x=>x.id===id);if(c)g4Draw(c)});
window.addEventListener("resize",()=>{if(typeof S!=="undefined"&&S.view==="ga4")G4V.charts.forEach(g4Draw)});
function g4Body(g){G4V.charts=[];const T=g.totals.now||{},P=g.totals.before,hc=WIN().hasC&&!!P,cur=g.currency,ch=[...g.channels].sort((a,b)=>(b.now?b.now.sessions:0)-(a.now?a.now.sessions:0)),
 org=ch.find(c=>c.key[0]==="Organic Search"),oN=org&&org.now?org.now.sessions:0,oP=org&&org.before?org.before.sessions:null,
 rev=(T.totalRevenue||0)>0||(P&&(P.totalRevenue||0)>0),
 k=(n,v,d,tip)=>`<div class="kpi"><span title="${esc(tip||"")}">${n}</span><b>${v}</b><em>${d}</em></div>`,
 kp=`<section class="kpis k5" aria-label="GA4 key metrics">${k("Sessions",N(T.sessions),hc?dl(T.sessions,P.sessions):dl(0,null),"GA4 Sessions for these dates (Traffic acquisition total).")}${k("Organic sessions",N(oN),(hc?dl(oN,oP):"")+` <span class="flat">${T.sessions?(oN/T.sessions*100).toFixed(1):"0"}% of all</span>`,"Sessions where the channel is Organic Search.")}${k("Engagement rate",((T.engagementRate||0)*100).toFixed(2)+"%",hc?dl((T.engagementRate||0)*100,(P.engagementRate||0)*100,{dec:2,unit:" pts",noPct:true}):dl(0,null),"Engaged sessions ÷ sessions, as GA4 shows it.")}${k("Key events",N(T.keyEvents,(T.keyEvents%1)?2:0),hc?dl(T.keyEvents,P.keyEvents):dl(0,null),"GA4 key events (conversions).")}${rev?k("Revenue",esc(g4Money(T.totalRevenue,cur)),hc?dl(T.totalRevenue,P.totalRevenue):dl(0,null),"GA4 Total revenue"+(cur?" in "+cur:"")+"."):k("Active users",N(T.activeUsers),hc?dl(T.activeUsers,P.activeUsers):dl(0,null),"GA4 Active users (shown as Users in GA4 reports).")}</section>`,
 W4=WIN(),days=[],cdays=[];for(let d=W4.a;d<=W4.b;d++){days.push(dnIso(d));cdays.push(W4.hasC&&W4.ca+(d-W4.a)<=W4.cb?dnIso(W4.ca+(d-W4.a)):null)}
 const byD=new Map(g.daily.map(d=>[d.date,d])),byC=new Map((g.daily_compare||[]).map(d=>[d.date,d])),hasCmp=hc&&(g.daily_compare||[]).length>0,
 cS=n=>days.map(d=>{const r=byD.get(d);return r?(n==null?r.total:(r.channels[n]||0)):0}),pS=n=>hasCmp?cdays.map(d=>{const r=d&&byC.get(d);return r?(n==null?r.total:(r.channels[n]||0)):0}):null,
 top=ch.slice(0,5).map(c=>c.key[0]),
 chSeries=top.map((n,i)=>({n,c:n==="Organic Search"?"#ff723b":G4C[i],v:cS(n),cv:pS(n),total:(ch.find(c=>c.key[0]===n).now||{}).sessions||0})),
 allNow=cS(null),allPrev=pS(null),
 rest=ch.length>5?{n:"Other channels",c:G4C[5],v:allNow.map((t,i)=>Math.max(0,t-chSeries.reduce((a,x)=>a+x.v[i],0))),cv:allPrev?allPrev.map((t,i)=>Math.max(0,t-chSeries.reduce((a,x)=>a+(x.cv?x.cv[i]:0),0))):null,total:ch.slice(5).reduce((s,c)=>s+(c.now?c.now.sessions:0),0)}:null,
 L=DB.siteDaily,gAt=dn=>{if(!L||dn==null)return 0;const r=L.rows[dn-L.start];return r?r[0]:0},gsc=L?days.map(d=>gAt(toDn(d))):null,gscPrev=L&&hc?cdays.map(d=>d?gAt(toDn(d)):0):null,
 when=(()=>{const t=new Date(g.fetched_at);return isNaN(t)?"":t.toLocaleTimeString(loc(),{hour:"2-digit",minute:"2-digit"})})(),
 badge=`<div class="g4-src" style="display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;font-size:12.5px;color:var(--ink-3);margin:-4px 0 14px"><span style="color:var(--good);border:1px solid rgba(52,211,153,.4);border-radius:999px;padding:2px 10px">✓ Live from GA4 · matches GA4 reports</span><span>Property ${esc(g.property)}${g.time_zone?" · "+esc(g.time_zone)+" time":""}${when?" · updated "+esc(when):""}</span>${g.host_filter?`<span style="color:var(--gold,#fbbf24)">Only hostname ${esc(g.host_filter)} (use the same Hostname filter in GA4 to compare)</span>`:""}${S.section!=="all"||S.brand!=="all"||S.ptype!=="all"?"<span>Search Console filters do not apply to this tab.</span>":""}</div>`,
 cRow=c=>{const n=c.now||{sessions:0,engagedSessions:0,engagementRate:0,keyEvents:0,totalRevenue:0},b=c.before;return `<tr><td class="t">${esc(c.key[0]||"(not set)")}</td><td>${N(n.sessions)}${hc?`<div class="sub">${dl(n.sessions,b?b.sessions:0)}</div>`:""}</td><td>${N(n.engagedSessions)}</td><td>${(n.engagementRate*100).toFixed(2)}%</td><td>${N(n.keyEvents,(n.keyEvents%1)?2:0)}</td>${rev?`<td>${esc(g4Money(n.totalRevenue,cur))}</td>`:""}</tr>`},
 chTable=`<div class="tw"><table><thead><tr><th class="t">Channel</th><th>Sessions</th><th>Engaged sessions</th><th>Engagement rate</th><th>Key events</th>${rev?"<th>Revenue</th>":""}</tr></thead><tbody>${ch.map(cRow).join("")}<tr style="font-weight:600"><td class="t">Total</td><td>${N(T.sessions)}</td><td>${N(T.engagedSessions)}</td><td>${((T.engagementRate||0)*100).toFixed(2)}%</td><td>${N(T.keyEvents,(T.keyEvents%1)?2:0)}</td>${rev?`<td>${esc(g4Money(T.totalRevenue,cur))}</td>`:""}</tr></tbody></table></div><p class="note">Same as GA4 → Reports → Acquisition → Traffic acquisition (Session primary channel group). GA4 counts the Total itself, so it can differ slightly from adding up the rows, exactly as in GA4.</p>`,
 lpTable=`<div class="tw"><table><thead><tr><th class="t">Landing page</th><th>Sessions</th><th>Engagement rate</th><th>Key events</th>${rev?"<th>Revenue</th>":""}</tr></thead><tbody>${g.landing_pages.map(p=>`<tr><td class="t" style="max-width:420px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(p.page)}">${esc(p.page||"(not set)")}</td><td>${N(p.sessions)}</td><td>${(p.engagementRate*100).toFixed(2)}%</td><td>${N(p.keyEvents,(p.keyEvents%1)?2:0)}</td>${rev?`<td>${esc(g4Money(p.totalRevenue,cur))}</td>`:""}</tr>`).join("")}</tbody></table></div><p class="note">Top ${g.landing_pages.length} by sessions. Same as GA4 → Reports → Engagement → Landing page.</p>`,
 devs=[...g.devices].sort((a,b)=>(b.now?b.now.sessions:0)-(a.now?a.now.sessions:0)),cts=[...g.countries].filter(c=>c.now).sort((a,b)=>b.now.sessions-a.now.sessions).slice(0,6);
 return badge+kp
  +g4ChartBox("g4ch","Sessions by channel","Lines show sessions per day. The number next to each channel is its total for the whole period"+(hasCmp?"; dotted lines are "+esc(rangeLabel(W4.ca,W4.cb)):"")+".",rest?[...chSeries,rest]:chSeries,days,hasCmp?cdays:null)
  +(gsc?g4ChartBox("g4gsc","Search Console clicks vs GA4 organic sessions","A click and a session are counted differently, so the two lines are close but never identical. Totals next to the names are for the whole period.",[{n:"Search Console clicks",c:"#d5dbe6",v:gsc,cv:gscPrev,total:gsc.reduce((a,b)=>a+b,0)},{n:"GA4 organic sessions",c:"#ff723b",v:cS("Organic Search"),cv:pS("Organic Search"),total:oN}],days,hasCmp?cdays:null):"")
  +`<section class="panel"><div class="phead"><h2>Channels</h2></div>${chTable}</section>`
  +`<section class="panel"><div class="phead"><h2>Top landing pages</h2></div>${lpTable}</section>`
  +`<div class="grid2"><section class="panel"><div class="phead"><h2>Devices</h2><span class="asof">Share of sessions</span></div>${g4Bars(devs,T.sessions,P&&P.sessions,"#ff723b")}</section><section class="panel"><div class="phead"><h2>Countries</h2><span class="asof">Top 6 by sessions</span></div>${g4Bars(cts,T.sessions,P&&P.sessions,"#fbbf24")}</section></div>`}
function vGa4(m){const head=metaBar([{n:"Overview",to:"overview"},{n:"GA4"}]);if(!g4Has()){m.innerHTML=head+g4Off();return}
 const k=g4Key(),g=G4.got.get(k);if(!g){m.innerHTML=head+`<section class="panel"><p class="ai-line">Getting GA4 numbers for these dates…</p>${skeleton(12)}</section>`;g4Load().then(()=>{if(S.view==="ga4"&&DB&&DB.meta&&g4Key()===k)swap(render)});return}
 m.innerHTML=head+(g.connected?g4Body(g):g4Off(g));if(g.connected)G4V.charts.forEach(g4Draw)}
/* Short GA4 summary for ProtoAI, same dates as the Search Console summary. */
function g4Summary(g){const T=g.totals.now||{},P=g.totals.before,r=v=>+(+v||0).toFixed(2),pc=(a,b)=>b?pctS(pct(a,b)):"n/a",
 ch=[...g.channels].sort((a,b)=>(b.now?b.now.sessions:0)-(a.now?a.now.sessions:0)).slice(0,8).map(c=>({channel:c.key[0],sessions:r(c.now&&c.now.sessions),sessions_before:P?r(c.before&&c.before.sessions):"n/a",engagement_rate:((c.now&&c.now.engagementRate||0)*100).toFixed(2)+"%",key_events:r(c.now&&c.now.keyEvents),revenue:r(c.now&&c.now.totalRevenue)}));
 return {note:"Google Analytics 4, same dates"+(g.host_filter?", hostname "+g.host_filter+" only":""),currency:g.currency||"",
  totals:{sessions:r(T.sessions),sessions_before:P?r(P.sessions):"n/a",sessions_change:P?pc(T.sessions,P.sessions):"n/a",active_users:r(T.activeUsers),engagement_rate:((T.engagementRate||0)*100).toFixed(2)+"%",engagement_rate_before:P?((P.engagementRate||0)*100).toFixed(2)+"%":"n/a",key_events:r(T.keyEvents),key_events_before:P?r(P.keyEvents):"n/a",revenue:r(T.totalRevenue),revenue_before:P?r(P.totalRevenue):"n/a"},
  channels:ch,top_landing_pages:g.landing_pages.slice(0,10).map(p=>({page:p.page,sessions:r(p.sessions),engagement_rate:((p.engagementRate||0)*100).toFixed(2)+"%",key_events:r(p.keyEvents),revenue:r(p.totalRevenue)})),
  devices:g.devices.filter(d=>d.now).map(d=>({device:d.key[0],sessions:r(d.now.sessions)}))}}
/* ---------- Admin panel: who can see which websites (same list and admins as OneView v2) ----------
   super admin: everything + add/remove admins. admin: turn websites on/off and open every website.
   Everyone else sees only the websites that are on. */
const ME={email:"",role:"user"},ADM={tab:"projects",q:"",f:"all",projects:null,admins:null,people:[],busy:new Set(),err:"",back:"overview",sel:-1};
const isAdm=()=>ME.role==="admin"||ME.role==="super";
async function loadMe(){try{const r=await fetch("/api/me");if(r.ok)Object.assign(ME,await r.json())}catch(e){}adminBtn()}
function adminBtn(){const b=$("#adminBtn");if(!b)return;b.hidden=!isAdm();const inAdm=S.view==="admin";b.textContent=inAdm?"Back to dashboard":"Admin";b.dataset.admopen=inAdm?"":"1";b.dataset.admback=inAdm?"1":""}
function admBack(){S.view=ADM.back&&ADM.back!=="admin"?ADM.back:"overview";PROJ.list=null;swap(()=>{render();if(!DB)listProjects().then(drawTiles)})}
const admWhen=t=>{if(!t)return "";const d=new Date(String(t).trim().replace(/\s*UTC$/i,"").replace(" ","T").replace(/(\.\d{3})\d*/,"$1").replace(/(Z|[+-]\d{2}(:?\d{2})?)$/,"")+"Z");return isNaN(d)?"":d.toLocaleString("en-IN",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})};
async function admLoad(){ADM.err="";try{const r=await fetch("/api/admin/projects");const j=await r.json().catch(()=>({error:`Server error ${r.status}.`}));if(!r.ok)throw new Error(j.error||"Could not load projects");ADM.projects=j.projects;if(j.warning)ADM.err="The on/off list could not be read: "+j.warning}catch(e){ADM.err=e.message;ADM.projects=ADM.projects||[]}
 if(ME.role==="super"){try{const r=await fetch("/api/admin/admins");const j=await r.json();if(r.ok)ADM.admins=j.admins}catch(e){}try{const r=await fetch("/api/admin/people");const j=await r.json();if(r.ok)ADM.people=j.people||[]}catch(e){}}if(S.view==="admin")vAdmin()}
function vAdmin(){document.body.classList.add("start","admpage");document.title="Admin – OneView";$("#client").textContent="OneView";$("#domain").textContent="";["#nav","#filters"].forEach(x=>setHTML($(x),""));adminBtn();
 const m=$("#main");
 if(!isAdm()){m.innerHTML=`<section class="panel adm"><h2>Admins only</h2><p class="note">Ask the OneView super admin for access.</p></section>`;return}
 if(!ADM.projects){m.innerHTML=`<section class="panel adm"><p class="note">Loading projects…</p>${skeleton(8)}</section>`;admLoad();return}
 const P=ADM.projects,on=P.filter(p=>p.enabled).length,q=ADM.q.toLowerCase(),
  list=P.filter(p=>(ADM.f==="all"||(ADM.f==="on")===p.enabled)&&((p.name||"")+" "+siteLabel(p.site)).toLowerCase().includes(q)).sort((a,b)=>(b.enabled-a.enabled)||siteLabel(a.site).localeCompare(siteLabel(b.site)));
 const tabs=`<div class="seg adm-tabs"><button class="${ADM.tab==="projects"?"on":""}" data-admtab="projects">Projects</button>${ME.role==="super"?`<button class="${ADM.tab==="admins"?"on":""}" data-admtab="admins">Admins</button>`:""}</div>`;
 let body="";
 if(ADM.tab==="projects"||ME.role!=="super"){
  body=`<p class="note">Only projects that are <b>On</b> appear in OneView for everyone. Admins can open every project. All data stays in BigQuery either way.</p>
  <div class="adm-bar"><input type="search" id="admQ" placeholder="Search projects" value="${esc(ADM.q)}" aria-label="Search projects"><div class="seg">${[["all",`All (${P.length})`],["on",`On (${on})`],["off",`Off (${P.length-on})`]].map(([k,l])=>`<button class="${ADM.f===k?"on":""}" data-admf="${k}">${l}</button>`).join("")}</div></div>
  <div class="adm-list">${list.map(p=>{const nm=p.name||siteLabel(p.site);return `<div class="adm-row${p.enabled?" is-on":""}"><span class="ov-av" aria-hidden="true">${esc((nm.replace(/^www\./,"")[0]||"?").toUpperCase())}</span><span class="ov-tt"><b>${esc(nm)}</b><small>${esc(siteLabel(p.site))}${p.by?` · ${p.enabled?"turned on":"turned off"} by ${esc(p.by)}${p.at?" · "+esc(admWhen(p.at)):""}`:p.enabled?" · on by default":""}${p.has_data?"":" · no data"}</small></span>
   <button class="adm-sw${p.enabled?" on":""}" role="switch" aria-checked="${p.enabled}" aria-label="Show ${esc(nm)} in OneView" data-admtoggle="${esc(p.site)}" ${ADM.busy.has(p.site)?"disabled":""}><span></span></button></div>`}).join("")||`<p class="note">No project matches.</p>`}</div>`}
 else{const A=ADM.admins;
  body=`<p class="note">Admins can turn projects on and off. Only the super admin can add or remove admins.</p>
  <form class="adm-bar adm-add" data-admform="1"><div class="adm-ac"><input type="text" id="admEmail" placeholder="Type a name or email" aria-label="New admin email" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="admSug"><div class="adm-sug" id="admSug" role="listbox" hidden></div></div><button class="btn primary" type="submit">Add admin</button></form>
  <div class="adm-list">${A?A.map(a=>`<div class="adm-row is-on"><span class="ov-av" aria-hidden="true">${esc(a.email[0].toUpperCase())}</span><span class="ov-tt"><b>${esc(a.email)}</b><small>${a.role==="super"?"Super admin":"Admin"+(a.by?` · added by ${esc(a.by)}${a.at?" · "+esc(admWhen(a.at)):""}`:"")}</small></span>${a.role==="super"?`<em class="ov-st">${a.email===ME.email?"You":"Super admin"}</em>`:`<button class="btn" data-admremove="${esc(a.email)}" ${ADM.busy.has(a.email)?"disabled":""}>Remove</button>`}</div>`).join(""):`<p class="note">Loading…</p>`}</div>`}
 m.innerHTML=`<section class="panel adm"><div class="adm-head"><div><h2>OneView admin</h2><p class="note">Signed in as ${esc(ME.email)} · ${ME.role==="super"?"Super admin":"Admin"}</p></div>${tabs}</div>${ADM.err?`<p class="adm-err" role="alert">${esc(ADM.err)}</p>`:""}${body}</section>`;
 const qi=$("#admQ");if(qi){qi.oninput=e=>{ADM.q=e.target.value;const pos=e.target.selectionStart;vAdmin();const n=$("#admQ");n.focus();n.setSelectionRange(pos,pos)}}
 const f=$("[data-admform]");if(f){f.onsubmit=e=>{e.preventDefault();const v=$("#admEmail").value.trim();admAdmin(v.includes("@")?v:v+"@neilpateldigital.in","add")};const inp=$("#admEmail");inp.oninput=admSuggest;inp.onfocus=admSuggest;inp.onkeydown=admKeys;inp.onblur=()=>setTimeout(()=>{const b=$("#admSug");if(b)b.hidden=true;inp.setAttribute("aria-expanded","false")},150)}}
function admSuggest(){const inp=$("#admEmail"),box=$("#admSug");if(!inp||!box)return;const v=inp.value.trim().toLowerCase(),taken=new Set((ADM.admins||[]).map(a=>a.email));
 let list=(ADM.people||[]).filter(e=>!taken.has(e)&&(!v||e.includes(v)));if(v&&/^[a-z0-9._%+-]+$/.test(v)){const g=v+"@neilpateldigital.in";if(!taken.has(g)&&!list.includes(g))list.push(g)}list=list.slice(0,8);ADM.sel=-1;
 box.innerHTML=list.map(e=>`<button type="button" class="adm-opt" role="option" data-admpick="${esc(e)}"><span class="ov-av">${esc(e[0].toUpperCase())}</span><span>${esc(e)}${(ADM.people||[]).includes(e)?"":" <small>new</small>"}</span></button>`).join("");
 box.hidden=!list.length;inp.setAttribute("aria-expanded",String(!!list.length))}
function admKeys(e){const box=$("#admSug");if(!box||box.hidden)return;const o=[...box.querySelectorAll(".adm-opt")];if(!o.length)return;
 if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();ADM.sel=(ADM.sel+(e.key==="ArrowDown"?1:-1)+o.length)%o.length;o.forEach((b,i)=>b.classList.toggle("sel",i===ADM.sel))}
 else if(e.key==="Enter"&&ADM.sel>=0){e.preventDefault();$("#admEmail").value=o[ADM.sel].dataset.admpick;box.hidden=true}
 else if(e.key==="Escape")box.hidden=true}
async function admToggle(site){const p=(ADM.projects||[]).find(x=>x.site===site);if(!p)return;ADM.busy.add(site);const want=!p.enabled;p.enabled=want;vAdmin();
 try{const r=await fetch("/api/admin/projects",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({site,enabled:want})});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||"Could not save");p.by=ME.email;p.at=new Date().toISOString().slice(0,19).replace("T"," ");toast(`${p.name||siteLabel(site)} is now ${want?"visible to everyone":"hidden"}.`);PROJ.list=null}
 catch(e){p.enabled=!want;toast(e.message)}ADM.busy.delete(site);vAdmin()}
async function admAdmin(email,action){email=(email||"").trim().toLowerCase();if(!/^[a-z0-9._%+-]+@neilpateldigital\.in$/.test(email)){toast("Use a @neilpateldigital.in email address.");return}
 if(action==="remove"&&!confirm(`Remove ${email} as admin?`))return;ADM.busy.add(email);vAdmin();
 try{const r=await fetch("/api/admin/admins",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,action})});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||"Could not save");ADM.admins=j.admins;toast(action==="remove"?`${email} is no longer an admin.`:`${email} is now an admin.`)}
 catch(e){toast(e.message)}ADM.busy.delete(email);vAdmin()}
/* ---------- Render and event wiring ---------- */
/* Screen changes fade from the old view into the new one (header stays still). Falls back to an instant change. */
const calm=matchMedia("(prefers-reduced-motion:reduce)");
function swap(fn){if(document.startViewTransition&&!calm.matches&&document.visibilityState==="visible"){const t=document.startViewTransition(fn);t.ready.catch(()=>{});t.finished.catch(()=>{})}else fn()}
const busy=on=>document.body.classList.toggle("busy",on);
function setHTML(el,html){if(el._h!==html){el._h=html;el.innerHTML=html}}
function render(){adminBtn();if(S.view==="admin"){CHARTS=[];vAdmin();return}if(!DB){CHARTS=[];vStart();return}
 if(S.brand!=="all"&&S.view!=="kw"&&S.view!=="ga4"&&!bdReady()){drawFilters();loadBrand();return} /* keep the old view until the exact numbers are here */
 BQ.busy=null;busy(false);CHARTS=[];document.body.classList.remove("start","admpage");drawFilters();const m=$("#main");({overview:vOverview,sections:vSections,pages:vPages,keywords:vKeywords,page:vPage,kw:vKw,ga4:vGa4})[S.view](m)}
function nav(view,o={}){swap(()=>{S.stack.push({view:S.view,page:S.page,kw:S.kw,y:mainY()});S.view=view;S.pageTab="all";if("page"in o)S.page=o.page;if("kw"in o)S.kw=o.kw;render();scrollMain(0)})}
document.addEventListener("click",e=>{const t=e.target.closest("button,[data-sort]");
 if(PK.open&&!e.target.closest(".pickwrap")){PK.open=null;PK.q="";drawFilters()}
 if(S.pop&&!e.target.closest("#pop")&&!e.target.closest("#dateBtn"))popCancel()
 if(!t)return;const d=t.dataset;
 if(d.admopen){ADM.back=S.view==="admin"?"overview":S.view;S.view="admin";ADM.projects=null;ADM.admins=null;swap(render);scrollMain(0);return}
 if(d.admback){admBack();return}
 if(d.admtab){ADM.tab=d.admtab;vAdmin();return}
 if(d.admf){ADM.f=d.admf;vAdmin();return}
 if(d.admtoggle){admToggle(d.admtoggle);return}
 if(d.admremove){admAdmin(d.admremove,"remove");return}
 if(d.admpick){const i=$("#admEmail");if(i){i.value=d.admpick;i.focus()}const b=$("#admSug");if(b)b.hidden=true;return}
 if(d.openproj){PROJ.open=true;listProjects();return}
 if(d.pkopen){PK.open=PK.open===d.pkopen?null:d.pkopen;PK.q="";drawFilters();return}
 if("pkv"in d&&PK.open){const k=PK.open;PK.open=null;PK.q="";swap(()=>{S[k]=d.pkv;if(k==="section"&&(S.view==="page"||S.view==="kw"))S.view="sections";render();$("#pk-"+k)?.focus({preventScroll:true})});return}
 if(d.project){const st=PROJ.info?.get(d.project)?.status||"ready";if(st!=="ready"){toast("This website is still loading its history. It opens once loading finishes.");return}switchProject(d.project);return}
 if(t.id==="dateBtn"){S.pop?popCancel():popOpen();return}
 if(d.aigen){aiStart(aiKey(),AIT,true);return}
 if("g4retry"in d){G4.got.delete(g4Key());swap(render);return}
 if("home"in d){swap(goHome);return}
 if(d.view)swap(()=>{S.stack=[];if(S.view!==d.view)S.pageTab="all";S.view=d.view;S.page=null;S.kw=null;render();scrollMain(0)});
 else if(d.go){const[k,id]=d.go.split(":");nav(k,k==="page"?{page:+id}:{kw:+id})}
 else if("sec"in d){swap(()=>{S.section=S.section===d.sec?"all":d.sec;if(S.view==="page"||S.view==="kw"){S.view="sections"}render()})}
 else if("back"in d){const b=S.stack.pop();if(b)swap(()=>{S.view=b.view;S.page=b.page;S.kw=b.kw;render();scrollMain(b.y||0)})}
 else if(d.crumb){const[a,...r]=d.crumb.split(":"),v=r.join(":");if(a==="section"){S.section=v;nav("sections")}else if(a==="page")nav("page",{page:+v});else nav(a)}
 else if(d.sort){const i=d.sort.indexOf(":"),id=d.sort.slice(0,i),k=d.sort.slice(i+1),st=S.tables[id];if(st.sort===k)st.dir*=-1;else{st.sort=k;st.dir=-1}st.page=0;drawTable(id)}
 else if(d.pg){const[id,x]=d.pg.split(":");S.tables[id].page+=+x;drawTable(id)}
 else if(d.export)exportCsv(d.export);
 else if(d.metric){S.m[d.metric]=!S.m[d.metric];$$(`[data-metric="${d.metric}"]`).forEach(b=>b.setAttribute("aria-pressed",S.m[d.metric]));CHARTS.forEach(drawChart)}
 else if("overlay"in d){S.overlay=!S.overlay;$$("[data-overlay]").forEach(b=>b.setAttribute("aria-pressed",S.overlay));CHARTS.forEach(drawChart)}
 else if(d.customtoggle){S.customOpen=!S.customOpen;drawFilters()}
 else if(d.preset){S.preset=d.preset;S.customOpen=false;popDraw()}
 else if(d.cmp){S.cmp=d.cmp;if(d.cmp==="custom"&&S.cfrom==null){const W=WIN();S.cfrom=DB.end-55;S.cto=DB.end-28}popDraw()}
 else if("applypop"in d)popApply();
 else if("closepop"in d)popCancel();
 else if(d.clear)swap(()=>{S.section=S.brand=S.ptype="all";render()});
 else if(d.ptab)setPageTab(d.ptab);
 else if(d.ktab)setKwTab(d.ktab);
 else if(d.kwq)openKw(d.kwq);
});
document.addEventListener("keydown",e=>{if((e.key==="Enter"||e.key===" ")&&e.target.matches("th[data-sort]")){e.preventDefault();e.target.click()}if(e.key==="Escape"&&S.pop)popCancel();if(e.key==="Escape"&&PK.open)closePick();if(PK.open&&(e.key==="ArrowDown"||e.key==="ArrowUp")&&e.target.closest("#pkList,#pkQ")){e.preventDefault();const b=[...document.querySelectorAll("#pkList [data-pkv]")],i=b.indexOf(document.activeElement),n=e.key==="ArrowDown"?Math.min(b.length-1,i+1):Math.max(0,i-1);b[n]?.focus()}});
document.addEventListener("change",e=>{const t=e.target,d=t.dataset;if(d.filter){S[d.filter]=t.value;render()}else if(d.size){const st=S.tables[d.size];st.size=+t.value;st.page=0;drawTable(d.size)}
 else if(t.id==="d-from"||t.id==="d-to"){const a=$("#d-from").value,b=$("#d-to").value;if(a&&b&&a<=b){S.preset="custom";S.from=toDn(a);S.to=toDn(b);popDraw()}else toast("Choose a start date on or before the end date.")}
 else if(t.id==="c-from"||t.id==="c-to"){const a=$("#c-from").value,b=$("#c-to").value;if(a&&b&&a<=b){S.cfrom=toDn(a);S.cto=toDn(b);popDraw()}else toast("Choose a comparison start on or before its end date.")}});
/* Start fetching GA4 as soon as the pointer reaches the tab, so it opens faster. */
document.addEventListener("pointerover",e=>{if(DB&&e.target.closest&&e.target.closest('[data-view="ga4"]')&&g4Has())g4Load()});
let rt;addEventListener("resize",()=>{clearTimeout(rt);rt=setTimeout(()=>{CHARTS.forEach(drawChart);const l=$("#long");if(l&&DB&&DB.siteDaily&&!l.hidden)drawLong(l)},120)});
try{matchMedia("(prefers-color-scheme:dark)").addEventListener("change",()=>CHARTS.forEach(drawChart))}catch(e){}

/* Start: show the website list. Nothing is opened until the visitor picks a website. */
render();loadMe();listProjects().then(()=>{if(!DB&&S.view!=="admin")drawTiles()});
