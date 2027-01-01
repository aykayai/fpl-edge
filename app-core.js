/* FPL Signals - app-core.js
   data loading, team ratings, FDR, the prediction model

   Part of a single script split across files so each stays small enough to
   fetch whole. Loaded in order as classic scripts, sharing one global scope,
   so the order in index.html matters: app-main.js must come last. */

/* ============================================================
   FPL SIGNALS v12
   Data: the FPL Core Insights dataset, mirrored and validated by the
   app's own server (server/server.mjs) and served same-origin under
   /data/insights with the same relative paths the public repo uses.
   ============================================================ */
/* Cutover (19 Oct 2026, Andy: backup mode on Pages). The same code runs on
   the FPL Signals server and, as a backup, on GitHub Pages. On Pages there is
   no server: the dataset comes straight from FPL Core Insights, the team
   history from the repo's data/actuals.json (the actuals Action keeps that
   one file fresh), and Rivals, News, Odds and the snapshots say they are on
   the server only. ?backup=1 forces it, for testing. */
const BACKUP=typeof location!=="undefined"&&(/\.github\.io$/.test(String(location.hostname||""))
  ||/[?&]backup=1\b/.test(String(location.search||"")));
const REPO=BACKUP?"https://raw.githubusercontent.com/olbauday/FPL-Core-Insights/main/data":"/data/insights";
/* S7 (audit, 22 Nov 2026): one season, worked out from the date (a season
   starts in August), instead of being hard-coded in eight places */
const SEASON_Y=(()=>{const d=new Date(),y=d.getUTCFullYear();return d.getUTCMonth()>=7?y:y-1;})();
const SEASON=SEASON_Y+"-"+(SEASON_Y+1), LAST=(SEASON_Y-1)+"-"+SEASON_Y;
/* Live "actuals" feed: team GW history, per-player actual points, chips. Built
   locally by the server (scripts/build-actuals.mjs run every 15 minutes) and
   served same-origin, so Andy's own entry data never touches a public repo.
   One file feeds the planner header, every pitch card, the xFPL
   predicted-vs-actual panel, and the whole Tracker page.
   Contract: { season, team:{totalPlayers, gw:[{event,points,gwRank,orRank,bank,
   value,transfers,transferCost,bench,captain,off1m,off500k,off100k,transferDiff}],
   chips:{name:points}}, players:{ "<id>": {"<gw>":points} } }
   Newer feeds also publish the owner's official per-week history on each gw
   row: picks [{id,pos,multiplier,isC,isVC}] (1-11 the XI in formation order,
   12-15 the bench, auto subs already applied by the API), autoSubs [{out,in}],
   chip/chipLabel, totalPoints, ftAvailable (free transfers into that week) and
   ftNext (the builder-reconciled count into the following week), and
   finished/dataChecked from FPL's own event flags (read by weekFinal). Every reader
   falls back to today's behaviour when those fields are absent (an old feed).
   Unreachable or not yet built: every consumer already renders a clean waiting
   state, so this fails silently rather than blocking the main load. */
/* the season label the feed builder writes (FPL_SEASON) */
const FEED_SEASON=String(SEASON_Y+1);
/* a season as "25/26" (21 Nov 2026, Andy): takes "2025/26" or the year a
   season ends ("2026") */
/* C8 (audit, 22 Nov 2026): the dataset's kickoff_time is UTC written without
   a zone ("2026-08-21T19:00:00"), which a browser reads as local time, an
   hour early in Irish or UK summer time. Mark it as UTC. */
const utcKick=k=>{k=String(k||"");return k&&/T\d\d:\d\d(:\d\d)?$/.test(k)?k+"Z":k;};
const seasonShort=s=>{s=String(s);const m=s.match(/^(\d{4})\/(\d{2,4})$/);if(m)return m[1].slice(2)+"/"+m[2].slice(-2);
  const n=+s;return n>2000&&n<2100?String(n-1).slice(2)+"/"+String(n).slice(2):s;};
const ACTUALS_URL=BACKUP?"data/actuals.json":"/data/feeds/actuals.json";
const RIVALS_URL=BACKUP?null:"/data/feeds/rivals.json";
const DCD_URL=BACKUP?"data/dc-doubles.json":"/data/feeds/dc-doubles.json";
/* badges and photos: our server's cache, or the Premier League directly on Pages */
/* w=110: the half-size photo for small faces (audit follow-up) */
const imgSrc=(kind,code,w)=>BACKUP
  ?(kind==="shirt"||kind==="shirtgk"?`https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${esc(String(code||""))}${kind==="shirtgk"?"_1":""}-220.png`
    :kind==="badge"?`https://resources.premierleague.com/premierleague/badges/50/t${esc(String(code||""))}.png`
    :`https://resources.premierleague.com/premierleague25/photos/players/110x140/${esc(String(code||""))}.png`)
  :`/img/${kind}/${esc(String(code||""))}.png${kind==="player"?"?s="+String(SEASON_Y-1).slice(2)+String(SEASON_Y).slice(2)+(w?"&w="+w:""):""}`;
/* ---------- instant start ----------
   The last good copy of every data file (dataset CSVs and both feeds) is kept
   in IndexedDB, which has room for it where localStorage did not. On open the
   planner is built from that copy straight away, with no network wait, and the
   normal load then checks the server and refreshes only what changed.
   IndexedDB missing or failing (private mode, tests) just means no instant
   start: every call below degrades to a plain network load. */
const IDB={
  db:null,
  open(){
    if(this.db)return Promise.resolve(this.db);
    return new Promise((res,rej)=>{
      if(typeof indexedDB==="undefined")return rej(new Error("no indexedDB"));
      const q=indexedDB.open("fpl-signals",1);
      q.onupgradeneeded=()=>q.result.createObjectStore("kv");
      q.onsuccess=()=>{this.db=q.result;res(this.db);};
      q.onerror=()=>rej(q.error);});
  },
  async get(k){try{const db=await this.open();return await new Promise((res,rej)=>{
    const q=db.transaction("kv").objectStore("kv").get(k);q.onsuccess=()=>res(q.result??null);q.onerror=()=>rej(q.error);});}
    catch(e){return null;}},
  async set(k,v){try{const db=await this.open();await new Promise((res,rej)=>{
    const t=db.transaction("kv","readwrite");t.objectStore("kv").put(v,k);t.oncomplete=res;t.onerror=()=>rej(t.error);});}
    catch(e){}}
};
/* The snapshot the instant start reads: {v, commit, files:{url:text}, at}.
   SNAP_V changes when what is saved changes shape (2: last season's stats
   arrive as final rows only, 13 Oct 2026); an older copy is not used. */
const SNAP_V=3;   // 3 (1 Jan 2027): last season's row carries status_weeks
let _snap=null;
/* Every data read goes through here. In cache mode (the instant start) a file
   the snapshot holds is served from it; anything it lacks still comes from the
   network. Network reads are captured so a successful load can be saved as
   the next snapshot. */
async function dataText(url){
  if(S.fromCache&&_snap&&_snap.files&&_snap.files[url]!=null)return _snap.files[url];
  const r=await fetch(url);
  if(!r.ok)throw new Error(url+" → HTTP "+r.status);
  const t=await r.text();
  if(S.capture)S.capture[url]=t;
  return t;
}
/* F2/X3 (13 Oct 2026): what the model said before each deadline. Live
   snapshots (predictions.json) are taken by the server from GW7; the GW1-6
   series (backtest.json) is today's model run on the data as it stood before
   each deadline, and is always labelled as a backtest. */
async function loadPredictions(){
  const one=async u=>{try{const d=JSON.parse(await dataText(u));return d&&d.gw?d:null;}catch(e){return null;}};
  if(BACKUP){S.predLive=null;S.predBack=null;return;}
  const [live,back]=await Promise.all([one("/data/feeds/predictions.json"),one("/data/feeds/backtest.json")]);
  S.predLive=live;S.predBack=back;
}
/* The true one-week error: each player's pre-deadline projection against
   the points he scored, every player with both, finished weeks only. A live
   snapshot is used where one exists, else the backtest. */
function trueAccuracy(){
  const A=S.playerActuals;if(!A)return null;
  const weeks=[],rows=[];
  const posOf=new Map(((S.model&&S.model.players)||[]).map(p=>[String(p.id),p.pos]));
  for(let g=1;g<=38;g++){
    if(!weekFinal(g))continue;
    const live=S.predLive&&S.predLive.gw&&S.predLive.gw[g], back=S.predBack&&S.predBack.gw&&S.predBack.gw[g];
    const snap=live||back;if(!snap||!snap.players)continue;
    const src=live?"live":"backtest";
    let n=0,ae=0,b=0;
    Object.entries(snap.players).forEach(([id,pred])=>{
      const a=A[id]||A[+id];const pts=a?(a[g]??a[String(g)]):null;if(pts==null)return;
      n++;ae+=Math.abs(pred-pts);b+=pred-pts;rows.push({pos:posOf.get(String(id))||0,e:pred-pts});});
    if(n)weeks.push({g,src,n,mae:ae/n,bias:b/n});
  }
  if(!rows.length)return null;
  const sum=r=>({n:r.length,mae:r.reduce((s,x)=>s+Math.abs(x.e),0)/r.length,bias:r.reduce((s,x)=>s+x.e,0)/r.length});
  const byPos={};[1,2,3,4].forEach(k=>{const r=rows.filter(x=>x.pos===k);if(r.length)byPos[k]=sum(r);});
  return {all:sum(rows),weeks,byPos,live:weeks.filter(w=>w.src==="live").length,back:weeks.filter(w=>w.src==="backtest").length};
}
/* Redesign wave 1: FPL's own price predictor and live set-piece orders,
   which the dataset mirror does not carry (server /api/fpl-players). */
/* wave 3: ownership among the 50 managers ranked around you (server job) */
async function loadNeighbours(){
  if(BACKUP){S.neighbours=null;return;}
  try{const d=JSON.parse(await dataText("/data/feeds/neighbours.json"));if(d&&d.own)S.neighbours=d;}
  catch(e){if(!/HTTP 404/.test(String(e&&e.message)))loadWarn("rank neighbours");}
}
/* This Week batch 1 (22 Nov 2026): the field sample (near you, top 10k),
   the rank bands and the price log, from the server's jobs */
async function loadFieldFeeds(){
  S.field=null;S.rankBands=null;S.priceLog=null;if(BACKUP)return;
  const one=async(name,key,ok)=>{try{const d=JSON.parse(await dataText("/data/feeds/"+name+".json"));if(ok(d))S[key]=d;}
    catch(e){if(!/HTTP 404/.test(String(e&&e.message)))loadWarn(name);}};
  await Promise.all([one("field","field",d=>d&&d.gws),one("rankbands","rankBands",d=>d&&d.bands),one("pricelog","priceLog",d=>d&&d.samples)]);
}
/* Penalties: FPL's order, except where this season's kicks and a published
   source agree on someone else (research/setpieces.md, 19 Oct 2026). */
const PEN_OVERRIDE={COV:"Torp",NEW:"Wissa",SUN:"Le Fée"};
/* TV channels per match (Teams > Matches): the Irish listings, pushed to the
   server weekly from Andy's PC (scripts/fetch-tv.mjs). Optional. */
async function loadTv(){
  if(BACKUP){S.tv=null;return;}
  try{const d=JSON.parse(await dataText("/api/tv"));S.tv=d&&Array.isArray(d.matches)?d:null;}
  catch(e){S.tv=null;}
}
async function loadFplLive(){
  if(BACKUP){S.fplLive=null;return;}
  try{const d=JSON.parse(await dataText("/api/fpl-players"));if(d&&d.players)S.fplLive=d;}
  catch(e){loadWarn("FPL price predictor and set-piece orders");}
}
/* FPL's per-match DefCon for double gameweeks (scripts/build-actuals.mjs
   writes it). Optional: without it a double keeps the rebuilt counts. */
async function loadDcDoubles(){
  try{const d=JSON.parse(await dataText(DCD_URL));S.dcDoubles=d&&d.gws?d:null;}
  catch(e){S.dcDoubles=null;}
}
/* F53 (13 Oct 2026): every part of the load that fails is named here and
   listed under the footer, instead of the page quietly using a weaker model */
function loadWarn(what){(S.loadWarnings=S.loadWarnings||[]).includes(what)||S.loadWarnings.push(what);}
async function loadRivals(){
  if(!RIVALS_URL)return;
  try{
    const d=JSON.parse(await dataText(RIVALS_URL));
    if(d&&d.season&&String(d.season)!==FEED_SEASON){loadWarn("rivals feed (season "+d.season+")");return;}
    if(d&&Array.isArray(d.standings))S.rivalsFeed=d;
  }catch(e){ /* a 404 is the waiting state; anything else is named (F53) */
    if(!/HTTP 404/.test(String(e&&e.message)))loadWarn("rivals feed");
  }
}
async function loadActuals(){
  try{
    const d=JSON.parse(await dataText(ACTUALS_URL));
    /* F54: a feed from another season is not shown under this season's labels */
    if(d.season&&String(d.season)!==FEED_SEASON){loadWarn("your team feed (season "+d.season+", expected "+FEED_SEASON+")");return;}
    if(d.team&&Array.isArray(d.team.gw)){
      S.tracker={season:d.season,totalPlayers:d.team.totalPlayers,gw:d.team.gw,chips:d.team.chips||null,
        purchase:d.team.purchase||null};
      /* F8: the header's overall rank was never set; it is the latest week's */
      const ranked=d.team.gw.filter(r=>r.orRank!=null);
      if(ranked.length){const lr=ranked.reduce((x,y)=>(y.event>x.event?y:x));S.entryRank=lr.orRank;S.entryRankGw=lr.event;
        /* C12 (audit): during a week in play the rank is live, not final */
        S.entryRankLive=lr.finished===false;}
      const am={};d.team.gw.forEach(row=>{if(row.event!=null&&row.points!=null)am[row.event]=row.points;});
      S.actuals=am;
    }
    if(d.players)S.playerActuals=d.players;
  }catch(e){
    /* F53: a 404 means not published yet (waiting states stay); anything
       else is a failure and is named under the footer */
    if(!/HTTP 404/.test(String(e&&e.message)))loadWarn("your team feed");
  }
}
/* F55: is a gameweek's score final? The feed publishes a row as soon as a
   week kicks off, so the latest row can be a partial, in-play score. A
   finished flag on the feed row wins when the builder publishes one;
   otherwise the dataset's own finished flag for that week decides. Until
   then the score is shown as "so far" with a live tag, never as final. */
function weekFinal(e){
  const row=S.tracker&&Array.isArray(S.tracker.gw)?S.tracker.gw.find(r=>r.event===e):null;
  if(row&&row.finished!=null)return !!row.finished;
  const ev=(S.events||[]).find(x=>x.id===e);
  return !!(ev&&ev.finished);
}
const LIVE_TAG=`<span class="livetag" title="This gameweek is still being played. The score is partial until FPL marks the week finished.">live</span>`;
/* F56: a figure taken from last season, blended with pre-season, estimated
   or assumed used to print exactly like this season's own. Each helper
   returns a small muted tag naming its source, or nothing when the figure is
   this season's own. The title says what was used and why. */
const srcTag=(t,why)=>`<span class="srctag" title="${String(why).replace(/"/g,"&quot;")}">${t}</span>`;
function formTag(p){
  if(!p)return "";
  if(p.formSrc==="2025/26")return srcTag("25/26","Form is last season's (2025/26): he has no minutes this season yet.");
  if(p.formSrc==="25/26 + pre-season")return srcTag("25/26+","Form blends last season (2025/26) with pre-season: he has no minutes this season yet.");
  if(p.formSrc==="price prior")return srcTag("est.","Form is estimated from his price and club: no minutes this season or last.");
  return "";
}
function minsTag(p){
  if(!p||!(p.xMins>0))return "";
  if(p.minsSrc==="no history")return srcTag("est.","Expected minutes estimated from his price within his club: no Premier League minutes to go on.");
  if(p.minsSrc==="pre-season")return srcTag("pre","Expected minutes taken from pre-season: no Premier League minutes to go on.");
  return "";
}
function availTag(p){
  return p&&p.availAssumed?srcTag("assumed","FPL flags him but gives no chance of playing, so 50% is assumed."):"";
}
const TEAM_ID="301830", STATE_VERSION=4;
/* F101 (bundle 10): whose team this is, in one place (the server and feed
   builder take the id from FPL_TEAM_ID / FPL_ENTRY_ID) */
const IDENTITY={team:"Armitage Shanks",manager:"Andrew Kenny",id:TEAM_ID};
/* Tabs are real routes, so they can be bookmarked and opened in a new tab. */
/* Redesign wave 1 (19 Oct 2026): eight pages in one bar, in Andy's order.
   League is Tracker (default) and Rivals as tabs; Status is the xFPL model
   page plus the data freshness list. Odds and Transfers stay reachable by
   link (Signals, Players) until wave 8 gives their features new homes. */
const NAV=[["squad","Planner"],["signals","Signals"],["table","Player Data"],["fixtures","Teams"],
  ["tracker","League"],["chips","Chips"],["news","News"],["xfpl","Status"]];
/* hidden pages light the bar item they belong to */
const NAV_HOME={rivals:"tracker",transfers:"squad",odds:"fixtures"};
const TAB_LABEL={squad:"Planner",signals:"Signals",table:"Player Data",fixtures:"Teams",tracker:"League",rivals:"Rivals",
  chips:"Chips",news:"News",xfpl:"Status",transfers:"Transfers",odds:"Odds"};
const TABPATH={squad:"planner",transfers:"transfers",rivals:"league/rivals",chips:"chips",tracker:"league",
  table:"player-data",xfpl:"status",odds:"odds",fixtures:"teams",news:"news",signals:"signals"};
/* old bookmarks keep working */
const FROM_ROUTE={...Object.fromEntries(Object.entries(TABPATH).map(([k,v])=>[v,k])),
  "team-planner":"squad","players":"table","fixtures":"fixtures","tracker":"tracker","xfpl-model":"xfpl",
  /* 22 Nov 2026: Rivals folded into League */
  "rivals":"tracker","league/rivals":"tracker"};
function routeFor(tab){return "#/"+(TABPATH[tab]||"planner");}
/* A pop-up belongs to the page it was opened on: leaving the page closes it
   (audit 22 Nov 2026: one opened from #/transfers stayed over the next page) */
function closePops(){S.pop=null;S.popTab=null;S.cmp=null;S.cardId=null;S.pMenu=null;}
const sgTabKey=k=>({transfers:"players",squad:"season",teams:"clubs"})[k]||(["players","clubs","markets","season"].includes(k)?k:"players");
function applyHash(){
  const h=(location.hash||"").replace(/^#\/?/,"").replace(/\/$/,"");
  /* Signals tabs have their own links: #/signals/transfers and so on */
  const sg=/^signals\/(transfers|squad|teams|players|clubs|season)$/.exec(h);
  /* Bundle C (22 Nov 2026): the tabs are Players, Clubs and My Season; old
     links (Transfers, My Squad, Teams) land on their new homes */
  if(sg)sg[1]=sgTabKey(sg[1]);
  if(sg){const ch=S.tab!=="signals"||S.sgTab!==sg[1];if(ch)closePops();S.tab="signals";S.sgTab=sg[1];return ch;}
  const t=FROM_ROUTE[h];
  if(t&&t!==S.tab){closePops();S.tab=t;return true;}
  return false;
}
const APP_VERSION="14.24.1";
/* The Convergence mark (25 Nov 2026, Andy): three blades meeting at one point,
   in the UI green. Source and every size: design/brand/. */
const LOGO=`<svg width="40" height="40" viewBox="0 0 40 40" style="flex:none" role="img" aria-label="FPL Signals"><g transform="translate(0.80 3.68) scale(0.19200)"><polygon points="56,6 100,6 198,84 148,79" fill="#2DDC87"/><polygon points="30,61 198,86 12,103" fill="#2DDC87"/><polygon points="0,164 58,164 192,92 114,99" fill="#2DDC87"/></g></svg>`;
/* ---------- UK time ----------
   Every displayed date or time is Europe/London, whatever zone the viewer's
   device is set to. Deadlines carry the GMT/BST label, derived from Intl so
   summer time is never hard-coded. */
const UK_TZ="Europe/London";
function ukFmt(d,opts){try{return new Date(d).toLocaleString("en-GB",{timeZone:UK_TZ,...(opts||{})});}catch(e){return "";}}
function ukZone(d){
  try{return (new Intl.DateTimeFormat("en-GB",{timeZone:UK_TZ,timeZoneName:"short"})
    .formatToParts(new Date(d==null?Date.now():d)).find(p=>p.type==="timeZoneName")||{}).value||"";}
  catch(e){return "";}
}
function ukDeadline(d){return ukFmt(d,{weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})+" "+ukZone(d);}
function ukHHMM(d){return ukFmt(d,{hour:"2-digit",minute:"2-digit"});}
function agoMin(v){if(v==null)return null;const t=typeof v==="number"?v:Date.parse(v);
  if(!isFinite(t))return null;return Math.max(0,Math.round((Date.now()-t)/60000));}
function agoText(v){const m=agoMin(v);if(m==null)return "—";
  if(m<1)return "just now";if(m<60)return m+" min ago";
  const h=Math.round(m/60);if(h<24)return h+"h ago";return Math.round(h/24)+"d ago";}
/* "today 15:30" for a London-today timestamp, "6 Oct 14:00" otherwise */
function ukWhen(v){if(v==null||agoMin(v)==null)return "—";
  const sameDay=ukFmt(v,{day:"numeric",month:"short"})===ukFmt(Date.now(),{day:"numeric",month:"short"});
  return (sameDay?"today":ukFmt(v,{day:"numeric",month:"short"}))+" "+ukHHMM(v);}
const POS={1:"GKP",2:"DEF",3:"MID",4:"FWD"};
const POSNAME={Goalkeeper:1,Defender:2,Midfielder:3,Forward:4,
 GKP:1,DEF:2,MID:3,FWD:4,GK:1,Goalkeepers:1,Defenders:2,Midfielders:3,Forwards:4};
const posOf=v=>POSNAME[String(v||"").trim()]||POSNAME[String(v||"").trim().replace(/s$/,"")]||0;
const SHAPE={1:2,2:5,3:5,4:3};

/* Squad exactly as picked for GW1 */
/* purchase prices, so the list can show what each player cost against what he
   would now sell for */
const SEED=[["Raya","ARS",1,6.0],["Dubravka","TOT",1,4.0],
 ["Calafiori","ARS",2,5.5],["Maguire","MUN",2,5.0],["De Cuyper","BHA",2,4.5],
 ["O'Shea","IPS",2,4.0],["O'Nien","SUN",2,4.0],
 ["B.Fernandes","MUN",3,12.0],["Mbeumo","MUN",3,8.0],["Szoboszlai","LIV",3,7.0],
 ["Tzolis","ARS",3,6.5],["Slater","HUL",3,4.5],
 ["Haaland","MCI",4,15.5],["João Pedro","CHE",4,7.5],["Calvert-Lewin","LEE",4,6.0]];
/* letters accent-stripping leaves alone ("Gro\u00df" matched no bookmaker's "Gross") */
const FOLD={"\u00df":"ss","\u00f8":"o","\u00e6":"ae","\u0153":"oe","\u0142":"l","\u0111":"d","\u00f0":"d","\u0131":"i","\u00fe":"th"};
const foldName=s=>String(s||"").toLowerCase().replace(/[\u00df\u00f8\u00e6\u0153\u0142\u0111\u00f0\u0131\u00fe]/g,c=>FOLD[c]).normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const norm=s=>foldName(s).replace(/[^a-z]/g,"");

/* Community chip consensus, gathered Aug 2026 */

/* ---------- kits ---------- */
const KITS={ARS:{b:"#EF0107",s:"#FFFFFF"},MCI:{b:"#6CABDD",s:"#6CABDD"},LIV:{b:"#C8102E",s:"#C8102E"},
 MUN:{b:"#DA291C",s:"#DA291C"},CHE:{b:"#034694",s:"#034694"},TOT:{b:"#FFFFFF",s:"#FFFFFF"},
 AVL:{b:"#670E36",s:"#95BFE5"},NEW:{b:"#FFFFFF",s:"#241F20",p:1,t:"#241F20"},
 BHA:{b:"#FFFFFF",s:"#0057B8",p:1,t:"#0057B8"},BOU:{b:"#DA291C",s:"#000000",p:1,t:"#000000"},
 BRE:{b:"#FFFFFF",s:"#E30613",p:1,t:"#E30613"},CRY:{b:"#1B458F",s:"#1B458F",p:1,t:"#C4122E",w:5},
 EVE:{b:"#003399",s:"#003399"},FUL:{b:"#FFFFFF",s:"#000000"},NFO:{b:"#DD0000",s:"#DD0000"},
 WHU:{b:"#7A263A",s:"#1BB1E7"},WOL:{b:"#FDB913",s:"#231F20"},LEE:{b:"#FFFFFF",s:"#FFFFFF"},
 COV:{b:"#78D0F3",s:"#78D0F3"},HUL:{b:"#F5A12D",s:"#000000",p:1,t:"#000000"},
 IPS:{b:"#3A64A3",s:"#FFFFFF"},SUN:{b:"#FFFFFF",s:"#EB172B",p:1,t:"#EB172B"},
 BUR:{b:"#6C1D45",s:"#99D6EA"},LEI:{b:"#003090",s:"#003090"},SOU:{b:"#FFFFFF",s:"#D71920",p:1,t:"#D71920"},
 _d:{b:"#8A7FA8",s:"#6E6489"}};
const GK_KIT={b:"#2ED47A",s:"#1B9E56"};
const BODY="M13.5 6 L11 7.2 L11 34 L29 34 L29 7.2 L26.5 6 L24.5 8.4 Q20 11.6 15.5 8.4 Z";
/* Team crest with a graceful fallback to the shirt graphic — same onerror
   pattern already used for player photos, so a wrong/missing badge never
   breaks the layout, it just silently shows the shirt instead. */
/* Free transfers available this gameweek.
   FPL rules (confirmed from the official site + multiple sources, 2025/26+):
   • 1 FT granted at each deadline; unused ones roll over, capped at 5.
   • Triple Captain and Bench Boost do NOT consume the weekly transfer.
   • Wildcard and Free Hit DO use that week's transfer, but banked FTs are kept.
   The only reliable source is the feed (it depends on real transfer + chip
   history the client can't fully see), so ftFromFeed() is preferred; S.ft is a
   local fallback until the feed publishes ftAvailable. */
/* Player Data's Pr xFPL window — an explicit range rather than a plain "N
   gameweeks ahead" count, since a range can usefully start somewhere other
   than the current gameweek (e.g. GW7 to GW12 while sat in GW3). 0 means
   unset; From defaults to the current gameweek, so leaving it alone and only
   moving To gives the simpler "N gameweeks ahead" behaviour for free. */
function lGwRange(){
  const g=S.model?S.model.next.id:1;
  const from=clamp(S.lGwFrom||g,1,38);
  const to=clamp(S.lGwTo||Math.min(38,from+4),from,38);
  return {from,to,count:to-from+1};
}
function ftFromFeed(){
  if(!S.tracker||!Array.isArray(S.tracker.gw)||!S.model)return null;
  const g=S.model.next.id;
  const rows=S.tracker.gw.slice().sort((a,b)=>a.event-b.event);
  if(!rows.length)return null;
  /* Only the builder's reconciled number is ever reported here. The builder
     follows the official rules (start at 1, +1 a week capped at 5, Wildcard
     and Free Hit weeks carry the bank unchanged) and reconciles against the
     hits actually charged, then publishes ftNext, the count carried INTO the
     following gameweek, on every row. Rebuilding the count client-side went
     wrong twice (the +1 applied in GW1, and S.tracker.chips read as
     name→gameweek when it stores name→points), so no local reconstruction
     remains: a feed without these fields returns null and the header falls
     back to the local tracker, labelled as such, never as official. */
  const prev=rows.filter(r=>r.event<g);
  const last=prev[prev.length-1];
  if(last&&last.event===g-1&&last.ftNext!=null)return clamp(last.ftNext,0,5);
  /* The viewed week has already started (its row exists): its own published
     ftAvailable is the count that was available at that deadline. */
  const cur=rows.find(r=>r.event===g);
  if(cur&&cur.ftAvailable!=null)return clamp(cur.ftAvailable,0,5);
  return null;
}
function freeTransfers(){const f=ftFromFeed();return f==null?(S.ft??1):f;}
/* Whether the shown count is the feed's, local tracking's, or just the raw
   untracked default — shown in the UI so it's clear how trustworthy it is. */
function ftSource(){return ftFromFeed()!=null?"feed":(S.ftLastGw?"local":"default");}
function badgeOrShirt(t,size){
  const sz=size||20;
  return `<span style="display:inline-flex;align-items:center;justify-content:center;width:${sz}px;height:${sz}px;flex:none">
    <img src="${imgSrc("badge",t.code)}"
      alt="" style="width:${sz}px;height:${sz}px;object-fit:contain;display:block"
      onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'">
    <span style="display:none">${shirtSVG((t.short||"").toUpperCase(),false,sz)}</span></span>`;
}
/* Bundle 9 (13 Oct 2026): the sprite. A design is registered once (its
   gradients and clip paths go in the sprite's defs, the drawing in a
   <symbol>) and every copy on the page is a two-element <use>. The Planner
   carried 500+ full inline SVGs (about 500 KB) for ~130 distinct designs. */
const _spriteDone=new Set();
function spriteAdd(id,defs,symbol){
  if(_spriteDone.has(id))return;
  const sp=typeof document!=="undefined"&&document.getElementById&&document.getElementById("sprite");
  if(!sp||!sp.insertAdjacentHTML)return;           // no page (snapshot vm): callers keep working
  _spriteDone.add(id);
  if(defs)sp.querySelector("defs").insertAdjacentHTML("beforeend",defs);
  sp.insertAdjacentHTML("beforeend",symbol);
}
function shirtSVG(short,isGK,size){
  const sid="k"+String(short||"d").replace(/[^A-Za-z0-9]/g,"")+(isGK?"g":"o");
  if(_spriteDone.has(sid)||(typeof document!=="undefined"&&document.getElementById&&document.getElementById("sprite"))){
    if(!_spriteDone.has(sid)){
      const full=shirtSVGFull(short,isGK);
      const m=/<defs>([\s\S]*?)<\/defs>([\s\S]*)<\/svg>/.exec(full);
      spriteAdd(sid,m[1],`<symbol id="${sid}" viewBox="0 0 40 40">${m[2]}</symbol>`);
    }
    if(_spriteDone.has(sid))return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true" style="display:block;flex:none"><use href="#${sid}"/></svg>`;
  }
  return shirtSVGFull(short,isGK,size);
}
function shirtSVGFull(short,isGK,size){
  size=size||40;
  const k=isGK?GK_KIT:(KITS[short]||KITS._d);
  const light=["#FFFFFF","#FFF200","#F5A12D","#FDB913","#78D0F3"].includes(k.b);
  const st=light?"#4A4458":"rgba(0,0,0,.4)";const id="c"+(short||"d")+(isGK?"g":"o");
  let str="";if(k.p){const w=k.w||3;for(let x=11;x<29;x+=w*2)str+=`<rect x="${x}" y="5" width="${w}" height="30" fill="${k.t}"/>`;}
  return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true" style="display:block;flex:none">
   <defs><clipPath id="${id}"><path d="${BODY}"/></clipPath></defs>
   <path d="M13.5 6 L5.5 10.5 L8.5 17.5 L11.6 15.4 L11 7.2 Z" fill="${k.s}" stroke="${st}" stroke-width=".9" stroke-linejoin="round"/>
   <path d="M26.5 6 L34.5 10.5 L31.5 17.5 L28.4 15.4 L29 7.2 Z" fill="${k.s}" stroke="${st}" stroke-width=".9" stroke-linejoin="round"/>
   <path d="${BODY}" fill="${k.b}"/><g clip-path="url(#${id})">${str}</g>
   <path d="${BODY}" fill="none" stroke="${st}" stroke-width=".9" stroke-linejoin="round"/>
   <path d="M15.5 8.4 Q20 11.6 24.5 8.4" fill="none" stroke="${st}" stroke-width="1.1"/></svg>`;
}
/* Absolute bands on points per gameweek */
function ptsCol(v){
  if(v>=7)return[...PBAND[7],"elite"];
  return PBAND[clamp(Math.floor(v),0,6)];
}
/* Eight steps, dark red through to bright green — one band per whole point */
const PBAND=[["#4A0010","#FFD9DF"],["#96122A","#FFE3E8"],["#D4545E","#3A0009"],
  ["#E0631E","#2A1000"],["#2E9E52","#EAFFF1"],["#3FBF63","#06240F"],
  ["#5FE083","#04250D"],["#7DFB9E","#042A0E"]];
/* One seven-step ramp, dark red through to bright green, used for both
   projected points and fixture difficulty so the two read consistently. */
/* Fixture difficulty (20 Nov 2026, Andy): one five-step scale everywhere,
   light green (easiest) through neutral grey to deep red (hardest); the
   lightness changes at every step so it reads without colour too. */
const FDR5={1:["#2BD47D","#04210F"],2:["#1E7A4D","#E2F8EC"],3:["#3A3A3A","#E4E4E4"],4:["#B54A2C","#FFF1EC"],5:["#7E1733","#FFDDE5"]};
const fdrBand=d=>Math.min(5,Math.max(1,Math.round(+d)||3));
/* THE fixture chip (Andy's pick B, 20 Nov 2026): a strip of equal cells,
   three capitals, "@" before an away opponent (drawn by CSS), and a
   difficulty bar along the bottom of each cell. Every fixture on the site
   uses it; the colours come from FDR5. */
function fxChip(opp,home,diff,o){
  o=o||{};const d=fdrBand(diff),code=esc(String(opp||"").slice(0,3).toUpperCase());
  return `<span class="fxc d${d}${home?"":" aw"}${o.cls?" "+o.cls:""}" title="${esc(o.title||`${opp} ${home?"(home)":"(away)"} · difficulty ${d}`)}"${o.attr||""}>${code}</span>`;
}
const fxBlank=(t,cls)=>`<span class="fxc bl${cls?" "+cls:""}" title="${esc(t||"No fixture")}">–</span>`;
const fxRun=(h,cls)=>`<span class="fxrun${cls?" "+cls:""}">${h}</span>`;
/* one gameweek for a player: a double stacks its two chips */
function fxGW(p,e){
  const q=p.gw[e];if(!q||q.blank||!q.fixtures.length)return fxBlank(`GW${e}: no fixture`);
  const ch=q.fixtures.map(f=>{const d=fdrBand(posDiff(p,f));return fxChip(f.opp,f.home,d,{title:`GW${e}: ${f.oppName||f.opp} ${f.home?"(home)":"(away)"} · difficulty ${d}`});});
  return ch.length>1?`<span class="fxdbl">${ch.join("")}</span>`:ch[0];
}
function fxNext(p,g,n,cls){let h="";for(let e=g;e<g+n&&e<=38;e++)h+=fxGW(p,e);return fxRun(h,cls);}
/* One pill renderer so every fixture looks the same wherever it appears.
   Away games are italic. */
/* THE fixture pill. Every tab uses this so colour, italics and abbreviation
   behave identically: away games are italic, home games upright. */
/* Which difficulty applies to this player: keepers and defenders are judged on
   the opponent's attack, midfielders and forwards on their defence. */
function posDiff(p,f){return p.pos<=2?(f.diffDef??f.diff):(f.diffAtt??f.diff);}

/* ---------- CSV ---------- */
function parseCSV(text){
  const rows=[];let f="",row=[],q=false;
  for(let i=0;i<text.length;i++){const c=text[i];
    if(q){if(c==='"'){if(text[i+1]==='"'){f+='"';i++;}else q=false;}else f+=c;}
    else if(c==='"')q=true;
    else if(c===","){row.push(f);f="";}
    else if(c==="\n"){row.push(f);rows.push(row);row=[];f="";}
    else if(c!=="\r")f+=c;}
  if(f.length||row.length){row.push(f);rows.push(row);}
  if(!rows.length)return[];
  const head=rows[0].map(h=>h.trim());
  return rows.slice(1).filter(r=>r.length>1).map(r=>{
    const o={};head.forEach((h,i)=>o[h]=r[i]);return o;});
}
const num=v=>{const n=parseFloat(v);return isNaN(n)?0:n;};

/* ---------- state ---------- */
const S={players:null,teams:null,fixtures:null,events:null,model:null,last:null,
 squad:null,original:null,captain:null,vice:null,forceXI:null,subFrom:null,
 flagged:[],benchOrder:null,bank:0,ft:1,chips:{},horizon:1,tab:"squad",
 loading:false,progress:"",err:null,stamp:null,seeded:false,
 status:null,statusAt:0,statusErr:null,datasetCommit:null,newsFetchedAt:null,
 news:[],social:[],squadNews:[],newsSources:{},flags:null,pNews:{},nwCat:'all',nwIr:'chg',nwSo:'all',cardTab:'overview',entryRank:null,ignored:[],odds:[],oddsDemo:false,oddsLog:[],oddsState:'nokey',oddsKey:'',oddsErr:'',oddsTeams:null,oddsView:'att',oddsMarkets:null,rivals:[],rivalSel:0,rivalsFeed:null,rivalPick:null,rivalGwView:"next",newsState:"idle",newsWindow:24,expand:{},pendingOpt:null,planByGw:{},ftLastGw:0,tracker:null,trkStat:"points",trkGwStart:0,trkGwAll:false,actuals:null,playerActuals:{},xfplGW:0,
 fPos:0,fTeam:0,fMin:3.5,fMax:16,startGW:0,lPos:0,lTeam:0,lSearch:"",lMin:0,lMax:16,lHorizon:5,lGwFrom:0,lGwTo:0,lWin:38,iconF:[],spF:null,starOnly:false,stars:[],fSearch:"",sortKey:"pred",sortDir:"desc",
 lSort:"pred",lDir:"desc",fixMode:"grid",tLens:"all",tWin:1,tOpen:null,tSort:null,tDir:"desc",mGw:null,tv:null,
 outList:[],selected:null,menuOpen:false,compare:null,replacedBy:{},dash:{},sqView:'pitch',sqSort:'pos',sqDir:'asc',cardId:null,chipView:'fh',chipHalf:null,fhForm:null,wcForm:null};
const LS={get(k){try{return JSON.parse(localStorage.getItem("fpl3:"+k));}catch(e){return null;}},
 set(k,v){try{localStorage.setItem("fpl3:"+k,JSON.stringify(v));}catch(e){}}};

/* ============================================================
   LOADING
   ============================================================ */
async function getCSV(path){
  return parseCSV(await dataText(`${REPO}/${path}`));
}
/* One cheap call that drives the status chip, the provenance footer and the
   should-we-redownload decision. Failures keep the last known copy so the
   footer never blanks; the chip reports the server as unreachable instead. */
async function loadStatus(){
  try{
    if(BACKUP)throw new Error("backup copy: no server");
    const r=await fetch("/api/status");
    if(!r.ok)throw new Error("HTTP "+r.status);
    S.status=await r.json();S.statusAt=Date.now();S.statusErr=null;
  }catch(e){S.statusErr=String(e.message||e);}
  return S.statusErr?null:S.status;
}
/* Runs on every page open and on every "Check now". The dataset itself is
   ~12 MB, so it is only re-downloaded when the server's mirrored commit
   differs from the copy the model was built from (S.datasetCommit); the
   status, feeds and everything light refresh every time. */
/* F75 (bundle 9): progress shows on the Check now / Load buttons without
   redrawing the whole page; with no such button on screen it draws once. */
function setProgress(t){
  S.progress=t;
  const bs=typeof document!=="undefined"&&document.querySelectorAll?document.querySelectorAll('button[onclick="act(\'load\')"]'):[];
  if(bs.length)bs.forEach(b=>{b.textContent=t||"…";});else render();
}
async function loadAll(force,opts){
  /* opts.fromSnap: the instant start. Build from the saved snapshot with no
     network wait and no status call; the normal load that follows checks the
     server and refreshes anything newer. */
  const fromSnap=!!(opts&&opts.fromSnap&&_snap);
  S.loading=true;S.err=null;
  /* the instant start reuses the status saved with the snapshot, so the
     gameweek and the chip are right from the first frame; the chip says it is
     checking until the live status call answers */
  if(fromSnap&&_snap.status&&!S.status){S.status=_snap.status;S.statusAt=_snap.statusAt||_snap.at;S.statusPending=true;}
  render();
  const st=fromSnap?null:await loadStatus();
  if(!fromSnap)S.statusPending=false;
  const commit=fromSnap?_snap.commit:(st&&st.dataset?st.dataset.commit:null);
  const sameData=!!S.model&&commit!=null&&S.datasetCommit===commit;
  if(!fromSnap&&((sameData&&!force)||(!st&&S.model&&!BACKUP))){
    /* nothing new on the server (or the server is unreachable): keep the
       built model, refresh the light feeds, and re-render once */
    S.capture={};
    await Promise.all([loadActuals(),loadRivals(),loadPredictions(),loadFplLive(),loadNeighbours(),loadDcDoubles(),loadTv(),loadFieldFeeds()]);
    if(_snap&&_snap.files){Object.assign(_snap.files,S.capture);_snap.at=Date.now();
      if(st){_snap.status=st;_snap.statusAt=S.statusAt;}IDB.set("snap",_snap);}
    S.capture=null;
    buildModel();dedupeSquad();snapshotPredictions();localFtTrack();
    syncOfficialSquad();
    S.loading=false;setProgress("");if(typeof warmChips==="function")warmChips();
    savePaint();
    return;
  }
  S.fromCache=fromSnap;S.capture=fromSnap?null:{};
  S.loadWarnings=[];S.fixFail=[];let calendarFailed=false;
  try{
    setProgress("players and prices…");
    const [players,pstats,teams]=await Promise.all([
      getCSV(`${SEASON}/players.csv`),
      getCSV(`${SEASON}/playerstats.csv`),
      getCSV(`${SEASON}/teams.csv`)]);

    setProgress("last season…");
    let lastStats=[];
    try{lastStats=await getCSV(`${LAST}/playerstats.csv`);}catch(e){loadWarn("last season's player stats");}
    /* playerstats holds one row per player per gameweek, in no fixed order,
       and every join below keeps the LAST row it meets. Sorted by gameweek
       first, that last row is always the latest one. Unsorted, 326 of 667
       players were read from an older week on 12 Oct 2026 (stale totals,
       form, prices and injury flags shown as current). */
    const byGw=(a,b)=>(num(a.gw)||0)-(num(b.gw)||0);
    pstats.sort(byGw);lastStats.sort(byGw);

    setProgress("fixtures…");
    const fixtures=[];
    /* Current-season team output, accumulated from the very rows already being
       parsed for the fixture list. No extra requests: the xG columns are in the
       same CSV. Keyed by team code here because S.teams is not built yet. */
    const cstat={};
    for(let batch=1;batch<=38;batch+=8){
      const jobs=[];
      for(let gw=batch;gw<batch+8&&gw<=38;gw++){
        jobs.push(getCSV(`${SEASON}/By%20Gameweek/GW${gw}/fixtures.csv`).catch(e=>{if(!/HTTP 404/.test(e.message))S.fixFail.push(gw);return[];}));
      }
      (await Promise.all(jobs)).forEach(rows=>rows.forEach(f=>{
        /* the gameweek folders also carry EFL Cup ties — those are not FPL
           fixtures and were producing duplicate/incorrect opponents */
        const mid=String(f.match_id||"");
        if(mid&&!/-prem-/.test(mid))return;
        if(f.home_team&&f.away_team)fixtures.push({
          event:Math.round(num(f.gameweek)),h:Math.round(num(f.home_team)),a:Math.round(num(f.away_team)),
          hElo:num(f.home_team_elo),aElo:num(f.away_team_elo),
          kickoff:utcKick(f.kickoff_time),finished:String(f.finished).toLowerCase()==="true",
          hs:f.home_score===""?null:num(f.home_score),as:f.away_score===""?null:num(f.away_score)});
        const fin=String(f.finished).toLowerCase()==="true";
        const hsv=f.home_score,asv=f.away_score;
        if(fin&&hsv!==""&&hsv!=null&&asv!==""&&asv!=null){
          [[Math.round(num(f.home_team)),true],[Math.round(num(f.away_team)),false]].forEach(([code,hm])=>{
            if(!code)return;
            const c=cstat[code]=cstat[code]||{n:0,gf:0,ga:0,xg:0,xga:0,npxg:0};
            c.n++;
            c.gf+=num(hm?hsv:asv); c.ga+=num(hm?asv:hsv);
            c.xg  +=num(hm?f.home_expected_goals_xg:f.away_expected_goals_xg);
            c.xga +=num(hm?f.away_expected_goals_xg:f.home_expected_goals_xg);
            c.npxg+=num(hm?f.home_non_penalty_xg:f.away_non_penalty_xg);
          });
        }
      }));
      setProgress(`fixtures… ${Math.min(38,batch+7)}/38`);
    }
    /* Pre-season friendlies carry the only real signal on who is starting
       before a ball is kicked in the league */
    setProgress("pre-season minutes…");
    const pre={};
    try{
      const rows=await getCSV(`${SEASON}/By%20Tournament/Friendlies/GW0/playermatchstats.csv`);
      rows.forEach(r=>{const id=Math.round(num(r.player_id));if(!id)return;
        const o=pre[id]=pre[id]||{mins:0,apps:0,starts:0,g:0,a:0,cs:0,conc:0,sv:0,dc:0,dcHits:0,pm:0};
        const m=num(r.minutes_played);
        o.mins+=m;o.apps++;
        if(num(r.start_min)===0&&m>0)o.starts++;
        o.g+=num(r.goals);o.a+=num(r.assists);
        o.conc+=num(r.team_goals_conceded);
        if(m>=60&&num(r.team_goals_conceded)===0)o.cs++;
        o.sv+=num(r.saves);o.pm+=num(r.penalties_missed);
        const dcv=num(r.defensive_contributions);o.dc+=dcv;o.dcRows=(o.dcRows||0)+1;
        o.dcList=(o.dcList||[]);o.dcList.push(dcv);
      });
      S.preMax=Math.max(1,...Object.values(pre).map(v=>v.apps));
    }catch(e){loadWarn("pre-season friendlies (minutes before GW1)");}
    S.pre=pre;
    let events=[];
    /* Sorted by numeric id before anything scans for the first unfinished
       row: the CSV's own order is not guaranteed, and an out-of-order file
       silently pointed the whole app at the wrong gameweek. */
    try{events=(await getCSV(`${SEASON}/gameweek_summaries.csv`)).map(e=>({
      id:Math.round(num(e.id)),name:e.name,deadline:e.deadline_time,
      finished:String(e.finished).toLowerCase()==="true",
      /* the game-wide figures for the Signals page (25 Oct 2026) */
      avg:Math.round(num(e.average_entry_score))||null,high:Math.round(num(e.highest_score))||null,
      mostCapt:Math.round(num(e.most_captained))||null,mostSel:Math.round(num(e.most_selected))||null,
      mostIn:Math.round(num(e.most_transferred_in))||null,topEl:Math.round(num(e.top_element))||null,
      topPts:+((/'points':\s*(\d+)/.exec(e.top_element_info||"")||[])[1]||0)||null,
      chips:[...String(e.chip_plays||"").matchAll(/'chip_name':\s*'(\w+)',\s*'num_played':\s*(\d+)/g)].map(m=>({name:m[1],n:+m[2]}))
      })).sort((a,b)=>a.id-b.id);}catch(e){calendarFailed=true;}
    if(calendarFailed){
      if(S.status&&S.status.fpl&&S.status.fpl.gw)loadWarn("gameweek calendar (using FPL's own gameweek from the server)");
      else throw new Error("the gameweek calendar did not load and the server gave no gameweek, so the app cannot tell which week to plan");
    }

    /* merge players + stats */
    const byId={};players.forEach(p=>byId[p.player_id]={
      id:Math.round(num(p.player_id)),code:p.player_code,first:p.first_name,last:p.second_name,
      web_name:p.web_name,teamCode:p.team_code,pos:posOf(p.position)||3});
    pstats.forEach(s=>{const p=byId[s.id];if(p)Object.assign(p,{stats:s});});
    /* Keyed by player_code: web_name is not unique — 17 names are shared this
       season, and keying by name gave 29 players another player's history
       (Reece James's record landing on a Leeds midfielder, and so on). */
    /* playerstats carries only last season's id, so map it to the stable code
       through that season's players.csv */
    const lastIdToCode={};
    try{
      const lp=await getCSV(`${LAST}/players.csv`);
      lp.forEach(r=>{lastIdToCode[String(Math.round(num(r.player_id)))]=String(r.player_code);});
    }catch(e){loadWarn("last season's player ids");}
    const lastByCode2={};
    lastStats.forEach(s=>{const code=lastIdToCode[String(Math.round(num(s.id)))];
      if(code)lastByCode2[code]=s;});
    /* Injury history (INJ_HIST): the share of his gameweeks FPL flagged him injured
       or doubtful, last season and this, while he was at a club ('u' = gone) */
    const injN={};
    const injAdd=(code,st,season)=>{if(!code||!st||st==="u")return;(injN[code]=injN[code]||[]).push([season,st==="i"||st==="d"]);};
    /* the server sends last season as one row a player, his weekly status letters
       in status_weeks; the Pages backup reads the full file, one row a week */
    lastStats.forEach(s=>{const c=lastIdToCode[String(Math.round(num(s.id)))];
      (s.status_weeks?[...s.status_weeks]:[s.status]).forEach(st=>injAdd(c,st,0));});
    pstats.forEach(s=>{const p=byId[s.id];if(p)injAdd(String(p.code),s.status,1);});
    S.injExcess=Object.fromEntries(Object.entries(injN).map(([c,r])=>[c,r.length>=5?Math.max(0,flaggedShare(r)-INJ_HIST.t):0]));
    S.wkRows={};pstats.forEach(s=>{const k=Math.round(num(s.id));(S.wkRows[k]=S.wkRows[k]||[]).push(s);});
    S.longOut=longAbsences(pstats);S.longBack=longAbsences(pstats,true);

    /* last season's team goals for and against — the base for the ratings */
    const lt={};const tstat={};
    try{
      const lteams=await getCSV(`${LAST}/teams.csv`);
      const codeToShort={};lteams.forEach(t=>codeToShort[t.code]=t.short_name);
      const lfix=[];
      for(let batch=1;batch<=38;batch+=10){
        const jobs2=[];
        for(let gw=batch;gw<batch+10&&gw<=38;gw++)
          jobs2.push(getCSV(`${LAST}/By%20Gameweek/GW${gw}/fixtures.csv`).catch(()=>[]));
        (await Promise.all(jobs2)).forEach(rows=>rows.forEach(f=>{
          if(!/-prem-/.test(String(f.match_id||"")))return;
          const hs=f.home_score,as=f.away_score;
          if(hs===""||as===""||hs==null||as==null)return;
          const H=codeToShort[Math.round(num(f.home_team))],A=codeToShort[Math.round(num(f.away_team))];
          lfix.push({h:H,a:A,hs:num(hs),as:num(as)});
          /* richer team signals than goals alone */
          [[H,A,"home"],[A,H,"away"]].forEach(([me,opp,side])=>{
            if(!me)return;
            const t=tstat[me]=tstat[me]||{n:0,xg:0,xga:0,npxg:0,sp:0,spA:0,bc:0,bcA:0,box:0,boxA:0,xgot:0,xgotA:0,seq:[]};
            t.n++;
            t.seq.push({gw:Math.round(num(f.gameweek)),
              xg:num(side==="home"?f.home_expected_goals_xg:f.away_expected_goals_xg),
              xga:num(side==="home"?f.away_expected_goals_xg:f.home_expected_goals_xg)});
            t.xg+=num(side==="home"?f.home_expected_goals_xg:f.away_expected_goals_xg);
            t.xga+=num(side==="home"?f.away_expected_goals_xg:f.home_expected_goals_xg);
            t.npxg+=num(side==="home"?f.home_non_penalty_xg:f.away_non_penalty_xg);
            t.sp+=num(side==="home"?f.home_xg_set_play:f.away_xg_set_play);
            t.spA+=num(side==="home"?f.away_xg_set_play:f.home_xg_set_play);
            t.bc+=num(side==="home"?f.home_big_chances:f.away_big_chances);
            t.bcA+=num(side==="home"?f.away_big_chances:f.home_big_chances);
            t.box+=num(side==="home"?f.home_touches_in_opposition_box:f.away_touches_in_opposition_box);
            t.boxA+=num(side==="home"?f.away_touches_in_opposition_box:f.home_touches_in_opposition_box);
            t.xgot+=num(side==="home"?f.home_xg_on_target_xgot:f.away_xg_on_target_xgot);
            t.xgotA+=num(side==="home"?f.away_xg_on_target_xgot:f.home_xg_on_target_xgot);
          });}));
      }
      lfix.forEach(f=>{
        if(!f.h||!f.a)return;
        (lt[f.h]=lt[f.h]||{gf:0,ga:0,games:0});(lt[f.a]=lt[f.a]||{gf:0,ga:0,games:0});
        lt[f.h].gf+=f.hs;lt[f.h].ga+=f.as;lt[f.h].games++;
        lt[f.a].gf+=f.as;lt[f.a].ga+=f.hs;lt[f.a].games++;});
    }catch(e){loadWarn("last season's team results (ratings base)");}
    S.lastTeams=lt;S.lastTeamStats=tstat;
    /* the closing eight matches of the season, as a recent-form window */
    const recent={};
    Object.entries(tstat).forEach(([sh,t])=>{
      const seq=(t.seq||[]).sort((a,b)=>a.gw-b.gw).slice(-8);
      if(seq.length)recent[sh]={n:seq.length,
        xg:seq.reduce((a,x)=>a+x.xg,0),xga:seq.reduce((a,x)=>a+x.xga,0)};
    });
    S.lastTeamRecent=recent;

    /* ---- per-match player history ----
       63 columns per player per match, which is what makes real rolling windows,
       venue splits and a proper minutes model possible. ~3MB a season, cached. */
    setProgress("match history…");
    /* player_id is re-issued every season — only player_code is stable, so the
       history is keyed by code and joined to this season's ids at the end. */
    const idToCode={};
    /* position by season, for rebuilding the DefCon count below (FPL scored
       last season by last season's position) */
    const posByCode={};
    try{
      const lastPlayers=await getCSV(`${LAST}/players.csv`);
      lastPlayers.forEach(r=>{idToCode["last|"+Math.round(num(r.player_id))]=String(r.player_code);
        posByCode["last|"+r.player_code]=posOf(r.position);});
    }catch(e){loadWarn("last season's player list");}
    players.forEach(r=>{idToCode["now|"+Math.round(num(r.player_id))]=String(r.player_code);
      posByCode["now|"+r.player_code]=posOf(r.position);});
    /* DefCon count (12 Nov 2026). FPL-Core-Insights leaves defensive_contributions
       and tackles blank in every 2026-27 match row (and in some late 2025-26
       rows). Read as 0, every match this season counted as a DefCon miss, so a
       defender who reached 10 in six of eight matches showed 12%. Rebuilt from
       the parts FPL counts: clearances, blocks, interceptions and tackles
       (tackles won where tackles is blank), plus recoveries for midfielders and
       forwards. That matched FPL's own count exactly in 92% of 2026-27 rows; a
       week with one league match is then set to FPL's own figure below. */
    const blankV=v=>v==null||v==="";
    const dcOf=(r,tag,code)=>{
      if(!blankV(r.defensive_contributions))return{dc:num(r.defensive_contributions),src:"data"};
      const tk=blankV(r.tackles)?num(r.tackles_won):num(r.tackles);
      const cbit=num(r.clearances)+num(r.blocks)+num(r.interceptions)+tk;
      return{dc:posByCode[tag+"|"+code]===2?cbit:cbit+num(r.recoveries),src:"rebuilt"};};
    const hist={};                       // player_code -> [match rows, oldest first]
    const teamMatch={};                  // match_id -> {h,a,gw}
    try{
      for(const[season,tag] of [[LAST,"last"],[SEASON,"now"]]){
        /* Bundle E: this season's files exist only up to the week in play;
           asking for the rest cost 52 requests that always 404'd */
        const top=tag==="now"&&events.length?Math.min(38,events.filter(e=>e.finished).reduce((m,e)=>Math.max(m,e.id),0)+1):38;
        for(let batch=1;batch<=top;batch+=10){
          const jobs3=[];
          for(let gw=batch;gw<batch+10&&gw<=top;gw++)
            jobs3.push(Promise.all([
              getCSV(`${season}/By%20Gameweek/GW${gw}/playermatchstats.csv`).catch(()=>[]),
              getCSV(`${season}/By%20Gameweek/GW${gw}/matches.csv`).catch(()=>[])
            ]).then(([pm,mm])=>({gw,pm,mm,tag})));
          (await Promise.all(jobs3)).forEach(({gw,pm,mm,tag})=>{
            mm.forEach(m=>{const id=String(m.match_id||"");
              if(!id||!/-prem-/.test(id))return;
              teamMatch[id]={h:Math.round(num(m.home_team)),a:Math.round(num(m.away_team)),gw,tag,
                hxg:num(m.home_expected_goals_xg),axg:num(m.away_expected_goals_xg),
                hnp:num(m.home_non_penalty_xg),anp:num(m.away_non_penalty_xg),
                hsp:num(m.home_xg_set_play),asp:num(m.away_xg_set_play),
                hbox:num(m.home_touches_in_opposition_box),abox:num(m.away_touches_in_opposition_box),
                hpos:num(m.home_possession),apos:num(m.away_possession)};});
            pm.forEach(r=>{
              const mid=String(r.match_id||"");
              const meta=teamMatch[mid];
              if(!meta)return;                       // cup ties and non-league matches
              const pid=Math.round(num(r.player_id));if(!pid)return;
              const code=idToCode[tag+"|"+pid];if(!code)return;
              const dcv=dcOf(r,tag,code);
              (hist[code]=hist[code]||[]).push({
                gw,tag,mid,
                mins:num(r.minutes_played),start:r.start_min===""?null:num(r.start_min),
                g:num(r.goals),a:num(r.assists),xg:num(r.xg),xa:num(r.xa),
                sh:num(r.total_shots),sot:num(r.shots_on_target),
                cc:num(r.chances_created),box:num(r.touches_opposition_box),
                f3:num(r.final_third_passes),drb:num(r.successful_dribbles),
                bcm:num(r.big_chances_missed),
                dc:dcv.dc,dcSrc:dcv.src,
                cbit:num(r.clearances)+num(r.blocks)+num(r.interceptions)+num(blankV(r.tackles)?r.tackles_won:r.tackles),
                aer:num(r.aerial_duels_won),
                sv:num(r.saves),gc:num(r.goals_conceded),
                xgot:num(r.xgot_faced),gp:num(r.goals_prevented),
                pens:num(r.penalties_scored),penm:num(r.penalties_missed),
                tgc:num(r.team_goals_conceded)});
            });
          });
        }
      }
    }catch(e){loadWarn("match history (per-match stats)");}
    /* stamp each appearance with venue and opponent */
    Object.values(hist).forEach(rows=>rows.forEach(r=>{
      const m=teamMatch[r.mid];if(!m)return;r.mgw=m.gw;}));
    Object.keys(hist).forEach(k=>hist[k].sort((x,y)=>(x.tag===y.tag? x.gw-y.gw : (x.tag==="last"?-1:1))));
    /* FPL's own DefCon count per gameweek: playerstats carries each player's
       season total at every gameweek, so the step from one week to the next is
       that week's count (it matched FPL's live figure for every player in GW7
       and GW10). Used where he played one league match that week; a double
       keeps the rebuilt per-match counts. */
    try{
      const cum={};
      pstats.forEach(r=>{const id=Math.round(num(r.id)),gw=Math.round(num(r.gw));
        if(!id||!gw||blankV(r.defensive_contribution))return;
        (cum[id]=cum[id]||[]).push([gw,num(r.defensive_contribution)]);});
      Object.entries(cum).forEach(([id,a])=>{
        const code=idToCode["now|"+id],rows=code&&hist[code];if(!rows)return;
        let prev=0;const wk={};
        a.forEach(([gw,v])=>{wk[gw]=v-prev;prev=v;});
        const byGw={};rows.forEach(r=>{if(r.tag==="now")(byGw[r.gw]=byGw[r.gw]||[]).push(r);});
        Object.entries(byGw).forEach(([gw,rs])=>{
          if(rs.length===1&&wk[gw]!=null&&wk[gw]>=0){rs[0].dc=wk[gw];rs[0].dcSrc="fpl";}});
      });
    }catch(e){loadWarn("official DefCon counts");}
    S.hist=hist;S.teamMatch=teamMatch;

    /* ---- cold start ----
       168 players have no Premier League history, 91 of them at the three
       promoted clubs. Rather than leave them blank or lean on a price guess,
       build per-position profiles from the clubs promoted a year earlier
       (Burnley, Leeds, Sunderland in 2025/26) — the closest available analogue
       for how a promoted side's players actually perform in this division. */
    try{
      const lteams=await getCSV(`${LAST}/teams.csv`);
      const promotedLast=["BUR","LEE","SUN"];
      const codesOf={};lteams.forEach(t=>{if(promotedLast.includes(t.short_name))codesOf[t.code]=t.short_name;});
      const lastPl=await getCSV(`${LAST}/players.csv`);
      const profile={};                       // pos -> array of per-90 profiles
      lastPl.forEach(r=>{
        if(!codesOf[r.team_code])return;
        const code=String(r.player_code), ps=posOf(r.position);
        const rows=(hist[code]||[]).filter(x=>x.tag==="last");
        const mins=rows.reduce((a,x)=>a+x.mins,0);
        if(mins<400)return;
        const per90=k=>rows.reduce((a,x)=>a+(x[k]||0),0)*90/mins;
        /* the share of matches in which he actually cleared the DefCon
           threshold — not his average expressed as a fraction of it, which is
           what the cold-start path used to derive and which put promoted
           defenders above the best in the league */
        const thr=ps===2?10:12;
        const elig=rows.filter(x=>x.mins>=60);
        const dcHitReal=elig.length?elig.filter(x=>x.dc>=thr).length/elig.length:0;
        (profile[ps]=profile[ps]||[]).push({dcHitReal,
          mins,xg90:per90("xg"),xa90:per90("xa"),dc90:per90("dc"),cbit90:per90("cbit"),
          cc90:per90("cc"),box90:per90("box"),sh90:per90("sh"),sot90:per90("sot"),
          aer90:per90("aer"),sv90:per90("sv"),
          gc90:(()=>{const q=rows.filter(x=>x.mins>=60);return q.length?q.reduce((a,x)=>a+x.tgc,0)/q.length:1.7;})(),
          minsPerApp:mins/rows.length,
          startPct:rows.filter(x=>x.start===0).length/rows.length});
      });
      /* median profile per position, plus a scaling by price rank within club */
      const med=(a,k)=>{const v=a.map(x=>x[k]).sort((x,y)=>x-y);return v.length?v[Math.floor(v.length/2)]:0;};
      S.coldStart={};
      Object.entries(profile).forEach(([ps,a])=>{
        S.coldStart[ps]={};
        ["xg90","xa90","dc90","cbit90","cc90","box90","sh90","sot90","aer90","sv90","gc90","minsPerApp","startPct","dcHitReal"]
          .forEach(k=>S.coldStart[ps][k]=med(a,k));
        S.coldStart[ps].n=a.length;
      });
    }catch(e){S.coldStart=null;}
    /* venue and opponent for every appearance, so home/away splits work */
    const shortByCode={};S.teams&&S.teams.forEach(t=>shortByCode[t.code]=t.short);
    Object.values(hist).forEach(rows=>rows.forEach(r=>{
      const m=teamMatch[r.mid];if(!m)return;
      r.opp=null;r.home=null;}));
    S.players=Object.values(byId).filter(p=>p.stats);
    S.teams=teams.map(t=>({id:Math.round(num(t.id)),code:t.code,name:t.name,short:t.short_name,
      strength:num(t.strength),elo:num(t.elo),
      sah:num(t.strength_attack_home),saa:num(t.strength_attack_away),
      sdh:num(t.strength_defence_home),sda:num(t.strength_defence_away),
      soh:num(t.strength_overall_home),soa:num(t.strength_overall_away),
      fdrHome:num(t.strength_overall_home),fdrAway:num(t.strength_overall_away)}));
    /* re-key this season's output onto short names, as the ratings expect */
    const cts={};S.teams.forEach(t=>{const c=cstat[Math.round(num(t.code))];if(c)cts[t.short]=c;});
    S.curTeamStats=cts;
    /* one fixture per club pair per gameweek, whatever the source sends */
    const fseen=new Set();
    S.fixtures=fixtures.filter(f=>{
      const k=f.event+"|"+Math.min(f.h,f.a)+"|"+Math.max(f.h,f.a);
      if(fseen.has(k))return false;fseen.add(k);return true;});
    S.events=events;S.last={byCode:lastByCode2};
    S.stamp=Date.now();
    /* The commit is kept so "Check now" can skip an unchanged dataset. The
       copy itself goes to IndexedDB below (localStorage had no room for it). */
    S.datasetCommit=commit;
    /* FPL's live set-piece orders feed the model, so they load first */
    await Promise.all([loadFplLive(),loadDcDoubles()]);
    buildModel();dedupeSquad();snapshotPredictions();localFtTrack();await Promise.all([loadActuals(),loadRivals(),loadPredictions(),loadNeighbours(),loadTv(),loadFieldFeeds()]);
    /* Bring the planner onto the latest official squad when a newer one has
       been published (this also upgrades a seed made before the feeds landed). */
    syncOfficialSquad();
    if(!fromSnap){
      /* save this load as the next instant start: dataset files and feeds */
      _snap={v:SNAP_V,commit,files:S.capture,at:Date.now(),status:st,statusAt:S.statusAt};IDB.set("snap",_snap);
      toast("Live data loaded");
    }
  }catch(e){
    S.err="Couldn't load the dataset: "+e.message+". Check your connection and try again.";
  }
  S.fromCache=false;S.capture=null;
  S.loading=false;setProgress("");if(typeof warmChips==="function")warmChips();
  /* the picture for the next open is taken only after a load that spoke to
     the server, never from the in-between instant-start frame */
  if(S.model&&!fromSnap)savePaint();
}
/* The last drawn page, kept so the next open can show it the instant the page
   loads, before the model is rebuilt. It is a picture of the page only: clicks
   are held off (see .booting) until the real render replaces it. */
function savePaint(){
  if(typeof document==="undefined"||!document.getElementById)return;   // the server's model has no page
  const app=document.getElementById("app");
  if(S.loading||S.statusPending||S.booting)return;
  /* One picture per page (20 Nov 2026), so opening any page seen before
     shows it at once rather than a loading screen. */
  if(app&&S.model&&app.innerHTML.length>1000)IDB.set("paint:"+S.tab,{tab:S.tab,html:app.innerHTML,at:Date.now(),v:APP_VERSION});
}

/* ============================================================
   MODEL
   ============================================================ */
/* X42 (13 Oct 2026): the game's rules in one place */
const RULES={
  squad:{1:2,2:5,3:5,4:3},        // keepers, defenders, midfielders, forwards
  clubMax:3, ftMax:5, hit:4,
  goal:{1:10,2:6,3:5,4:4}, cs:{1:4,2:4,3:1,4:0},
  dcThresh:{1:99,2:10,3:12,4:12}  // defensive contributions for 2 points
};
const GOAL_PTS=RULES.goal, CS_PTS=RULES.cs, DC_THRESH=RULES.dcThresh;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const SEASON_WIN=99;
/* Chance of reaching the DefCon target in a full match, from his DefCon per
   90. Defenders: negative binomial (size 8), as their counts vary more than a
   Poisson allows; midfielders and forwards: Poisson. Both chosen on GW1-10
   2026-27 by Brier score against the season-weighted hit share. */
function dcChanceOf(mean,pos){
  const k=DC_THRESH[pos]||99;if(!(mean>0)||k>50)return 0;
  let below=0;
  if(pos===2){const r=8,q=r/(r+mean);let t=Math.pow(q,r);
    for(let i=0;i<k;i++){below+=t;t*=(i+r)/(i+1)*(1-q);}}
  else{let t=Math.exp(-mean);for(let i=0;i<k;i++){below+=t;t*=mean/(i+1);}}
  return clamp(1-below,0,0.95);
}
/* Fixture difficulty from FPL's own team strength ratings, banded into league
   quintiles. Elo alone put Newcastle near the top while they faced Liverpool. */
/* ============================================================
   FIXTURE DIFFICULTY
   Separate attack and defence ratings per club, split home and away, built
   from expected goals rather than results. Difficulty is then contextual:
   a keeper faces the opponent's ATTACK, a striker faces their DEFENCE — the
   single opponent-strength number every public FDR uses conflates the two.
   Output stays on the familiar 1-5 scale but is computed continuously and
   only rounded at the end, so the spread is far wider than the source data.
   ============================================================ */

/* Championship form for the promoted sides, from their 2025/26 campaigns.
   Second-tier output does not translate one-for-one, so it is discounted:
   attack x0.62, defence x0.70 against Premier League baselines. */
const PROMOTED={
  COV:{gf:97/46, ga:48/46, note:"champions by 11 pts, 97 goals"},
  IPS:{gf:80/46, ga:47/46, note:"best xGA in the division, 1.01 per 90"},
  HUL:{gf:62/46, ga:58/46, note:"6th, promoted via play-offs, overperformed xG"}
};

const CHAMP_ATT=0.62, PL_GF=1.42;   /* CHAMP_DEF removed at v11.3: declared, never read */

/* ---- current-season blend -------------------------------------------------
   Until v11.3 the ratings were built entirely from LAST and never moved: five
   gameweeks into a season they were still the pre-season numbers. The "rolling
   form" weight was the closing eight matches of the PREVIOUS season, not a
   moving window, so nothing that happened in August could change a fixture
   colour.

   Weights are calibrated, not guessed. For each gameweek k of 2025-26 we took
   the weight on games 1..k that best predicted the remainder of that season.
   Attack and defence came out very differently:

     k:        4     8    12    16    20    24
     attack  0.55  0.60  0.65  0.60  0.60  0.65
     defence 0.00  0.10  0.50  0.70  0.55  0.75

   Attacking output is worth trusting almost immediately and then plateaus.
   Defensive output is worth close to nothing before GW8 — early clean sheets
   are mostly fixture luck — and only catches up around GW16. A single shared
   ramp would be too slow on attack and far too fast on defence at the same
   time, so they ramp separately.

   Neither goes to 1.0: 38 games of prior still say something about true
   quality that 20 games of current form does not.

   Caveat for whoever reads this next: fitted on one season, so treat as ±0.1,
   and the fit used the league mean as the stand-in prior because 2024-25 is
   not in the feed. Our real prior is better than the league mean, which makes
   these weights, if anything, slightly generous to the current season. */
const CUR_ATT_FULL=12, CUR_ATT_CAP=0.65;
const CUR_DEF_FULL=24, CUR_DEF_CAP=0.70;

function buildRatings(){
  const T=S.teams;
  const last=S.lastTeams||{};
  const cur=S.curTeamStats||{};
  /* buildRatings runs before S.model exists, so count finished events directly */
  const gwPlayed=(S.events||[]).filter(e=>e.finished).length;
  const wAttG=Math.min(CUR_ATT_CAP,gwPlayed/CUR_ATT_FULL);
  const wDefG=Math.min(CUR_DEF_CAP,gwPlayed/CUR_DEF_FULL);
  T.forEach(t=>{
    const L=last[t.short];
    const TS=(S.lastTeamStats||{})[t.short];
    const pm=PROMOTED[t.short];
    let gf,ga;
    /* Recent form matters more than a season-long average: a side that finished
       badly should be rated as it finished, not as its May-to-May mean. */
    const RC=(S.lastTeamRecent||{})[t.short];
    if(TS&&TS.n>=10){
      /* expected goals rather than goals: less noisy and it stabilises faster.
         Set-play xG and big chances are kept alongside for the position lenses. */
      /* Expected goals alone miss persistent finishing and goalkeeping quality.
         Man City conceded 0.92 goals a game against an xGA of 1.18 — a keeper
         effect that recurs season to season — so rating them purely on xGA made
         them look a softer fixture than Everton, which is plainly wrong. FPL
         Form blend actual goals with xGA for the same reason. */
      const seasonGf0=TS.npxg/TS.n*0.75+TS.xg/TS.n*0.25, seasonGa0=TS.xga/TS.n;
      const realGf=L&&L.games>=10?L.gf/L.games:seasonGf0;
      const realGa=L&&L.games>=10?L.ga/L.games:seasonGa0;
      const seasonGf=seasonGf0*0.62+realGf*0.38;
      const seasonGa=seasonGa0*0.62+realGa*0.38;
      if(RC&&RC.n>=6){
        const w=0.40;                                   // 40% last eight, 60% season
        gf=seasonGf*(1-w)+(RC.xg/RC.n)*w;
        ga=seasonGa*(1-w)+(RC.xga/RC.n)*w;
        t.formGf=RC.xg/RC.n; t.formGa=RC.xga/RC.n;
      }else{gf=seasonGf;ga=seasonGa;}
      t.spFor=TS.sp/TS.n; t.spAgainst=TS.spA/TS.n;
      t.bcFor=TS.bc/TS.n; t.bcAgainst=TS.bcA/TS.n;
      t.boxFor=TS.box/TS.n; t.boxAgainst=TS.boxA/TS.n;
      /* gap between shots faced and goals allowed isolates the keeper */
      t.keeper=TS.xgotA>0?clamp((TS.xgotA-(L?L.ga:TS.xga))/TS.n,-0.6,0.6):0;
      t.ratingSrc="xG, last season";
    }
    else if(L&&L.games>=10){ gf=L.gf/L.games; ga=L.ga/L.games; t.ratingSrc="goals, last season"; }
    else if(pm){
      /* Championship goals, discounted to Premier League terms */
      /* Championship output, translated. Attack is discounted hard; defence is
         anchored well above the league average because promoted sides concede
         far more against top-flight attacks than their second-tier record
         suggests — the historical shift is roughly +0.45 goals a game. */
      /* Championship output translated, then pulled back toward the league
         average. An inference from second-tier goals should not be more extreme
         than anything we actually measured in the Premier League. */
      const rawGf=pm.gf*CHAMP_ATT, rawGa=PL_GF*1.18+(pm.ga-1.15)*0.55;
      gf=rawGf*0.80+PL_GF*0.20;
      ga=rawGa*0.80+PL_GF*0.20;
      t.ratingSrc="Championship, discounted";
    } else {
      /* fall back to FPL's own 1-5 rating */
      const o=(num(t.fdrHome)+num(t.fdrAway))/2||3;
      gf=PL_GF*(0.72+(o-1)*0.16); ga=PL_GF*(1.30-(o-1)*0.16);
      t.ratingSrc="FPL strength";
    }
    /* Blend in what has actually happened this season. This sits after the
       whole prior chain deliberately, so it also corrects promoted clubs —
       a Championship estimate is the weakest prior we hold and the first that
       should give way to real results. */
    const C=cur[t.short];
    if(C&&C.n>=2){
      const cGf0=C.npxg/C.n*0.75+C.xg/C.n*0.25, cGa0=C.xga/C.n;
      /* same xG-to-goals mix as the last-season path, for consistency */
      const curGf=cGf0*0.62+(C.gf/C.n)*0.38;
      const curGa=cGa0*0.62+(C.ga/C.n)*0.38;
      /* a club with games in hand should not be weighted as if it had played
         them: scale by matches actually completed against the league's */
      const sc=clamp(C.n/Math.max(1,gwPlayed),0,1);
      const wA=wAttG*sc, wD=wDefG*sc;
      gf=gf*(1-wA)+curGf*wA;
      ga=ga*(1-wD)+curGa*wD;
      t.curN=C.n; t.wAtt=wA; t.wDef=wD;
      t.ratingSrc=(t.ratingSrc||"")+" + "+Math.round(wA*100)+"/"+Math.round(wD*100)+"% this season";
    }
    /* pre-season friendlies nudge it, lightly — they are weak evidence */
    t.attRaw=clamp(gf,0.55,2.55);
    t.defRaw=clamp(ga,0.55,2.55);
  });
  /* normalise so the league averages 1.42 goals a side */
  const mA=T.reduce((a,t)=>a+t.attRaw,0)/T.length;
  const mD=T.reduce((a,t)=>a+t.defRaw,0)/T.length;
  T.forEach(t=>{
    t.att=t.attRaw*(PL_GF/mA);
    t.def=t.defRaw*(PL_GF/mD);
    /* Home advantage is club-specific — stronger sides travel better — but it
       is applied ONCE per fixture, not to both clubs. Splitting it in half here
       means a home side and its visiting opponent together produce the intended
       swing rather than double it. Sized so venue moves a fixture roughly 0.5-1.0
       of a band, which is what the published models report. */
    const rel=clamp((t.att-t.def)/1.2,-1,1);
    const ha=(0.11+0.05*(1-Math.abs(rel)))/2;
    t.ha=ha;
    t.attH=t.att*(1+ha); t.attA=t.att*(1-ha);
    t.defH=t.def*(1-ha); t.defA=t.def*(1+ha);
    t.ovr=1150+((t.att-t.def)*185);
  });
  S.ratingsReady=true;
}

/* Continuous difficulty, 1 (easiest) to 5 (hardest).
   kind: "att" = how hard for OUR attackers (opponent's defence)
         "def" = how hard to keep a clean sheet (opponent's attack) */
/* Cut points fitted so the mix of bands matches how the established tickers
   present: most fixtures 2 or 3, red reserved for genuinely hard trips. */
/* Attack and defence need different distributions, not one shared mix. Clean
   sheets are rarer than goals, so the published tickers rate defensive fixtures
   harder on average (mean 3.36) than attacking ones (2.72). Using one mix for
   both had our levels inverted — attacking fixtures reading harder than
   defensive ones, the opposite of every reference. */
/* Both arrays run from the lowest expected-goals fixtures upward. For defence
   that means easiest first; for attack the mapping inverts, so the same
   ordering runs hardest first. Written out per lens to avoid the confusion. */
/* The mixes pin the band distribution to the published ticker's shape (implied
   means 2.71 attack, 3.38 defence, against 2.72 and 3.36). This is a CHOICE,
   not a measurement: it forces the same proportion of fixtures into band 5
   every season regardless of how polarised the league actually is. It is kept
   because it makes our colours legible to anyone used to the official ticker,
   which is worth more than a distribution nobody can calibrate against by eye.
   Anyone tempted to make these adaptive should know they are trading that
   legibility away, and should validate against fixture outcomes, not against
   ref_fdr.csv, which encodes the same fixed shape. */
const BAND_MIX_ATT=[0.06,0.18,0.32,0.29,0.15];   // low xGF = hard for attackers
const BAND_MIX_DEF=[0.05,0.16,0.32,0.30,0.17];   // low xGC = easy for defenders
function buildBands(){
  /* Band cuts are a property of the RATINGS, not of how much season is left.

     Until 11.3.0 this iterated the REMAINING schedule (for(let e=g;e<=38;e++)),
     so the sample shrank as the season contracted and the cuts moved with it.
     A fixture could therefore change colour when nothing about either club had
     changed, purely because other fixtures had dropped out of the sample.
     Measured on the real 2026-27 schedule with ratings held fixed, the cuts
     moved 0.02-0.04 and 2-4% of fixture-sides sat on the wrong side of a
     boundary as a result. Small, but it is noise with no signal in it, and it
     confounded rating movement with schedule attrition at exactly the point in
     the season when people trust the ticker most.

     Every club meets every other home and away, so the full 380-fixture set is
     well defined in every gameweek and depends only on the ratings. Cuts are
     now built from that, which means they move if and only if the ratings do. */
  const T=S.teams||[];
  if(T.length<2){S.bandCuts=null;return;}
  const att=[],def=[];
  T.forEach(t=>T.forEach(o=>{
    if(t===o)return;
    /* t at home to o, then o away at t: both sides of that leg. Iterating
       ordered pairs covers the reverse leg on its own pass. */
    att.push(fdrCalc(t,o,true,"xgf"));  def.push(fdrCalc(t,o,true,"xgc"));
    att.push(fdrCalc(o,t,false,"xgf")); def.push(fdrCalc(o,t,false,"xgc"));
  }));
  const cuts=(arr,mix)=>{const v=arr.slice().sort((a,b)=>a-b);
    const out=[];let acc=0;
    for(let i=0;i<4;i++){acc+=mix[i];out.push(v[Math.min(v.length-1,Math.floor(acc*v.length))]);}
    return out;};
  S.bandCuts={att:cuts(att,BAND_MIX_ATT),def:cuts(def,BAND_MIX_DEF)};
}
function bandOf(v,kind){
  const c=S.bandCuts&&S.bandCuts[kind];
  if(!c)return 3;
  if(kind==="def"){                       // more expected goals against = harder
    for(let i=0;i<4;i++)if(v<c[i])return i+1;
    return 5;
  }
  for(let i=0;i<4;i++)if(v<c[i])return 5-i;   // more expected goals for = easier
  return 1;
}
function fdrCalc(team,opp,home,kind){
  if(!opp||!S.ratingsReady)return 3;
  const oppAtt=home?opp.attA:opp.attH;      // their attack, at this venue
  const oppDef=home?opp.defA:opp.defH;      // their defence, at this venue
  const ourAtt=team?(home?team.attH:team.attA):PL_GF;
  const ourDef=team?(home?team.defH:team.defA):PL_GF;
  /* standard multiplicative goal model, normalised to the league average */
  const xGF=(ourAtt*oppDef)/PL_GF;          // goals we expect to score
  const xGC=(oppAtt*ourDef)/PL_GF;          // goals we expect to concede

  /* The 1-5 band is for display. Clamping it loses real signal at the extremes —
     every Man City home game pinned to 1 — so callers that feed the projection
     ask for the raw expected goals instead. */
  if(kind==="xgf")return xGF;
  if(kind==="xgc")return xGC;
  /* Bands come from where this fixture sits in the season's own distribution,
     not a fixed goals-per-band step. A linear step cannot be both skewed toward
     2-3, as the published tickers are, and still reach 5 at the extremes — the
     spread of expected goals is simply too narrow. Percentiles give both. */
  return kind==="def" ? bandOf(xGC,"def") : bandOf(xGF,"att");
}
/* Backwards-compatible single number, used for the tickers and colours */
/* How strong is the opposition attack, on its own terms?

   This is NOT fdrOf(...,"def"). That returns clean-sheet difficulty, which is
   oppAtt * ourDef / PL_GF — half of it is the player's own defence. Ranking
   clubs by it ranks them by how leaky they are, so Hull came out as the most
   dangerous attack in the league while rating 0.97 for attack.

   Holding our defence at the league average collapses the expression to the
   opponent's attack at this venue, which is exactly what a league-average side
   would expect to concede against them — so it bands correctly against the
   same goals-conceded cuts. */
function oppAttOf(opp,home){
  if(!opp)return 3;
  if(!S.ratingsReady)return 3;
  return clamp(Math.round(bandOf(home?opp.attA:opp.attH,"def")),1,5);
}

function fdrOf(opp,home,team,kind){
  if(!opp)return 3;
  if(S.ratingsReady){
    const a=fdrCalc(team,opp,home,"att");
    const d=fdrCalc(team,opp,home,"def");
    const v=kind==="att"?a:(kind==="def"?d:(a+d)/2);
    return clamp(Math.round(v),1,5);
  }
  const direct=home?num(opp.fdrAway):num(opp.fdrHome);
  if(direct>=1&&direct<=5)return clamp(Math.round(direct+(home?-0.35:0.35)),1,5);
  return 3;
}
const fdrExact=(opp,home,team,kind)=>S.ratingsReady
  ? clamp(kind==="att"?fdrCalc(team,opp,home,"att")
        :kind==="def"?fdrCalc(team,opp,home,"def")
        :(fdrCalc(team,opp,home,"att")+fdrCalc(team,opp,home,"def"))/2,1,5)
  : 3;

/* ============================================================
   ROLLING WINDOWS
   Any stat over the last N appearances. This replaces the single blended
   form number with the multi-horizon view the published models use.
   ============================================================ */
function windowStats(code,n,pos,price,teamMax){
  const rows=(S.hist&&S.hist[code])||[];
  if(!rows.length){
    /* no Premier League history: use the promoted-club profile for the position,
       scaled by how the player is priced relative to his club's most expensive.
       Flagged so the table can show it as an estimate. */
    const cs=S.coldStart&&S.coldStart[pos];
    if(!cs)return null;
    const rel=teamMax>0?clamp(price/teamMax,0.45,1.35):1;
    const k=0.55+0.55*rel;
    return{estimated:true,apps:0,mins:0,starts:0,
      startPct:clamp(cs.startPct*rel,0.05,0.92),
      minsPerApp:clamp(cs.minsPerApp*rel,8,88),
      g:0,a:0,
      xg90:cs.xg90*k,xa90:cs.xa90*k,npxg90:cs.xg90*k*0.82,
      sh90:cs.sh90*k,sot90:cs.sot90*k,cc90:cs.cc90*k,box90:cs.box90*k,
      f390:0,drb90:0,aer90:cs.aer90,bcm:0,
      dc90:cs.dc90,cbit90:cs.cbit90,
      /* measured from the analogue squads rather than derived from an average */
      dcHit:clamp(cs.dcHitReal!=null?cs.dcHitReal*rel:0.18,0,0.70),
      sv90:cs.sv90,gc90:cs.gc90,xgot90:0,gp:0,cs:0,
      csRate:Math.exp(-clamp(cs.gc90,0.3,3.2))};
  }
  /* SEASON_WIN: this season's matches only, unweighted (the Stats page's
     "Season" button; 38 means every match on record, both seasons) */
  const take=n===SEASON_WIN?rows.filter(r=>r.tag==="now"):n>=38?rows:rows.slice(-n);
  if(!take.length)return null;
  /* ---- recency and season weighting ----
     A window that treats a match from August 2025 as equal evidence to one
     played last Saturday is the wrong shape once results start arriving. Each
     appearance therefore carries a weight:

       this season  SEASON_W x 0.5^(appsAgo / HALF_LIFE)
       last season  1, faded down as this season accrues

     Two deliberate constraints. The decay runs over THIS SEASON'S appearances
     only, and last season's rows stay flat: fading a last-season-only history
     would move every pre-season projection, and the published GW1-8 reference
     set is a pre-GW1 snapshot that must not shift. And the last-season fade is
     a function of how many matches this season actually has, so at zero it is
     exactly 1. Together these make the whole block inert until a ball is
     kicked -- identical numbers, by construction, not by luck.

     Counts (apps, mins, starts, goals) stay raw: they are used as evidence
     gates -- wd.apps>=8, wq.mins>600 -- and weighting them would silently move
     the thresholds. Only rates are weighted. */
  const SEASON_W=2.0, HALF_LIFE=6, LAST_FLOOR=0.35, FADE_OVER=12;
  const nowRows=take.filter(r=>r.tag==="now");
  const nowApps=nowRows.filter(r=>r.mins>0).length;
  const lastW=1-(1-LAST_FLOOR)*clamp(nowApps/FADE_OVER,0,1);
  const nowIdx=new Map();
  nowRows.forEach((r,i)=>nowIdx.set(r,nowRows.length-1-i));   // 0 = most recent
  const wt=n===SEASON_WIN?(()=>1):r=>r.tag==="now"
    ? SEASON_W*Math.pow(0.5,(nowIdx.get(r)||0)/HALF_LIFE)
    : lastW;

  const sum=k=>take.reduce((a,r)=>a+(r[k]||0),0);
  const wsum=(k,rs)=>(rs||take).reduce((a,r)=>a+wt(r)*(r[k]||0),0);
  const mins=sum("mins");
  const wMins=wsum("mins");
  /* weighted per 90: weighted total over weighted minutes, so a heavily
     weighted match raises the numerator and denominator together */
  const per90=k=>wMins>0?wsum(k)*90/wMins:0;
  const apps=take.length;
  /* start_min is 0 both for a player who kicked off and for one who never came
     on, so a start only counts when he actually played. */
  const played=take.filter(r=>r.mins>0);
  const starts=played.filter(r=>r.start===0).length;
  /* weighted share of a filtered subset, e.g. how often the DefCon threshold
     was cleared, counting recent matches for more */
  const wShare=(rs,ok)=>{const tot=rs.reduce((a,r)=>a+wt(r),0);
    return tot>0?rs.filter(ok).reduce((a,r)=>a+wt(r),0)/tot:0;};
  const played60=take.filter(r=>r.mins>=60);
  const wPlayed=played.reduce((a,r)=>a+wt(r),0);
  const wAll=take.reduce((a,r)=>a+wt(r),0);
  return{
    apps:played.length,mins,starts,
    startPct:wPlayed>0?wShare(played,r=>r.start===0):0,
    minsPerApp:wAll>0?wMins/wAll:0,
    g:sum("g"),a:sum("a"),
    xg90:per90("xg"),xa90:per90("xa"),
    /* penalties taken, scored or missed, each worth 0.79 xG */
    npxg90:wMins>0?(wsum("xg")-(wsum("pens")+wsum("penm"))*0.79)*90/wMins:0,
    sh90:per90("sh"),sot90:per90("sot"),
    cc90:per90("cc"),box90:per90("box"),f390:per90("f3"),drb90:per90("drb"),
    aer90:per90("aer"),bcm:sum("bcm"),
    dc90:per90("dc"),cbit90:per90("cbit"),
    /* how often he actually clears the DefCon threshold, not his average */
    dcHit:wShare(played60,r=>r.dc>=(S._dcThresh||10)),
    /* this season's matches in the window, and how many reached the target */
    dcHits:take.filter(r=>r.tag==="now"&&r.mins>0&&r.dc>=(S._dcThresh||10)).length,
    dcApps:take.filter(r=>r.tag==="now"&&r.mins>0).length,
    sv90:per90("sv"),gc90:per90("gc"),
    /* goals_conceded is only filled for keepers in the match rows; for
       outfield players, his team's goals conceded per 90 on the pitch */
    gcTeam90:wMins>0?take.reduce((a,r)=>a+wt(r)*(r.tgc||0)*Math.min(1,(r.mins||0)/90),0)*90/wMins:0,xgot90:per90("xgot"),
    gp:sum("gp"),gp90:per90("gp"),
    cs:take.filter(r=>r.mins>=60&&r.tgc===0).length,
    csRate:wShare(played60,r=>r.tgc===0)
  };
}
/* cache, because the table recomputes on every render */
const _wsCache={};
function ws(code,pos,n,price,teamMax){
  const k=code+"|"+pos+"|"+n;
  if(_wsCache[k]!==undefined)return _wsCache[k];
  S._dcThresh=pos===2?10:12;
  return _wsCache[k]=windowStats(code,n,pos,price,teamMax);
}
/* most expensive player at each club, for scaling the cold-start profile */
function teamMaxPrice(teamId){
  if(!S._tmax){S._tmax={};(S.model?S.model.players:[]).forEach(p=>{
    S._tmax[p.team]=Math.max(S._tmax[p.team]||0,p.price);});}
  return S._tmax[teamId]||10;
}
/* F39: four caches hold figures derived from one dataset: the per-90 windows
   above, the club price ceilings, the target clubs (app-squad.js) and the
   Chips squads (app-render.js). None of their keys names the dataset, so
   after "Check now" brought in new data they kept serving the old figures
   until a reload. buildModel() empties all four before it builds. The other
   two live in later files, so each is looked up by name and skipped when
   that file has not loaded. */
function clearModelCaches(){
  for(const k in _wsCache)delete _wsCache[k];
  S._tmax=null;
  if(typeof _tcCache!=="undefined")_tcCache=null;
  if(typeof _sqCache!=="undefined")for(const k in _sqCache)delete _sqCache[k];
}

/* ---- expected minutes ----
   Fitted per position against Fantasy Football Hub's published xMins
   (n=289). Keepers are role-based: one plays, the understudy does not. */
const GK_START=89, GK_BACKUP=15;
/* How far a fixture moves a player's score around his own average. Retuned
   after the xG engine took over the fixture view: 1.26 against the published
   projections' own 1.28 across 55 players and 8 gameweeks. */
/* Stretching each player around his own season average was reordering players:
   a weak player in a relatively good week outranked a strong player in a
   relatively poor one, because the stretch is blind to how good he is. With the
   xG engine now supplying genuine fixture swing this only needs to be a light
   touch, not the heavy correction it was before that engine existed. */
const FIXTURE_AMP=1.45;
/* Attackers (23 Nov 2026, Andy: apply). The xFPL curve squeezes the gap
   between fixtures, and midfielders and forwards in the kindest fifth of
   fixtures scored 11% above projection while the hardest were right
   (defenders balanced at 1.45). GW5-10 backtest: 2.2 balances both ends
   (1.08 / 1.06), regulars' rank .191 -> .198, MAE 1.493 -> 1.489. */
const FIXTURE_AMP_ATT=2.2;
/* Pecking order isn't derivable from minutes alone (a settled keeper is rested
   in pre-season). Taken from the published projections — one per club. */
const GK_FIRST=["Raya","Donnarumma","A.Becker","Lammens","Pope","Sánchez","Kelleher","Leno",
 "Sels","Martinez","Verbruggen","Pickford","Kinsky","Henderson","Perri","Roefs","Petrović",
 "Butland","Rushworth","Scherpen"].map(norm);
/* Points-per-minute correction, also fitted against the same reference */
/* Refitted so each position's mean matches the published projections.
   learn() nudges these once real gameweeks exist. */
/* ---- calibration ----
   Fitted by least squares against 72 published GW1 projections plus 289
   eight-gameweek ones. Two terms per position: A is a per-appearance floor
   (bonus, defensive contribution and the appearance points our components
   under-count) scaled by expected minutes so cameo players don't inherit it,
   and B rescales the spread. Applied as: points = A x minutesFactor + B x raw. */
/* Fitted against 440 published per-gameweek projections (55 players x 8 GWs)
   rather than a single week — the earlier single-week fit was leaving defenders
   more than a point per game high. */
/* Fitted per position against 440 published per-gameweek projections.
   Keepers and defenders are fitted for lowest error; midfielders and forwards
   are fitted to match how far apart the published projections put players,
   because minimising error alone pulls every attacker toward the mean and the
   premiums stop separating from the crowd. */
/* Refitted after the expected-minutes rebuild, against 440 published
   per-gameweek projections. Midfielders and forwards carry a 30% wider slope
   than least squares alone would give: minimising error pulls every attacker
   toward the mean and the premiums stop separating from the crowd. */
/* Refitted after the expected-minutes rebuild. Validated against two
   independent reference sets — 292 players over 8 gameweeks, and 55 players
   week by week — which pull in opposite directions, so these sit between them
   rather than fitting either alone. Midfielders and forwards keep a wider
   slope than least squares gives, or the premiums stop separating. */
const CAL_BASE={1:{A:0.51,B:0.77},2:{A:1.92,B:0.33},3:{A:2.45,B:0.39},4:{A:1.18,B:0.55}};
let CAL={1:{...CAL_BASE[1]},2:{...CAL_BASE[2]},3:{...CAL_BASE[3]},4:{...CAL_BASE[4]}};

/* Learning is RECORDED, NOT APPLIED. learnFromResults still writes the learn
   record so the xFPL page can show what the results say, but projections stay
   on CAL_BASE until Andy decides to switch learning on (decision D4 from the
   audit; the backtest showed it made GW5 worse). This used to be moot: the
   old flow built the model once per session, before the actuals feed landed,
   so the record was never written and the apply path below never fired. The
   server-era boot can build several times per session with actuals in hand,
   which would have armed that path silently, so the switch is now explicit:
   every build projects from CAL_BASE, however many builds a session runs,
   until LEARN_APPLY is flipped by the owner. */
/* D4 (13 Oct 2026, Andy): learning stays off. Position levels are re-fitted
   by backtest instead (D5 half applied 13 Oct, full re-fit after GW10). */
const LEARN_APPLY=false;
function applyLearning(){
  CAL={1:{...CAL_BASE[1]},2:{...CAL_BASE[2]},3:{...CAL_BASE[3]},4:{...CAL_BASE[4]}};
  if(!LEARN_APPLY)return;
  const L=LS.get("learn");if(!L)return;
  [1,2,3,4].forEach(k=>{
    if(!L[k]||L[k].n<25)return;
    /* spread widens or narrows the gap between players; scale lifts the level */
    if(L[k].spread)CAL[k].B=clamp(CAL_BASE[k].B*L[k].spread,CAL_BASE[k].B*0.7,CAL_BASE[k].B*1.5);
    if(L[k].scale) CAL[k].A=clamp(CAL_BASE[k].A*L[k].scale, CAL_BASE[k].A*0.7,CAL_BASE[k].A*1.4);
  });
}
/* ---- learning from real results ------------------------------------------
   Rebuilt at v11.2.1. The previous version had three faults, all of which
   moved the calibration the wrong way once the GW4 gate opened:

   1. Feedback loop. It read pl.gw[g].pts, which is built with the ALREADY
      LEARNED CAL, then applied the resulting ratio back to CAL_BASE. Each load
      measured the error left over after the previous correction and re-derived
      a correction from it, so the value oscillated instead of settling. The
      projection is now rebuilt from CAL_BASE and pl.rawPts, which owe nothing
      to the learned CAL, so a given set of results produces one fixed answer.

   2. Absences counted as bad weeks. actual was pl.total/gwPlayed, dividing a
      player's points by league gameweeks rather than his own appearances, so
      anyone who missed time looked worse than he played. Around 80% of
      starters had missed at least one of the first four gameweeks, which drove
      scale toward its 0.7 floor and would have cut every projection by nearly
      a third. Players must now have featured in most of the completed
      gameweeks to be counted at all.

   3. Mismatched quantities. A flat season mean was compared against a single
      fixture-adjusted gameweek. Both sides are now per gameweek. Fixture
      differences are not eliminated, but every club plays each week, so they
      largely cancel once averaged across a position.

   What this still is not: pl.rawPts is today's model applied backwards, not
   what the model actually said before those deadlines. That makes it a level
   correction, not a backtest. A true backtest needs the pre-deadline snapshot
   (see the notes) and this does not remove the case for it. */
const LEARN_MIN_GW=4;      // completed gameweeks before anything moves
const LEARN_MIN_APP=0.75;  // share of those a player must have featured in
/* 25 is unreachable for keepers: there are 20 clubs, so at most 20 regular
   starters exist. Forwards are thin for the same reason: most clubs field one.
   A lower bar for both, or those positions could never learn. */
const LEARN_MIN_N={1:15,2:25,3:25,4:20};

/* Pure, so it can be driven with synthetic samples in a test harness rather
   than requiring the whole browser model to be stood up. */
function learningFrom(acc,minN,gw){
  const out={};
  [1,2,3,4].forEach(k=>{
    const a=acc[k];
    if(!a||a.length<(minN[k]||25))return;
    const ma=a.reduce((s,x)=>s+x.a,0)/a.length;
    const mp=a.reduce((s,x)=>s+x.p,0)/a.length;
    const sa=Math.sqrt(a.reduce((s,x)=>s+(x.a-ma)**2,0)/a.length);
    const sp=Math.sqrt(a.reduce((s,x)=>s+(x.p-mp)**2,0)/a.length);
    out[k]={scale:clamp(mp>0?ma/mp:1,0.7,1.4),
            spread:clamp(sp>0.05?sa/sp:1,0.7,1.5),
            n:a.length,gw:gw};
  });
  return out;
}

function learnFromResults(){
  if(!S.model||S.model.gwPlayed<LEARN_MIN_GW)return;
  const PA=S.playerActuals;
  /* No feed, no learning. Falling back to the old season-average path would
     reintroduce exactly the bias this rebuild removes. */
  if(!PA||!Object.keys(PA).length)return;

  const gws=[];for(let g=1;g<=S.model.gwPlayed;g++)gws.push(g);
  const need=Math.ceil(gws.length*LEARN_MIN_APP);
  const acc={1:[],2:[],3:[],4:[]};

  S.model.players.forEach(pl=>{
    const ap=PA[pl.id];if(!ap)return;
    if(pl.xMins<60)return;                       // settled starters only
    let tot=0,seen=0,apps=0;
    gws.forEach(g=>{
      const v=ap[g];if(v==null)return;
      seen++;tot+=v;
      /* a player who takes the field banks an appearance point, so a zero is
         a week he did not play. 0 from an appearance plus a card is possible
         and rare; it costs one sample, not correctness. */
      if(v!==0)apps++;
    });
    if(seen<gws.length||apps<need)return;

    const m=clamp(pl.xMins/88,0,1.02);
    const base=CAL_BASE[pl.pos]||{A:0,B:1};
    const proj=base.A*m+base.B*(pl.rawPts||0);
    if(proj<=0)return;
    (acc[pl.pos]||[]).push({a:tot/seen,p:proj});
  });

  /* Written whole rather than merged, so a position that drops below its
     evidence threshold lapses back to base instead of keeping a stale
     multiplier forever. */
  const out=learningFrom(acc,LEARN_MIN_N,S.model.gwPlayed);
  LS.set("learn",out);
  applyLearning();
}
/* D1 (approved 12 Oct 2026). The projection was effectively "points if he
   plays": everyone on 17+ expected minutes was taken as 98.5% to appear. The
   whole projection is now scaled by the share of players in his expected-
   minutes band who actually appeared, relative to the 0.985 it assumed.
   Shares re-fitted 12 Oct 2026 on the bundle-1 minutes (D2, D7, D9, D15) over
   GW1-5, players with no flag; the flag itself is applied separately (D9).
   Out of sample: MAE 1.695 against 2.110 before, bias +0.03 (was +0.72).
   Under 31 xMins the old ramp was already level with reality. */
const APPEAR_SHARE=[[45,.494],[60,.682],[75,.786],[90,.882]];
/* D15: weeks over which this season's minutes take over for a player without
   ten appearances of history, and whether no minutes so far counts as evidence */
const MINS_RAMP_GW=4, MINS_RAMP_ZERO=true;
/* D6 (13 Oct 2026): how fast this season's per-90 rates take over from the
   prior. RATE_SHRINK>0 weights this season by minutes/(minutes+RATE_SHRINK);
   0 keeps the linear ramp to NOW_FULL minutes. Chosen by backtest. */
const NOW_FULL=250, RATE_SHRINK=450;
/* D8 (13 Oct 2026): clean sheets and goals conceded from the fixture's own
   expected goals against, scaled by the player's on-pitch xGC against his
   team's, rather than from his xGC/90 divided by a powered difficulty. */
const CS_FROM_FIXTURE=true;
/* Weight on player odds in a player's goals and assists (0 = off).
   0.75, Andy 19 Oct 2026, after a GW1-6 backtest on closing prices: average
   miss 2.375 -> 2.345 for priced players, 1.258 -> 1.243 overall, out-of-sample
   pick 0.75-1. Closing prices know the line-ups, so this flatters them; it is
   re-tested at GW12 on the prices archived at each deadline. */
/* Booking odds (26 Nov 2026, Andy said yes). The model was calibrated on
   points that already include yellow cards, so the average card cost is in
   there; this term is RELATIVE: a player the bookmakers price likelier to be
   booked than the week's average priced player loses the difference, a careful
   one gains it, unpriced players are unchanged. GW8-11 backtest (781
   player-matches): booking odds ranked who was booked at AUC 0.64 against
   0.59 for his own card record; 15.5% of priced players who played were
   booked, the base used to scale the market's relative price. Capped at
   +/-0.3 a match. */
const CARD_BASE=0.155, CARD_CAP=0.3;
let PROP_W=0;   /* OFF 19 Oct 2026: units mismatch found live (see note above); method being rebuilt and re-tested */
/* D5 (re-fit 12 Nov 2026, Andy: apply now). Per-position level on the final
   projection, fitted on GW5-10 (after the minutes ramp ends, xMins matches
   actual minutes, but points per minute were ~25-30% low at every position).
   Out of sample: bias -0.42 -> 0.00, MAE 1.40 -> 1.51 (MAE rewards under-
   prediction on skewed points), top-50 picks unchanged. Was the GW1-5 half
   step {1:1.167,2:1.048,3:0.948,4:1.049}. Which scoring parts are short is next. */
/* xFPL curve (23 Nov 2026, Andy: apply, no FPL ep blend, re-test both at
   GW15). Replaces the D5 flat levels above, which lifted every projection by
   the same share: right for the average player but 15-20% high for the ones
   the model rates best (top 50 a week predicted 5.03, scored 4.20; his XI
   +15.6 a week over GW5-11). The curve lifts small projections more than big
   ones: pts = c[pos] x raw^k, applied per match to the final projection.
   Leave-one-week-out GW5-11: bias 0.00, MAE 1.893 -> 1.889, top 50 4.01 vs
   4.15 scored, his XI -3.5 a week; a free-form calibration did no better. */
/* c re-scaled 24 Nov with the injury factor (GK x.992 DEF x1.031 MID x1.006
   FWD x1.019) so next week's total stays right; was 1.86/1.73/1.66/1.94 */
/* 1 Jan 2027 (Andy: trim the later weeks): all four x.965. GW8-18 every week
   ran about 4% high, next week included; once the FPL blend was in, a deeper
   cut for later weeks gained nothing. Was 1.85/1.78/1.67/1.98 */
const CURVE={k:0.625,c:{1:1.785,2:1.718,3:1.612,4:1.911}};
/* EP (1 Jan 2027, Andy: blend in FPL's own figure). FPL's expected points for
   the next gameweek, scaled so the league total is ours, count a quarter.
   Half of what that changes carries into his later weeks, so next week does not
   stand apart from them (why it was taken out in 2026). FPL works it from the
   last 30 days, so it is nearly nothing for someone just back: a player in his
   first two weeks after a long absence keeps our figure.
   GW8-18 (ten weeks with FPL's figure on file): regulars' next-week rank
   .238 -> .277, better in 8 of 10 weeks; MAE 1.884 -> 1.854; weeks 2-5 rank
   .198 -> .213; regulars back from 4+ weeks out 2.35 predicted, 2.35 scored. */
const EP={w:0.25,carry:0.5,min:0.5,max:2,back:2,need:200};
function blendFpl(players,next){
  const L=S.fplLive&&S.fplLive.players;if(!L)return;
  const ours=p=>{const q=p.gw[next];return q&&!q.blank&&p.avail>0&&q.pts>=0.05?q.pts:0;};
  const on=players.filter(p=>ours(p)>0&&L[p.id]&&L[p.id].ep!=null);
  const a=on.reduce((s,p)=>s+ours(p),0),b=on.reduce((s,p)=>s+num(L[p.id].ep),0);
  if(on.length<EP.need||!(b>0))return;
  on.forEach(p=>{
    const back=(S.longBack||{})[p.id];if(back!=null&&back<EP.back)return;
    const q=(1-EP.w)+EP.w*num(L[p.id].ep)*(a/b)/ours(p),later=Math.pow(clamp(q,EP.min,EP.max),EP.carry);
    p.fplShift=q;
    for(let w=next;w<=38;w++){const g=p.gw[w];if(g&&!g.blank)g.pts*=w===next?q:later;}});
}
/* INJ_HIST (23-24 Nov 2026, Andy: "only for injury-prone players"). Regulars
   FPL had flagged injured or doubtful in 20%+ of their gameweeks scored 0.77
   of their projection next week and ~0.55-0.80 every week after; rarely
   flagged players were right, so a blanket discount was rejected. The drop
   steps down after next week and then stays flat, and it stops growing past
   about a quarter of weeks flagged. So: excess = flagged share above 12%,
   capped at 12 points; next week x exp(-0.6 x excess), later weeks
   x exp(-3.1 x excess); worst case x0.93 next week, x0.69 after. GW5-10,
   fitted on the other weeks: weeks 2-5 MAE 1.934 -> 1.887, regulars' rank
   .171 -> .187, top 50 4.24 -> 4.26; flagged 35%+ no longer over-corrected
   (a growing factor had them at 1.27-1.79 of projection). */
const INJ_HIST={t:0.12,cap:0.12,a:0.6,b:2.5};
/* SPELL (1 Jan 2027, Andy: returning players are far too low). One long injury
   was counted twice: its weeks were zeros in his minutes per gameweek, and
   they alone made him injury-prone. Joao Pedro, 86 minutes a game before seven
   weeks out, was given 35 minutes and 2.7 points when fit again.
   - Minutes: a week missed in an absence of 4+ gameweeks counts a quarter.
     22 regulars back from one (GW8-18) played 56 minutes; 41 before, 60 now.
   - Injury history: one absence counts 3 weeks at most. Other injury-prone
     regulars, weeks 2-5 on GW11-18 (not fitted on): 2.47 -> 2.89, scored 2.82.
   Long-absence returners' next week 1.86 -> 2.46, scored 2.47; everyone's MAE
   1.889 -> 1.899 (flat), weeks 2-5 rank .202 -> .213. */
const SPELL={long:4,w:0.25,cap:3};
/* RECENT (1 Jan 2027, Andy: build it). Expected minutes barely noticed a regular
   losing his place: with 10+ appearances only the games he played counted, so he
   was still given 49 minutes and played 27. His last five fit gameweeks now count
   for half. Fit = not a flagged week without minutes, and his club had a match.
   GW1-18: next-week MAE 1.882 -> 1.853, regulars' rank .279 -> .289 (se .004);
   weeks 2-5 1.929 -> 1.907, .213 -> .226 (se .0025). */
const RECENT={w:0.5,n:5,min:2};
/* rows: his gameweek rows in order, minutes as season totals. matches(gw): how many
   his club has played in that finished gameweek. Minutes a match, or null. */
function recentMinutes(rows,matches){
  let sum=0,c=0;
  for(let i=(rows||[]).length-1;i>=0&&c<RECENT.n;i--){
    const s=rows[i],pv=rows[i-1],n=matches(Math.round(num(s.gw)));if(!n)continue;
    const m=num(s.minutes)-(pv?num(pv.minutes):0);
    if(m<=0&&(["i","d","s"].includes(s.status)||(pv&&["i","d"].includes(pv.status))))continue;
    sum+=clamp(m/n,0,90);c++;}
  return c>=RECENT.min?sum/c:null;
}
/* rows [season, flagged] in order: the flagged share with each spell capped */
function flaggedShare(rows){
  let n=0,f=0,run=0;
  rows.forEach(([season,hurt],i)=>{
    if(!hurt){run=0;n++;return;}
    run=i&&rows[i-1][1]&&rows[i-1][0]===season?run+1:1;
    if(run<=SPELL.cap){n++;f++;}});
  return n?f/n:0;
}
/* gameweeks each player has lost this season in absences of SPELL.long or more:
   no minutes while flagged, or in the week straight after a flag. Rows in gameweek
   order; their minutes are season totals. With back, the gameweeks since the last
   such absence instead. */
function longAbsences(rows,back){
  const by={},out={};rows.forEach(s=>{(by[s.id]=by[s.id]||[]).push(s);});
  Object.entries(by).forEach(([id,r])=>{
    let run=0,sum=0,since=null;const end=()=>{if(run>=SPELL.long)sum+=run;run=0;};
    r.forEach((s,i)=>{const pv=r[i-1],played=num(s.minutes)-(pv?num(pv.minutes):0);
      if(played<=0&&(["i","d","s"].includes(s.status)||(pv&&["i","d"].includes(pv.status)))){run++;if(run>=SPELL.long)since=0;}
      else{end();if(since!=null)since++;}});
    end();if(sum)out[Math.round(num(id))]=back?since:sum;});
  return out;
}
function injFactor(code,k){
  const x=Math.min(INJ_HIST.cap,(S.injExcess||{})[String(code||"")]||0);
  return x>0?Math.exp(-(INJ_HIST.a+(k>=1?INJ_HIST.b:0))*x):1;
}
function curvePts(x,pos,n){
  if(!(x>0))return 0;
  const m=Math.max(1,n||1);                         // a double: the curve per match
  return m*(CURVE.c[pos]||1.8)*Math.pow(x/m,CURVE.k);
}
/* D17: chance he appears at all in a week, on the same evidence as D1 */
function appearShare(m){
  if(!(m>30))return clamp(m/17,0,.985);
  const band=APPEAR_SHARE.find(([hi])=>m<=hi)||APPEAR_SHARE[APPEAR_SHARE.length-1];
  return band[1];
}
function appearFactor(xMins){
  if(!(xMins>30))return 1;
  const band=APPEAR_SHARE.find(([hi])=>xMins<=hi)||APPEAR_SHARE[APPEAR_SHARE.length-1];
  return band[1]/.985;
}
function buildModel(){
  applyLiveStats();
  applyDcDoubles();
  clearModelCaches();
  const teams={};S.teams.forEach(t=>teams[t.id]=t);
  const byCode={};S.teams.forEach(t=>byCode[t.code]=t);
  const refs=new Set();S.fixtures.forEach(f=>{refs.add(f.h);refs.add(f.a);});
  let hc=0,hi2=0;refs.forEach(r=>{if(byCode[r])hc++;if(teams[r])hi2++;});
  const anyTeam=hc>=hi2?(k=>byCode[k]||teams[k]||null):(k=>teams[k]||byCode[k]||null);
  buildRatings();
  /* Which strength fields carry data has changed upstream more than once — Elo
     was populated, now it is blank and strength_overall_* hold FPL's 1-5 ratings.
     Take whichever is present, normalise to one scale, and fall back to price-
     weighted squad value if a club has neither. */
  const hasFdr=S.teams.some(t=>num(t.soh)>0&&num(t.soh)<=5);
  const hasElo=S.teams.some(t=>num(t.elo)>1000);
  let vals=[];
  S.teams.forEach(t=>{
    let v;
    if(S.ratingsReady&&t.ovr) v=t.ovr;                          // xG-based rating
    else if(hasFdr) v=1150+((num(t.soh)+num(t.soa))/2-3)*95;   // 1-5 -> ~960-1340
    else if(hasElo) v=1150+(num(t.elo)-1800)*0.42;
    else{const sq=S.players.filter(p=>p.teamCode===t.code);
      const val=sq.reduce((a,p)=>a+num(p.stats?.now_cost),0)/Math.max(1,sq.length);
      v=1150+(val-50)*3.2;}
    t.ovr=v;vals.push(v);
    if(!num(t.sah)||num(t.sah)<100){t.sah=v+45;t.saa=v-45;}
    if(!num(t.sdh)||num(t.sdh)<100){t.sdh=v+45;t.sda=v-45;}
  });
  /* if every club came out identical the source is unusable — spread by squad value */
  if(Math.max(...vals)-Math.min(...vals)<1){
    S.teams.forEach(t=>{const sq=S.players.filter(p=>p.teamCode===t.code);
      const val=sq.reduce((a,p)=>a+num(p.stats?.now_cost),0)/Math.max(1,sq.length);
      t.ovr=1150+(val-50)*3.2;t.sah=t.ovr+45;t.saa=t.ovr-45;t.sdh=t.ovr+45;t.sda=t.ovr-45;});
  }
  const strSorted=S.teams.map(t=>t.ovr).filter(v=>v&&isFinite(v)).sort((a,b)=>a-b);
  S.strSorted=strSorted;

  const evs=(S.events||[]).slice().sort((a,b)=>a.id-b.id);
  /* The official FPL API (via /api/status) knows the upcoming gameweek before
     the dataset's finished flags catch up, so it wins when both exist. F51
     (13 Oct 2026): without the calendar file the server's gameweek still
     decides; it used to fall back to GW1. */
  const statusGw=Number(S.status&&S.status.fpl&&S.status.fpl.gw)||0;
  const gwPlayed=evs.length?evs.filter(e=>e.finished).length:Math.max(0,statusGw-1);
  const nextEv=(statusGw?evs.find(e=>e.id===statusGw&&!e.finished):null)
    ||evs.find(e=>!e.finished)
    ||(statusGw&&!evs.length?{id:statusGw,name:"Gameweek "+statusGw}:null)||{id:1,name:"Gameweek 1"};

  const byEv={};S.fixtures.forEach(f=>{f.ht=anyTeam(f.h);f.at=anyTeam(f.a);
    (byEv[f.event]=byEv[f.event]||[]).push(f);});
  /* RECENT: a club's matches in a finished gameweek (none in a blank; a week still
     in play waits, as the dataset's minutes can lag its results) */
  const doneGw=new Set(evs.filter(e=>e.finished).map(e=>e.id));
  const matchesIn=(team,gw)=>doneGw.has(gw)?(byEv[gw]||[]).filter(f=>f.ht===team||f.at===team).length:0;
  /* C13: clubs whose match in a week still in play has finished */
  const liveIds=new Set(evs.filter(e=>!e.finished&&e.id<nextEv.id).map(e=>e.id)),clubLive={};
  S.fixtures.forEach(f=>{if(liveIds.has(f.event)&&f.finished){if(f.ht)clubLive[f.ht.id]=1;if(f.at)clubLive[f.at.id]=1;}});
  S.model={teams:S.teams,byEv,strSorted,next:nextEv,gwPlayed};
  const teamFix=(team,e)=>(byEv[e]||[]).filter(f=>f.ht===team||f.at===team).map(f=>{
    const home=f.ht===team,opp=home?f.at:f.ht;
    return{opp:opp?.short||"?",oppName:opp?.name||"",home,oppId:opp?.id,oppT:opp,
      diff:fdrOf(opp,home,team),
      diffAtt:fdrOf(opp,home,team,"att"),diffDef:fdrOf(opp,home,team,"def"),
      oppAtt:oppAttOf(opp,home),
      xAtt:fdrExact(opp,home,team,"att"),xDef:fdrExact(opp,home,team,"def"),
      xgf:fdrCalc(team,opp,home,"xgf"),xgc:fdrCalc(team,opp,home,"xgc")};});

  /* Odds-derived team expectations, when the Odds tab has fetched them.
     Bookmakers price team news faster than any stats feed. */
  const oddsFor=(team,opp,home)=>{
    const M=S.oddsTeams;if(!M)return null;
    const k=(team.short||"")+"|"+(opp.short||"")+(home?"|H":"|A");
    return M[k]||null;
  };
  /* club price ceilings, needed before the player loop for cold-start scaling */
  /* keyed by both club id and code — the player record carries teamCode, but a
     mismatch here silently returned 0 and made every fringe player look like
     his club's most expensive */
  S._tmaxRaw={};
  S.players.forEach(p=>{
    const v=num(p.stats?.now_cost);if(!v)return;
    /* F22: keyed by the club code only. It used to be stored under the code
       AND the id, and four clubs' codes are other clubs' ids, so those clubs
       read another club's price ceiling (15 players' minutes projected 5 to
       15 low on 9 Oct 2026). Every reader looks it up by p.teamCode. */
    const k=String(p.teamCode);
    S._tmaxRaw[k]=Math.max(S._tmaxRaw[k]||0,v);
  });
  S.bandCuts=null;buildBands();
  const players=S.players.map(p=>{
    const s=p.stats, team=byCode[p.teamCode]||{};
    const price=num(s.now_cost), mins=num(s.minutes), starts=num(s.starts);
    /* Matched by player code only. A name fallback sat here, but last
       season's file has a row per player per gameweek, so every name looked
       ambiguous and it never matched anyone (found 13 Oct 2026). It was
       removed rather than switched on: turning it on would change
       projections, which is Andy's call. */
    const L=S.last?.byCode?.[String(p.code||"")];
    const lastMins=L?num(L.minutes):0, lastPPG=L?num(L.points_per_game):0;
    const lastStarts=L?num(L.starts):0, lastApps=L?Math.max(num(L.starts),Math.round(num(L.minutes)/60)):0;
    const pr=S.pre?S.pre[p.id]:null;
    /* Friendlies are a weak minutes signal: managers rotate heavily and hand
       fringe players full matches, so a raw per-friendly average badly overrates
       squad players. Discount it, and only trust it where the player actually
       featured in most of the friendlies. */
    const preApp=pr?pr.apps:0, preTot=pr?pr.mins:0;
    const preShare=S.preMax?clamp(preApp/S.preMax,0,1):0;
    const preMinPerApp=(pr&&preApp&&preTot>=100)
      ? (preTot/preApp)*(0.35+0.45*preShare)     // max ~80% of face value
      : 0;

    /* pre-season friendly form, scored under this season's rules */
    let preForm=0,preApps=0;
    if(pr&&pr.apps>0){
      preApps=pr.apps;
      const gp={1:10,2:6,3:5,4:4}[p.pos]||4, cp={1:4,2:4,3:1,4:0}[p.pos]||0;
      let pts=pr.g*gp+pr.a*3+pr.cs*cp-pr.pm*2;
      if(p.pos<=2)pts-=Math.floor(pr.conc/2);
      if(p.pos===1)pts+=Math.floor(pr.sv/3);
      if(DC_THRESH[p.pos]<50&&pr.dcList)pts+=2*pr.dcList.filter(v=>v>=DC_THRESH[p.pos]).length;
      pts+=Math.min(pr.apps,Math.round(pr.mins/60))*2+Math.max(0,pr.apps-Math.round(pr.mins/60));
      preForm=+(pts/pr.apps).toFixed(1);
    }
    const liveForm=num(s.form);
    const pricePrior=clamp((price-4.0)*0.62+1.8,0.8,7.2);
    /* Pre-season counts once a player has 90+ minutes of it — exposure, not
       appearance count. Between 90 and 270 we blend toward last season so one
       good friendly can't dominate. */
    const preMins=pr?pr.mins:0;
    /* Friendlies are played at reduced intensity against mixed opposition, and
       testing showed they inflate form against last season's league output.
       They now act only as a small adjustment, never as the base. */
    const usePre=preForm>0&&preMins>=100;
    const preTrust=usePre?clamp((preMins-100)/300,0,1)*0.22:0;
    /* base is last season; for players without one, the promoted-club analogue
       scaled by price rather than a bare price curve */
    let baseForm;
    if(lastPPG>0)baseForm=lastPPG;
    else{
      const cs=S.coldStart&&S.coldStart[p.pos];
      /* D14: now_cost is in pounds, so the old x10 pinned this at 1.4 for everyone */
      const rel=clamp(price/Math.max(4,(S._tmaxRaw&&S._tmaxRaw[p.teamCode])||100),0.4,1.4);
      baseForm=cs?clamp(1.6*rel+(p.pos>=3?cs.xg90*2.2:cs.dc90*0.16),0.6,5.5):pricePrior;
    }
    const form=liveForm>0?liveForm
      :(usePre?+(preForm*preTrust+baseForm*(1-preTrust)).toFixed(2):baseForm);
    const formSrc=liveForm>0?"this season":(usePre?`25/26 + pre-season`
      :(lastPPG>0?"2025/26":"price prior"));

    /* availability, and a parsed return date where the game gives one */
    const st=s.status||"a";
    let av=1, availAssumed=false;
    if(st==="u"||st==="n"||st==="s")av=0;
    else if(st==="i"||st==="d"){const c=s.chance_of_playing_next_round;
      availAssumed=(c===""||c==null);              // F56: shown with an "assumed" tag
      av=availAssumed?0.5:num(c)/100;}
    const back=parseReturn(s.news||"");

    /* expected minutes */
    /* ---- expected minutes ----
       Validated against 292 published projections: minutes error correlates
       0.92 with points error, so this is the single thing worth getting right.
       Start rate is the strongest predictor; how long he lasts when he starts
       is the second. A player with no Premier League history is placed by his
       price relative to his club's most expensive player, which is the only
       squad-status signal available before a ball is kicked. */
    let xMins, minsSrc="regression";
    const hist=(S.hist&&S.hist[String(p.code||"")])||[];
    const lastRows=hist.filter(r=>r.tag==="last");
    const liveRows=hist.filter(r=>r.tag==="now");
    const rows=liveRows.length>=3?liveRows:lastRows;
    /* price relative to the most expensive player at the same club — both in
       the same units, or the term saturates and every player gets the same lift */
    const clubMax=(S._tmaxRaw&&S._tmaxRaw[p.teamCode])||price||10;
    const rel=clamp(price/Math.max(4,clubMax),0.25,1.0);
    /* M3 (Andy, 22 Nov 2026): the appearance method now starts at 3
       appearances and is blended with the no-history estimate until 10, so
       the method no longer switches abruptly at 10; and defenders and
       midfielders no longer get a floor of 80 minutes when they start (37 of
       111 players had been projected 5+ minutes high). */
    const nApps=rows.filter(r=>r.mins>0).length;
    let appMins=null;
    if(nApps>=3){
      const recent=rows.filter(r=>r.mins>0).slice(-12);
      const startRate=recent.filter(r=>r.start===0).length/recent.length;
      const startedMins=recent.filter(r=>r.start===0&&r.mins>0).map(r=>r.mins);
      const whenStarts=startedMins.length
        ? clamp(startedMins.reduce((a,x)=>a+x,0)/startedMins.length,55,90) : 78;
      const benchMins=recent.filter(r=>r.start!==0&&r.mins>0).map(r=>r.mins);
      const offBench=benchMins.length?benchMins.reduce((a,x)=>a+x,0)/benchMins.length:16;
      /* 0.80 rather than a full 88: a regular starter still misses matches for
         knocks, suspensions and rotation that last season's record cannot show */
      /* Fitted per position against 215 published expected-minutes figures.
         The exponent on start rate matters: below 1 for outfield defenders and
         midfielders, because an occasional starter still starts more often than
         his raw rate suggests; above 1 for forwards, where rotation is harsher
         and last season's starts overstate this season's role. */
      const MP={1:{pw:0.60,fl:55,sc:1.15},2:{pw:0.60,fl:55,sc:1.05},
                3:{pw:0.60,fl:55,sc:1.05},4:{pw:1.25,fl:55,sc:1.05}}[p.pos]
                ||{pw:1,fl:55,sc:1};
      const srP=Math.pow(clamp(startRate,0,1),MP.pw);
      const ws2=Math.max(MP.fl,whenStarts);
      appMins=clamp((srP*ws2+(1-srP)*offBench)*MP.sc,0,90);
    }
    if(nApps>=10){xMins=appMins;minsSrc="appearances";}
    else{
      /* No Premier League history. For a player signed from abroad, pre-season
         is the only evidence of his role and is worth using once he has 180+
         minutes of it. Promoted clubs are excluded: their whole squad lacks
         history, so pre-season minutes there reflect a second-tier pecking
         order rather than a Premier League one. */
      const preMinsRaw=pr?pr.mins:0, preAppsRaw=pr?pr.apps:0;
      const promotedClub=!!PROMOTED[(team&&team.short)||""];
      if(!promotedClub&&preMinsRaw>=180&&preAppsRaw>=3){
        const perApp=clamp(preMinsRaw/preAppsRaw,0,90);
        const trust=clamp((preMinsRaw-180)/240,0,1)*0.45+0.45;
        xMins=clamp(perApp*trust+rel*66*(1-trust),8,88);
        minsSrc="pre-season";
      }else{
        const preSignal=preAppsRaw>=2?clamp(preMinsRaw/preAppsRaw,0,90):0;
        xMins=clamp(rel*66+preSignal*0.22, 6, 86);
        minsSrc="no history";
      }
      /* M3: 3 to 9 appearances count in proportion against the no-history
         estimate, before this season's minutes take over below */
      if(appMins!=null){const w=clamp((nApps-2)/8,0,1);xMins=xMins*(1-w)+appMins*w;minsSrc="appearances (blend)";}
      /* D15 (12 Oct 2026). This season's minutes per gameweek take over from
         the estimate gradually, fully from MINS_RAMP_GW weeks played, instead
         of replacing it for 300+ players in one step at GW3. */
      /* C13 (audit, 22 Nov 2026): during a week in play FPL's season minutes
         already include a club's finished match, so that week counts too
         (18 Fulham players had been lifted by up to 7.7 minutes) */
      const gwP=gwPlayed+(team&&clubLive[team.id]?1:0);
      if(gwP>=1&&(mins>0||MINS_RAMP_ZERO)){
        const w=clamp(gwP/MINS_RAMP_GW,0,1);
        /* SPELL: weeks lost to a long absence count a quarter */
        const wks=Math.max(1,gwP-(1-SPELL.w)*((S.longOut||{})[p.id]||0));
        xMins=xMins*(1-w)+clamp(mins/wks,0,90)*w;
        minsSrc=w>=1?"this season":"this season (blend)";
      }
    }
    const late=recentMinutes((S.wkRows||{})[p.id],gw=>team?matchesIn(team,gw):0);
    if(late!=null)xMins=xMins*(1-RECENT.w)+late*RECENT.w;
    /* D9: the normal role, before any flag. The flag is applied once, to the
       points of the week it is about, so a return date can bring him back. */
    const roleMins=xMins;
    xMins=av===0?0:xMins*clamp(av,0,1);

    /* 30% last season, 30% season to date, 40% last six gameweeks — the
       weighting the public component models converge on. `form` already is
       FPL's own ~30-day rolling average, so it stands in for the recent window. */
    const recentW=gwPlayed>0?clamp(gwPlayed/6,0,1)*0.40:0;
    /* Shrink a rate toward the prior in proportion to how much evidence backs
       it, rather than switching abruptly at 900 minutes. A player with 450
       minutes keeps roughly two-thirds of his own rate instead of half. */
    /* This season's rate takes over smoothly rather than at a cliff. The old
       rule ignored this season entirely below 270 minutes whenever a player
       had last-season data, then switched to this-season-only in one step --
       so a striker three games into a hot run was still being projected off
       last May until his fourth start. NOW_FULL is where this season carries
       the rate outright; below it the two blend.
       At mins=0 the ramp is 0 and cur is 0, so this returns the prior exactly
       as before: pre-season projections, and the published GW1-8 reference
       set, are untouched. */
    const pick=(a,b,fb,lim)=>{const cur=num(a);
      const rel=clamp(lastMins/(lastMins+420),0,0.95);
      const y=L?num(b):0;
      const prior=y>0?(y*rel+fb*(1-rel)):fb;
      const nowTrust=cur>0?(RATE_SHRINK>0?mins/(mins+RATE_SHRINK):clamp(mins/NOW_FULL,0,1)):0;
      const v=cur>0?cur*nowTrust+prior*(1-nowTrust):prior;
      return lim?clamp(v,0,lim):v;};
    const posPrior={1:0,2:.06,3:.16,4:.34}[p.pos]||.15;
    const xg90=pick(s.expected_goals_per_90,L&&L.expected_goals_per_90,posPrior*(price/8),{1:.05,2:.35,3:.9,4:1.3}[p.pos]);
    const xa90=pick(s.expected_assists_per_90,L&&L.expected_assists_per_90,posPrior*.55*(price/8),{1:.05,2:.35,3:.7,4:.6}[p.pos]);
    const dc90=pick(s.defensive_contribution_per_90,L&&L.defensive_contribution_per_90,{1:0,2:7.5,3:5.5,4:2.5}[p.pos],22);
    const gc90=clamp(pick(s.expected_goals_conceded_per_90,L&&L.expected_goals_conceded_per_90,1.35),.3,3.5);
    const sv90=p.pos===1?clamp(pick(s.saves_per_90,L&&L.saves_per_90,2.6),0,7):0;
    /* shot-stopping above expectation, per 90 — separates the keeper from
       the defence in front of him */
    /* share of matches in which he actually cleared the DefCon threshold */
    let dcHitRate=null,dcChance=null,dcHits=null,dcApps=null;
    if(p.pos>1){const wd=ws(String(p.code||""),p.pos,38,price,(S._tmaxRaw&&S._tmaxRaw[p.teamCode])||100);
      if(wd&&!wd.estimated){dcHits=wd.dcHits;dcApps=wd.dcApps;}
      if(wd&&!wd.estimated&&wd.apps>=8){dcHitRate=clamp(wd.dcHit,0,0.85);dcChance=dcChanceOf(dc90,p.pos);}}
    let gpRate=0;
    if(p.pos===1){const wq=ws(String(p.code||""),1,38,price,(S._tmaxRaw&&S._tmaxRaw[p.teamCode])||100);
      if(wq&&wq.mins>600)gpRate=clamp(wq.gp90*0.35,-0.3,0.3);}
    const bonus90=mins>180?num(s.bonus)*90/mins:(L&&num(L.minutes)>500?num(L.bonus)*90/num(L.minutes):.15);
    const penOrder=num(s.penalties_order)||99;
    const setOrder=Math.min(num(s.corners_and_indirect_freekicks_order)||99,num(s.direct_freekicks_order)||99);
    /* A side wins roughly 0.15 penalties a game, converted about 79% of the
       time. For a forward that is worth ~0.47 points, not the flat 1.0 this
       carried — which was handing Hull's taker almost as much as his entire
       attacking output. Scaled by the club's attacking strength, since a weak
       team wins far fewer penalties, and trimmed because a player's xG per 90
       already contains the penalties he took. */
    /* Named duties beat the dataset's order, which lags transfers. Since
       20 Oct 2026 (Andy) they come from FPL's live orders: first-choice
       penalty taker (overrides in PEN_OVERRIDE), first or second on direct
       free kicks or on corners. The hand-kept SETPIECE table is only the
       fallback when FPL's orders did not load (the Pages backup). */
    const club=(team.short||"").toUpperCase(),duty=SETPIECE[club];
    const liveOn=!!(S.fplLive&&S.fplLive.players&&Object.keys(S.fplLive.players).length);
    const LV=liveOn?S.fplLive.players[p.id]:null;
    const isNamed=(k)=>{const me=norm(p.web_name);
      if(liveOn){
        if(k==="P"&&PEN_OVERRIDE[club]){const t=norm(PEN_OVERRIDE[club]);return !!t&&(me===t||me.includes(t)||t.includes(me));}
        if(!LV)return false;
        if(k==="P")return LV.pen===1;
        const ord=k==="F"?LV.dfk:LV.cor;return ord===1||ord===2;}
      return !!(duty&&(duty[k]||[]).some(nm=>{const t=norm(nm);
        return t&&(me===t||me.includes(t)||t.includes(me));}));};
    /* Audit fix (12 Nov 2026): with FPL's live orders loaded, the dataset's
       orders no longer add credit. They lag transfers, and at clubs where the
       live order (or PEN_OVERRIDE) names someone else they gave a second
       player the taker's share (Rudoni at Coventry, Diarra at Sunderland). */
    const livePen2=liveOn&&!PEN_OVERRIDE[club]&&LV&&LV.pen===2;
    const penRate=isNamed("P")?0.45:liveOn?(livePen2?0.08:0):(penOrder===1?0.30:(penOrder===2?0.08:0));
    const setBoost=(isNamed("F")||isNamed("C"))?0.30:liveOn?0:(setOrder===1?0.22:(setOrder===2?0.08:0));
    const penShown=liveOn?(isNamed("P")?1:livePen2?2:(LV&&LV.pen)||99):penOrder;
    const epNext=num(s.ep_next);

    return{id:p.id,code:String(p.code||""),web_name:p.web_name,first:p.first,last:p.last,pos:p.pos,
      team:team.id,teamName:team.short||"",teamFull:team.name||"",price,
      form,formSrc,availAssumed,preForm,preApps,lastForm:+lastPPG.toFixed(1),lastMins,lastStarts,preMinPerApp,
      priceChange:num(s.cost_change_event)/10,seasonChange:num(s.cost_change_start)/10,dreamteam:num(s.dreamteam_count),ppg:num(s.points_per_game),total:num(s.total_points),
      owned:num(s.selected_by_percent),minutes:mins,status:st,news:s.news||"",back,
      minsSrc,xg90,xa90,dc90,dcHitRate,dcChance,dcHits,dcApps,gc90,sv90,gpRate,bonus90,penBoost:penRate,setBoost,epNext,avail:av,xMins,roleMins,
      bonus:num(s.bonus),bps:num(s.bps),ict:num(s.ict_index),
      pensSaved:num(s.penalties_saved),ownGoals:num(s.own_goals),
      /* FPL's own season figures, for display (12 Nov 2026 audit): the cards
         and Stats table showed the model's shrunk inputs above (xg90, xa90,
         sv90 blend toward last season; gc90 is expected goals conceded) as if
         they were the stats. The model keeps using its own. */
      off:mins>0?{xg90:num(s.expected_goals_per_90),xa90:num(s.expected_assists_per_90),
        xgi90:num(s.expected_goal_involvements_per_90),sv90:num(s.saves_per_90),
        gc90:num(s.goals_conceded_per_90),xgc90:num(s.expected_goals_conceded_per_90),
        dc90:num(s.defensive_contribution_per_90),starts:num(s.starts)}:null,
      spThreat:num(s.set_piece_threat),penOrder:penShown,tIn:num(s.transfers_in_event),gw:{},_team:team};
  });

  /* D9 (12 Oct 2026): when each absent player is due back (0 = available
     now). A known return date resumes his normal role from that gameweek;
     without one he is assumed out about four gameweeks; a player who has left
     or is not registered (status u or n) never returns. */
  const nextId=S.model.next.id;
  const evDl=(S.events||[]).filter(x=>x.deadline).sort((a,b)=>a.id-b.id);
  players.forEach(p=>{
    p.outUntil=(()=>{
      if(p.avail>0)return 0;
      if(p.status==="u"||p.status==="n")return 39;
      if(p.back&&p.back!=="unknown"){
        const m=/^(\d{2})-([A-Za-z]{3})$/.exec(p.back);
        if(m){
          const mi=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].indexOf(m[2]);
          if(mi>=0){
            const now=new Date();
            let yr=now.getFullYear();
            if(mi<now.getMonth()-3)yr++;
            const back=new Date(yr,mi,+m[1]);
            const first=evDl.find(x=>new Date(x.deadline)>=back);
            return first?first.id:nextId+4;
          }
        }
        return nextId+8;
      }
      return nextId+4;
    })();
    p.coverMins=0;p.coverUntil=0;
  });

  /* keepers: exactly one starts. D2 (12 Oct 2026): once two gameweeks are
     played, this season's minutes decide who holds the shirt and the GK_FIRST
     list only breaks ties (before that the list leads). An absent first
     choice hands the shirt to the best fit deputy until he is due back. */
  const gkClub={};
  players.filter(p=>p.pos===1).forEach(p=>{(gkClub[p.team]=gkClub[p.team]||[]).push(p);});
  Object.values(gkClub).forEach(list=>{
    const score=p=>p.lastMins*3+p.price*400+(p.preMinPerApp||0)*4;
    const listed=p=>GK_FIRST.includes(norm(p.web_name))?1:0;
    const gone=p=>p.outUntil>38?1:0;
    list.sort((a,b)=>gone(a)-gone(b)
      ||(gwPlayed>=2?b.minutes-a.minutes:0)
      ||listed(b)-listed(a)
      ||score(b)-score(a));
    /* only one keeper plays: the understudy is projected at zero, not a fraction */
    list.forEach((p,i)=>{p.roleMins=i===0?GK_START:0;if(i>0)p.backup=true;});
    const first=list[0];
    if(first&&first.outUntil){
      const dep=list.slice(1).find(p=>p.avail>0);
      if(dep){dep.coverMins=GK_START;dep.coverUntil=first.outUntil;if(first.outUntil>nextId)dep.backup=false;}
    }
  });
  /* An absent team-mate frees minutes for whoever is fit behind him. D7
     (12 Oct 2026): the extra is capped at the minutes the absentees leave
     free and at the shirts the position has, and lasts only until they are
     due back. Uncapped it lifted 357 players, putting 22,535 outfield
     minutes a week on the league against 16,746 played. */
  const SLOTS={1:1,2:4.3,3:4.3,4:2.0};
  const cp={};players.forEach(p=>{(cp[p.team+"|"+p.pos]=cp[p.team+"|"+p.pos]||[]).push(p);});
  Object.values(cp).forEach(list=>{
    if(list[0].pos===1)return;
    const out=list.filter(p=>p.avail<=0), fit=list.filter(p=>p.avail>0);
    if(!out.length||!fit.length)return;
    const lift=clamp(1+out.reduce((a,p)=>a+clamp(p.price/8,.25,1.2),0)*0.12,1,1.3);
    const want=fit.map(p=>p.roleMins>=84?0:Math.max(0,Math.min(p.roleMins*lift,89)-p.roleMins));
    const E=want.reduce((a,x)=>a+x,0);
    if(!(E>0))return;
    const freed=out.reduce((a,p)=>a+p.roleMins,0);
    const headroom=Math.max(0,SLOTS[list[0].pos]*90-fit.reduce((a,p)=>a+p.roleMins,0));
    const k=Math.min(E,freed,headroom)/E;
    const until=Math.max(...out.map(p=>p.outUntil));
    fit.forEach((p,i)=>{const m=want[i]*k;if(m<0.5)return;
      p.coverMins=m;p.coverUntil=until;p.lifted=true;});
  });

  /* per-gameweek projection */
  players.forEach(p=>{
    const team=p._team;
    /* minutes in week e: the normal role plus any cover for an absent
       team-mate while he is out */
    const minsAt=e=>clamp(p.roleMins+(e<p.coverUntil?p.coverMins:0),0,90);
    /* D9: availability for THIS gameweek. A doubt applies to the next week
       only, and once (to the points, not to the minutes as well); an absent
       player misses until he is due back, then is eased in over two weeks. */
    const availAt=e=>{
      if(p.outUntil){
        if(e<p.outUntil)return 0;
        if(e<p.outUntil+2)return 0.55+0.25*(e-p.outUntil);
        return 1;
      }
      return e===nextId?clamp(p.avail,0,1):1;
    };
    for(let e=S.model.next.id;e<=38;e++){
      const fx=teamFix(team,e);
      if(!fx.length){p.gw[e]={pts:0,fixtures:[],blank:true};continue;}
      const mE=minsAt(e), availE=availAt(e);
      /* Appearance behaviour is what gives cameo players their floor: a 15-minute
         average means he features most weeks, just briefly. */
      /* These used to saturate at 75 and 80 minutes, so two-thirds of the active
         pool were treated identically however many minutes they were expected to
         play — a player on 81 scored exactly like one on 90. Extended so the
         75-90 band still separates, which is where most regulars sit. */
      const pPlay=clamp(mE/17,0,.985);
      const p60=clamp((mE-22)/62,0,.985);
      const share=clamp(mE/90,0,1);
      let tot=0,cardAdj=0;const csPs=[];
      {const pc=fx.length===1&&S.cardMean&&S.cardMean[e]&&S.propMarket&&S.propMarket[p.id]&&S.propMarket[p.id][e];
       if(pc&&pc.c!=null)cardAdj=-clamp((pc.c/S.cardMean[e]-1)*CARD_BASE,-CARD_CAP,CARD_CAP)*availE*share;}
      fx.forEach(f=>{
        const opp=f.oppT||{};
        /* Fixture factors: atk scales goals and assists, def feeds the DefCon
           fixture factor and the clean-sheet fallback (CS_FROM_FIXTURE uses the
           fixture's own xGC). They come from the xG ratings, or the odds when
           priced. The strength-difference view below is only the fallback for
           when the ratings have not loaded; it was blended in at 35% once, and a
           refit across 440 per-gameweek observations dropped it (MAE 0.467
           blended vs 0.455 pure; FDR_MIX removed 12 Nov 2026, it was 1.00). */
        const rawA=(((f.home?team.sah:team.saa)||1150)-((f.home?opp.sda:opp.sdh)||1150))/1000;
        const rawD=(((f.home?team.sdh:team.sda)||1150)-((f.home?opp.saa:opp.sah)||1150))/1000;
        let atk=clamp(1+rawA*2.0,.40,1.60);
        let def=clamp(1+rawD*1.85,.45,1.55);
        if(S.ratingsReady&&f.xgf!=null){
          /* straight from expected goals, so elite sides still separate a weak
             opponent from a merely average one */
          /* Raised to a power so a kind fixture separates properly from a hard
             one. Multiplying scales every player by the same factor, so unlike
             the old stretch it cannot reorder two players in the same match. */
          const nA=clamp(Math.pow(f.xgf/PL_GF,1.9),.30,2.40);
          const nD=clamp(Math.pow(PL_GF/Math.max(.35,f.xgc),1.9),.35,2.30);
          atk=nA;def=nD;
        }
        const od=oddsFor(team,opp,f.home);
        /* D10 (13 Oct 2026): odds override the ratings when available, through
           the same power and limits, so switching odds on keeps the fixture
           spread instead of flattening it */
        if(od){
          atk=clamp(Math.pow(od.xg/PL_GF,1.9),.30,2.40);
          def=clamp(Math.pow(PL_GF/Math.max(.35,od.xgc),1.9),.35,2.30);
        }
        /* D8: the fixture's expected goals against (odds when priced), scaled by
           how his on-pitch xGC compares with his team's */
        const fxGC=od?od.xgc:f.xgc;
        const teamGA=((team.defH||0)+(team.defA||0))/2;
        const xGC=CS_FROM_FIXTURE&&fxGC!=null&&teamGA>0
          ? clamp(fxGC*clamp(p.gc90/teamGA,0.75,1.33),.25,3.2)
          : clamp(p.gc90/def,.25,3.2);
        const app=p60*2+(pPlay-p60);
        /* Keepers score almost entirely from clean sheets and concessions;
           saves pay only one point per three, and a busy keeper behind a poor
           defence loses more to goals than he gains in saves. Validated against
           the published projections, where the best-rated keepers sit behind the
           best defences rather than making the most saves. */
        /* Player odds (19 Oct 2026, weight PROP_W; 0 = off). The market's
           expected goals for this match (from P(score)) is set against the
           model's own figure in the same units - his rate x his minutes x how
           this fixture compares with his team's average - and the ratio,
           capped at 0.5-2 and raised to PROP_W, scales this term. Only for
           expected starters (normal role 60+ min): anytime prices assume he
           plays, which matches a starter but not a rotation player. The first
           version blended raw market goals into this already fixture-
           stretched term and was switched off the same day. */
        let gL=p.xg90*share*atk, aL=p.xa90*share*atk;
        const pm=PROP_W>0&&fx.length===1&&p.roleMins>=60&&S.propMarket&&S.propMarket[p.id]&&S.propMarket[p.id][e];
        if(pm){
          const fr=(f.xgf>0&&team.att>0)?f.xgf/team.att:1, m=Math.min(1,p.roleMins/90)*fr;
          const bg=p.xg90*m, ba=p.xa90*m;
          if(pm.g!=null&&bg>0.02)gL*=Math.pow(clamp(pm.g/bg,0.5,2),PROP_W);
          if(pm.a!=null&&ba>0.02)aL*=Math.pow(clamp(pm.a/ba,0.5,2),PROP_W);
        }
        const attack=p.pos===1
          ? (p.sv90*(xGC/1.35))/3*share*0.55
          : gL*(GOAL_PTS[p.pos]||4)+aL*3;
        /* Poisson clean-sheet probability. For keepers this is the dominant
           term, so it carries a shot-quality adjustment: a defence that concedes
           few high-quality chances keeps more clean sheets than raw xGC implies. */
        let csP=Math.exp(-xGC);
        if(p.pos===1&&p.gpRate)csP=clamp(csP*(1+clamp(p.gpRate,-0.25,0.25)),0.02,0.75);
        const cs=(CS_PTS[p.pos]||0)*csP*p60;csPs.push(csP);
        /* D11: -1 per two conceded is, in expectation, xGC/2 - (1 - e^-2xGC)/4 */
        const conc=p.pos<=2?-(xGC/2-(1-Math.exp(-2*xGC))/4)*p60:0;
        /* DefCon pays only when a player clears the threshold in that match.
           Modelling it from his average badly overstates it — Tielemans averages
           9.8 actions, which the old curve scored as 1.29 points a game, when he
           actually clears 12 in one match in ten. The per-match hit rate from
           last season's records is the honest number. */
        /* 12 Nov 2026: the per-match chance now comes from the spread of DefCon
           counts around his per-90 average (dcChanceOf), which predicted hits
           better than his past hit share in GW1-10 (Brier: defenders 0.184 to
           0.175, midfielders 0.108 to 0.104). The 8-match evidence gate stays.
           The fixture factor tops out at 1.0, not 1.3: against the strongest
           attacks players hit DefCon at 0.97x their usual share, against the
           weakest at 0.72x, so the old top end overshot. */
        const defcon=p.dcChance!=null
          ? 2*p.dcChance*p60*clamp(1/Math.max(.6,def),0.75,1.0)
          : Math.min(2,2*Math.pow(clamp(p.dc90/(DC_THRESH[p.pos]||99),0,1.15),2.6))*p60*0.55;
        const bon=p.bonus90*share*clamp(atk,.8,1.2);
        /* penalties earned scale with how often the side attacks */
        const teamAtk=clamp((team.att||PL_GF)/PL_GF,0.55,1.45);
        const extras=(p.penBoost*teamAtk*atk+p.setBoost)*share;
        tot+=(app+attack+cs+conc+defcon+bon+extras)*availE;
      });
      const c=CAL[p.pos]||{A:0,B:1};
      const rawTot=tot;
      /* the flat term scales with minutes too, and capping it at 80 meant every
         regular shared an identical floor regardless of expected minutes */
      /* D3: the flat term is per match, so a double carries it twice */
      tot=c.A*clamp(mE/88,0,1.02)*availE*fx.length+c.B*tot;
      if(e===S.model.next.id)p.rawPts=rawTot;
      /* FPL's own ep_next only exists for the next gameweek. Blending it into
         GW1 alone made that week sit ~0.45 below every later week — a step that
         is an artefact of the data, not the fixtures. Left out here; see EP. */
      p.gw[e]={pts:Math.max(0,tot*appearFactor(mE)),fixtures:fx,blank:false,csPs,card:cardAdj,
        pPlay:clamp(availE,0,1)*appearShare(mE)*Math.min(1,fx.length)};
    }
    /* --- fixture sensitivity ---
       Applied per player: hold his average across the horizon fixed and stretch
       the deviations around it. Cross-player calibration is unaffected, so the
       accuracy fit holds, but a kind fixture now reads clearly above a hard one. */
    /* D3: single weeks only. A double stretched around a single-week mean was
       pushed to over 2.5x a single; doubles keep their own sum. */
    const ws=Object.keys(p.gw).map(Number).filter(w=>p.gw[w]&&!p.gw[w].blank&&p.gw[w].fixtures.length===1);
    Object.keys(p.gw).forEach(w=>{const q=p.gw[w];if(q&&!q.blank&&q.fixtures.length>1)q.pre=q.pts;});
    if(ws.length>1){
      const mean=ws.reduce((a,w)=>a+p.gw[w].pts,0)/ws.length;
      if(mean>0.3)ws.forEach(w=>{
        p.gw[w].pre=p.gw[w].pts;
        p.gw[w].pts=Math.max(0,mean+(p.gw[w].pts-mean)*(p.pos>=3?FIXTURE_AMP_ATT:FIXTURE_AMP));});
    }
    /* booking odds, after the stretch so the fixture amplifier does not scale them */
    Object.keys(p.gw).forEach(w=>{const q=p.gw[w];if(q&&q.card)q.pts=Math.max(0,q.pts+q.card);});
    /* the figure every page shows: next week's minutes, flag applied */
    p.xMins=Math.round(minsAt(nextId)*availAt(nextId));
    delete p._team;
  });

  /* Stretching each player around his own mean shifts the whole population in
     any given week. Restore each gameweek's mean so the calibration — fitted on
     GW1 — still holds, while the spread between fixtures stays widened. */
  for(let w=nextEv.id;w<=38;w++){
    let a=0,b=0,n=0;
    players.forEach(p=>{const q=p.gw[w];if(!q||q.blank||q.pre==null)return;a+=q.pre;b+=q.pts;n++;});
    if(n>20&&b>0){const f=a/b;players.forEach(p=>{const q=p.gw[w];
      if(q&&!q.blank)q.pts=Math.max(0,q.pts*f);});}
  }
  /* the xFPL curve, last, on the figure it was fitted on; then injury history */
  players.forEach(p=>{for(let w=nextEv.id;w<=38;w++){const q=p.gw[w];
    if(q&&!q.blank)q.pts=curvePts(q.pts,p.pos,(q.fixtures||[]).length)*injFactor(p.code,w-nextEv.id);}});
  blendFpl(players,nextEv.id);
  /* A club can only field so many players in a position. Where the projected
     minutes across a club's midfield or defence add up to far more than the
     eleven shirts allow, somebody is going to be rotated — and last season's
     record cannot say who. Flag the ones most at risk rather than silently
     adjusting them, because nothing in the data says by how much. */
  const byClubPos={};
  players.forEach(p=>{(byClubPos[p.team+"|"+p.pos]=byClubPos[p.team+"|"+p.pos]||[]).push(p);});
  Object.entries(byClubPos).forEach(([k,list])=>{
    const pos=+k.split("|")[1];
    const capacity=(SLOTS[pos]||3)*90;
    const claimed=list.reduce((a,p)=>a+(p.avail>0?p.xMins:0),0);
    if(claimed<=capacity*1.18)return;                 // squad fits, no risk
    /* the surplus falls on whoever the club has invested least in */
    const contenders=list.filter(p=>p.avail>0&&p.xMins>=70)
      .sort((a,b)=>b.price-a.price);
    const keep=Math.max(1,Math.round(capacity/88));
    contenders.slice(keep).forEach(p=>{p.staleRole=true;});
  });
  const bestByPos={};[1,2,3,4].forEach(k=>{bestByPos[k]=Math.max(0.1,
    ...players.filter(p=>p.pos===k).map(p=>p.gw[S.model.next.id]?.pts||0));});
  S.model.bestByPos=bestByPos;
  S.model.players=players;
  S.model.teamById=teams;
  learnFromResults();
  /* Prices change through the week, so refresh on load rather than waiting
     for the tab to be opened: the projections use them, not just the display.
     The server holds the key and the 4-hour cache, so one fetch per load is
     cheap, and it answers { state:"nokey" } when no key is configured. */
  if(!S._oddsTried){
    S._oddsTried=true;
    setTimeout(()=>loadOdds(),400);
  }
  if(!S.seeded&&(!S.squad||!S.squad.length)){S.seeded=true;
    /* resolveSeed prefers the latest official picks from the feed; it only
       falls back to the hard-coded GW1 seed when no history is loaded. On the
       cold path the feeds land after this, so a seed-sourced squad is marked
       provisional and upgraded to the official picks as soon as they arrive. */
    S.seedProvisional=resolveSeed(true)==="seed";}
  render();
}
/* "Expected back 30 Aug" → 30-Aug */
/* Audit fix (12 Nov 2026): availability, news, price, ownership, transfers,
   form and points come from FPL's own feed, which the server fetches every
   15 minutes (5 near a deadline), instead of the dataset mirror, which runs
   hours behind. Laid over each player's dataset row before every model
   build; the dataset row is kept (p._ds) so a later feed replaces, never
   stacks. No feed (the Pages backup, an older server): the dataset stands. */
const LIVE_STATS=[["st","status"],["cn","chance_of_playing_next_round"],["ct","chance_of_playing_this_round"],
  ["news","news"],["na","news_added"],["cost","now_cost",v=>v/10],["cce","cost_change_event"],["ccs","cost_change_start"],
  ["sel","selected_by_percent"],["tie","transfers_in_event"],["toe","transfers_out_event"],["form","form"],
  ["tp","total_points"],["ppg","points_per_game"]];
function applyLiveStats(){
  const L=S.fplLive&&S.fplLive.players;
  (S.players||[]).forEach(p=>{
    if(!p.stats)return;
    if(!p._ds)p._ds=p.stats;
    const lv=L&&L[p.id];
    if(!lv||lv.st==null){p.stats=p._ds;return;}
    const o={...p._ds};
    LIVE_STATS.forEach(([k,f,fn])=>{if(!(k in lv))return;const v=lv[k];
      o[f]=v==null?"":(fn?fn(+v):v);});
    p.stats=o;
  });
}
/* Double gameweeks (12 Nov 2026). The dataset leaves this season's DefCon
   blank, so each match row carries a count rebuilt from its parts, and the
   single-match weeks are then set to FPL's own count. A double had no exact
   source until FPL's per-match figures (S.dcDoubles): a match that reached
   the target is listed with its count; the gameweek total then fixes the
   other match. If neither match scored, the rebuilt counts are scaled to
   FPL's total and kept below the target. Each match is found by its
   opponent. Re-run on every build from the rebuilt counts (r._dc0). */
function applyDcDoubles(){
  if(!S.hist)return;
  /* back to the rebuilt counts first, so a feed that no longer covers a row
     leaves no stale figure behind */
  Object.values(S.hist).forEach(rows=>rows.forEach(r=>{if(r._dc0!=null){r.dc=r._dc0;r.dcSrc=r._src0;}}));
  const F=S.dcDoubles&&S.dcDoubles.gws;if(!F)return;
  const byId={},byCode={};(S.teams||[]).forEach(t=>{byId[t.id]=t.short;byCode[Math.round(num(t.code))]=t.short;});
  /* the dataset's match rows name clubs by code, FPL's fixtures by id; the
     two number ranges overlap, so each is looked up in its own table */
  const pl={};(S.players||[]).forEach(p=>pl[p.id]=p);
  Object.entries(F).forEach(([gw,G])=>{
    Object.entries(G.players||{}).forEach(([id,d])=>{
      const p=pl[id];if(!p||!(p.pos>=2))return;
      const mine=byCode[Math.round(num(p.teamCode))];
      const rows=((S.hist[String(p.code)])||[]).filter(r=>r.tag==="now"&&r.gw===+gw);
      if(!mine||rows.length!==(d.f||[]).length||rows.length<2)return;
      rows.forEach(r=>{if(r._dc0==null){r._dc0=r.dc;r._src0=r.dcSrc;}});
      const oppOf=r=>{const m=(S.teamMatch||{})[r.mid];if(!m)return null;const h=byCode[m.h],a=byCode[m.a];return h===mine?a:a===mine?h:null;};
      const used=new Set(),pairs=[];
      d.f.forEach(([fid,val])=>{const tm=(G.fixtures||{})[fid];if(!tm)return;
        const o=byId[tm[0]]===mine?byId[tm[1]]:byId[tm[0]];
        const r=rows.find(x=>!used.has(x)&&oppOf(x)===o);if(r){used.add(r);pairs.push([r,val]);}});
      if(pairs.length!==rows.length)return;
      const thr=DC_THRESH[p.pos]||99,known=pairs.filter(x=>x[1]!=null),unk=pairs.filter(x=>x[1]==null);
      const left=Math.max(0,(d.t||0)-known.reduce((s,x)=>s+x[1],0));
      known.forEach(([r,v])=>{r.dc=v;r.dcSrc="fpl";});
      if(unk.length===1){unk[0][0].dc=Math.min(thr-1,left);unk[0][0].dcSrc="fpl";}
      else if(unk.length>1){const s0=unk.reduce((s,x)=>s+(x[0]._dc0||0),0);
        unk.forEach(([r])=>{r.dc=Math.min(thr-1,Math.round(s0>0?(r._dc0||0)*left/s0:left/unk.length));r.dcSrc="fpl-split";});}
    });
  });
}
function parseReturn(news){
  const m=/(?:expected back|suspended until)\s+(\d{1,2})\s+([A-Za-z]{3})/i.exec(news||"");
  if(m)return `${m[1].padStart(2,"0")}-${m[2][0].toUpperCase()+m[2].slice(1,3).toLowerCase()}`;
  if(/unknown return/i.test(news||""))return "unknown";
  return "";
}

const VG=()=>clamp(S.startGW||(S.model?S.model.next.id:1),1,38);
/* D13 (13 Oct 2026): what he paid. The feed publishes the price of every
   player he owns (his transfers, or the start price for the GW1 squad); a
   player he does not own is a planned buy at today's price. Without the feed
   the season-start price is the estimate, and says so. */
function purchaseOf(p){
  const pm=S.tracker&&S.tracker.purchase&&S.tracker.purchase.players;
  if(pm){const r=pm[p.id]||pm[String(p.id)];return{paid:r?r.paid:p.price,est:false};}
  return{paid:+(p.price-(p.seasonChange||0)).toFixed(1),est:true};
}
/* FPL sells at purchase price plus half the rise, rounded down to 0.1 */
function sellPrice(p){
  const bought=purchaseOf(p).paid;
  const rise=+(p.price-bought).toFixed(1);
  return rise<=0?p.price:+(bought+Math.floor(rise*10/2)/10).toFixed(1);
}
const hPts=(p,from,w)=>{let s=0;for(let e=from;e<from+w;e++)s+=p.gw[e]?.pts||0;return s;};
const avgFP=(p,g,h)=>(p.form+hPts(p,g,h))/2;


/* ---------- line icons (redesign wave 1, 19 Oct 2026) ---------- */
/* Line icons from Lucide 1.52.0 (https://lucide.dev), ISC licence: see
   LICENSE-lucide.txt. Only the shapes are copied; every icon is drawn at
   stroke 2 in currentColor so a tile's tone colours it. */
const LUCIDE={"rectangle-vertical":'<rect width="12" height="20" x="6" y="2" rx="2" fill="currentColor" fill-opacity=".3"/>',"calendar-check":'<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="m9 15 2 2 4-4"/>',
  "list-ordered":'<path d="M11 5h10"/><path d="M11 12h10"/><path d="M11 19h10"/><path d="M4 4h1v5"/><path d="M4 9h2"/><path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02"/>',"circle-arrow-up":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m16 12-4-4-4 4\"/><path d=\"M12 16V8\"/>",
 "circle-arrow-down":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 8v8\"/><path d=\"m8 12 4 4 4-4\"/>",
 "trending-up":"<path d=\"M16 7h6v6\"/><path d=\"m22 7-8.5 8.5-5-5L2 17\"/>",
 "trending-down":"<path d=\"M16 17h6v-6\"/><path d=\"m22 17-8.5-8.5-5 5L2 7\"/>",
 "clock-alert":"<path d=\"M12 6v6l4 2\"/><path d=\"M20 12v5\"/><path d=\"M20 21h.01\"/><path d=\"M21.25 8.2A10 10 0 1 0 16 21.16\"/>",
 "flame":"<path d=\"M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4\"/>",
 "snowflake":"<path d=\"m10 20-1.25-2.5L6 18\"/><path d=\"M10 4 8.75 6.5 6 6\"/><path d=\"m14 20 1.25-2.5L18 18\"/><path d=\"m14 4 1.25 2.5L18 6\"/><path d=\"m17 21-3-6h-4\"/><path d=\"m17 3-3 6 1.5 3\"/><path d=\"M2 12h6.5L10 9\"/><path d=\"m20 10-1.5 2 1.5 2\"/><path d=\"M22 12h-6.5L14 15\"/><path d=\"m4 10 1.5 2L4 14\"/><path d=\"m7 21 3-6-1.5-3\"/><path d=\"m7 3 3 6h4\"/>",
 "swords":"<path d=\"m13 19 6-6\"/><path d=\"M14.5 17.5 3.586 6.586A2 2 0 013 5.172V3h2.172a2 2 0 011.414.586L17.5 14.5\"/><path d=\"m14.828 6.172 2.586-2.586A2 2 0 0118.828 3H21v2.172a2 2 0 01-.586 1.414l-2.586 2.586\"/><path d=\"m16 16 4 4\"/><path d=\"m19 21 2-2\"/><path d=\"m5 14 4 4\"/><path d=\"m5 21-2-2\"/><path d=\"M7.5 16.5 4 20\"/>",
 "gem":"<path d=\"M10.5 3 8 9l4 13 4-13-2.5-6\"/><path d=\"M17 3a2 2 0 0 1 1.6.8l3 4a2 2 0 0 1 .013 2.382l-7.99 10.986a2 2 0 0 1-3.247 0l-7.99-10.986A2 2 0 0 1 2.4 7.8l2.998-3.997A2 2 0 0 1 7 3z\"/><path d=\"M2 9h20\"/>",
 "circle-dot":"<circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"12\" cy=\"12\" r=\"10\"/>",
 "flag-triangle-right":"<path d=\"M6 22V2.8a.8.8 0 0 1 1.17-.71l11.38 5.69a.8.8 0 0 1 0 1.44L6 15.5\"/>",
 "crown":"<path d=\"M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z\"/><path d=\"M5 21h14\"/>",
 "chevron-right":"<path d=\"m9 18 6-6-6-6\"/>",
 "chevron-left":"<path d=\"m15 18-6-6 6-6\"/>",
 "chevron-down":"<path d=\"m6 9 6 6 6-6\"/>",
 "arrow-right-left":"<path d=\"m16 3 4 4-4 4\"/><path d=\"M20 7H4\"/><path d=\"m8 21-4-4 4-4\"/><path d=\"M4 17h16\"/>",
 "triangle-alert":"<path d=\"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3\"/><path d=\"M12 9v4\"/><path d=\"M12 17h.01\"/>",
 "info":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 16v-4\"/><path d=\"M12 8h.01\"/>",
 "x":"<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>",
 "lock":"<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\"/><path d=\"M7 11V7a5 5 0 0 1 10 0v4\"/>",
 "lock-open":"<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\"/><path d=\"M7 11V7a5 5 0 0 1 9.9-1\"/>",
 "ban":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M4.929 4.929 19.07 19.071\"/>",
 "activity":"<path d=\"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2\"/>",
 "refresh-cw":"<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/><path d=\"M8 16H3v5\"/>",
 "save":"<path d=\"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\"/><path d=\"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7\"/><path d=\"M7 3v4a1 1 0 0 0 1 1h7\"/>",
 "check":"<path d=\"M20 6 9 17l-5-5\"/>",
 "users":"<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><path d=\"M16 3.128a4 4 0 0 1 0 7.744\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/>",
 "shield":"<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/>",
 "shield-check":"<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/><path d=\"m9 12 2 2 4-4\"/>",
 "target":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><circle cx=\"12\" cy=\"12\" r=\"6\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/>",
 "calendar":"<path d=\"M8 2v3\"/><path d=\"M16 2v3\"/><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M3 9h18\"/>",
 "search":"<path d=\"m21 21-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/>",
 "arrow-right":"<path d=\"M5 12h14\"/><path d=\"m12 5 7 7-7 7\"/>",
 "star":"<path d=\"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z\"/>",
 "sparkles":"<path d=\"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z\"/><path d=\"M20 2v4\"/><path d=\"M22 4h-4\"/><circle cx=\"4\" cy=\"20\" r=\"2\"/>",
 "wallet":"<path d=\"M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1\"/><path d=\"M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4\"/>",
 "trophy":"<path d=\"M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2\"/><path d=\"M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2\"/><path d=\"M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3\"/><path d=\"M4 22h16\"/><path d=\"M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z\"/><path d=\"M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3\"/>",
 "gauge":"<path d=\"m12 14 4-4\"/><path d=\"M3.34 19a10 10 0 1 1 17.32 0\"/>"};
function lic(n,sz,sw){return `<svg width="${sz||16}" height="${sz||16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw||2}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LUCIDE[n]||""}</svg>`;}
/* phone bottom bar (25 Nov 2026, Pixel 7a pass) */
for(const [k,v] of Object.entries({"shirt":"<path d=\"M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z\" />","radar":"<path d=\"M19.07 4.93A10 10 0 0 0 6.99 3.34\" /><path d=\"M4 6h.01\" /><path d=\"M2.29 9.62A10 10 0 1 0 21.31 8.35\" /><path d=\"M16.24 7.76A6 6 0 1 0 8.23 16.67\" /><path d=\"M12 18h.01\" /><path d=\"M17.99 11.66A6 6 0 0 1 15.77 16.67\" /><circle cx=\"12\" cy=\"12\" r=\"2\" /><path d=\"m13.41 10.59 5.66-5.66\" />","users":"<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\" /><path d=\"M16 3.128a4 4 0 0 1 0 7.744\" /><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\" /><circle cx=\"9\" cy=\"7\" r=\"4\" />","shield":"<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\" />","ellipsis":"<circle cx=\"12\" cy=\"12\" r=\"1\" /><circle cx=\"19\" cy=\"12\" r=\"1\" /><circle cx=\"5\" cy=\"12\" r=\"1\" />","trophy":"<path d=\"M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2\" /><path d=\"M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2\" /><path d=\"M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3\" /><path d=\"M4 22h16\" /><path d=\"M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z\" /><path d=\"M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3\" />","zap":"<path d=\"M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z\" />","newspaper":"<path d=\"M15 18h-5\" /><path d=\"M18 14h-8\" /><path d=\"M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2\" /><rect width=\"8\" height=\"4\" x=\"10\" y=\"6\" rx=\"1\" />","activity":"<path d=\"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2\" />","sliders-horizontal":"<path d=\"M10 5H3\" /><path d=\"M12 19H3\" /><path d=\"M14 3v4\" /><path d=\"M16 17v4\" /><path d=\"M21 12h-9\" /><path d=\"M21 19h-5\" /><path d=\"M21 5h-7\" /><path d=\"M8 10v4\" /><path d=\"M8 12H3\" />"}))LUCIDE[k]=LUCIDE[k]||v;
/* true on a phone-width screen; tests run at 1024 so they never see it */
const PHONE=()=>typeof matchMedia==="function"&&matchMedia("(max-width:620px)").matches;
