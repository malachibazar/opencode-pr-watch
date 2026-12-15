"use strict";Object.defineProperties(exports,{__esModule:{value:!0},[Symbol.toStringTag]:{value:"Module"}});const p=require("solid-js"),N=require("solid-js/store"),w=require("@opencode/plugin/gui"),e=require("effect"),z=require("@opencode/plugin/rpc"),S=e.Schema.toStandardSchemaV1,W=e.Schema.Literals(["failing","conflict","changes","pending","open","draft","ready","closed","merged"]),F=e.Schema.Struct({url:e.Schema.String,repo:e.Schema.String,number:e.Schema.Number,title:e.Schema.String,branch:e.Schema.String,status:W,detail:e.Schema.String,review:e.Schema.optionalKey(e.Schema.String),conflict:e.Schema.optionalKey(e.Schema.Boolean),checks:e.Schema.optionalKey(e.Schema.Array(e.Schema.Struct({name:e.Schema.String,result:e.Schema.String}))),budget:e.Schema.optionalKey(e.Schema.Struct({left:e.Schema.Number,limit:e.Schema.Number}))}),J=e.Schema.Struct({sessionID:e.Schema.String,autofix:e.Schema.Boolean,archiveOnMerge:e.Schema.Boolean,pulls:e.Schema.Array(F)}),E=S(e.Schema.Struct({sessionID:e.Schema.String})),$=S(J),M=z.Rpc.define({id:"pr-watch",methods:{status:{input:E,output:$},refresh:{input:E,output:$},configure:{input:S(e.Schema.Struct({sessionID:e.Schema.String,autofix:e.Schema.optionalKey(e.Schema.Boolean),archiveOnMerge:e.Schema.optionalKey(e.Schema.Boolean)})),output:$},track:{input:S(e.Schema.Struct({sessionID:e.Schema.String,pull:e.Schema.String})),output:$,errors:{invalid_pull:S(e.Schema.Struct({pull:e.Schema.String}))}},dismiss:{input:S(e.Schema.Struct({sessionID:e.Schema.String,url:e.Schema.String})),output:$}},events:{updated:{schema:$},notice:{schema:S(e.Schema.Struct({id:e.Schema.String,sessionID:e.Schema.String,text:e.Schema.String}))},changed:{schema:S(e.Schema.Struct({id:e.Schema.String,sessionID:e.Schema.String,previous:W,pull:F}))}}}),C="var(--v2-state-fg-danger)",I="var(--v2-state-fg-warning)",U="var(--v2-state-fg-success)",k="var(--v2-text-text-muted)",Y="light-dark(#175cb5, #85baff)",G={failing:["Failed","✕",C],conflict:["Conflict","!",C],changes:["Changes","↺",I],pending:["CI","◷",I],open:["Open","○",k],draft:["Draft","✎",k],ready:["Ready","✓",U],merged:["Merged","✓",k],closed:["Closed","–",k]},x=t=>t.status!=="merged"&&t.status!=="closed";function _(t){let o;for(const{budget:l}of t.filter(x))l&&(!o||l.left<o.left)&&(o=l);return o}const P=t=>`${t.left}/${t.limit}`;function H(t,o,l){const f=t.replace(/["\\\n\r\f]/g,u=>`\\${u.charCodeAt(0).toString(16)} `),[g,r,n]=l.status==="open"&&/review/i.test(l.detail)?["Review","…",Y]:l.detail==="Behind base branch"?["Behind","↓",I]:l.detail==="Merge blocked"?["Blocked","!",C]:G[l.status],i=_(o.pulls),c=i?.left,h=c===0?C:o.autofix?c!==void 0&&c<=2?I:"var(--v2-text-text-base)":k,s=o.autofix?`⚡︎${i?P(i):"On"}`:"Off",d=o.autofix&&i?`⚡︎${c}`:s;return`[data-titlebar-tab-slot][data-tab-key="${f}"] [data-titlebar-tab]:not([data-editing="true"]) {
    --pr-status: "${g}"; --pr-icon: "${r}"; --pr-color: ${n};
    --pr-fix: ${x(l)?`"${s}"`:"none"}; --pr-fix-color: ${h};
    --pr-compact: ${x(l)?`"${d}"`:"none"};
    --pr-space: ${x(l)?0:20}px;
    @container (min-width: 96px) {
      & > [data-slot="tab-label"] { margin-inline-end: 0; max-width: 20%; }
      & > [data-slot="tab-link"] { --tab-title-fade-offset: 0px; }
    }
  }`}const Q=`
@container (min-width: 96px) {
  [data-titlebar-tab]::before, [data-titlebar-tab]::after {
    order: 1;
    flex: none;
    pointer-events: none;
    font: 550 11px/16px system-ui;
    font-variant-numeric: tabular-nums;
    border-radius: 4px;
  }
  [data-titlebar-tab]::before {
    content: var(--pr-icon, none);
    color: var(--pr-color);
    background: color-mix(in srgb, currentColor 10%, transparent);
    padding-inline: 4px;
    margin-inline-end: var(--pr-space);
  }
  [data-titlebar-tab]::after {
    content: var(--pr-compact, none);
    color: var(--pr-fix-color);
    margin-inline-end: 20px;
  }
}
@container (96px <= width < 130px) {
  [data-titlebar-tab]::before {
    content: var(--pr-status, none);
    font-size: 0;
    padding: 0;
    width: 3px;
    height: 14px;
    background: var(--pr-color);
  }
}
@container (min-width: 170px) {
  [data-titlebar-tab]::after { content: var(--pr-fix, none); }
}
@container (min-width: 190px) {
  [data-titlebar-tab]::before { content: var(--pr-status, none); }
}`,A=["failing","conflict","changes","pending","open","draft","ready","merged","closed"],T=(t,o)=>A.indexOf(t.status)-A.indexOf(o.status),B={failing:"danger",conflict:"danger",changes:"warning",pending:"warning",open:void 0,draft:void 0,ready:"success",merged:"success",closed:void 0},K={failing:"circle-x",conflict:"warning",changes:"comment",pending:"status-active",open:"branch",draft:"edit",ready:"circle-check",merged:"check",closed:"circle-ban-sign"},j=(t,o)=>t.length>o?`${t.slice(0,o-1).trimEnd()}…`:t,D=t=>t==="Failed"?"failing":t==="Running"?"pending":t==="Passed"?"ready":"closed";function X(t,o){if(!t.checks?.length)return[];const l=r=>A.indexOf(D(r)),f=[...t.checks].sort((r,n)=>l(r.result)-l(n.result)),g=f.slice(0,3).map(({name:r,result:n},i)=>({id:`${t.url}:check:${i}`,label:j(r,42),detail:n,icon:K[D(n)],tone:B[D(n)],run:o}));return f.length>g.length&&g.push({id:`${t.url}:checks`,label:"View all checks",run:o}),g}const Z={ready:t=>({title:`PR #${t.number} is ready to merge`}),merged:t=>({title:`PR #${t.number} merged`}),closed:t=>({title:`PR #${t.number} closed`}),failing:t=>({title:`PR #${t.number}: ${t.detail}`,variant:"error"}),conflict:t=>({title:`PR #${t.number} has merge conflicts`,variant:"error"})},ee=w.Plugin.define({setup(t){const[o,l]=N.createStore({}),f=(r,n)=>l(`${r}
${n.sessionID}`,N.reconcile(n));p.createComputed(p.mapArray(()=>t.servers.list(),r=>{w.createKeyed(()=>{const n=t.servers.get(r);return n?.connected?n.client:void 0},n=>{const i=n.rpc(M);p.onCleanup(i.events.on("updated",c=>f(r,c.data))),p.onCleanup(i.events.on("notice",c=>{t.toast.show({title:"Auto-fix",description:c.data.text})})),p.onCleanup(i.events.on("changed",c=>{const h=Z[c.data.pull.status]?.(c.data.pull);h&&t.attention.notify({...h,message:c.data.pull.title,session:{server:r,id:c.data.sessionID},id:c.data.id})}))})}));const g=()=>t.tabs.list().flatMap(r=>r.session??[]);p.createComputed(p.mapArray(g,r=>{w.createKeyed(()=>{const n=r.location?.directory;return!r.pending&&r.server.connected&&n?{client:r.server.client,directory:n}:void 0},({client:n,directory:i})=>{let c=!1;p.onCleanup(()=>c=!0);const h=s=>{n.rpc(M).status({sessionID:r.id},{location:{directory:i}}).then(d=>{c||f(r.server.id,d)}).catch(d=>{c||(s>0?setTimeout(()=>!c&&h(s-1),2e3):console.error("[pr-watch] status failed",d))})};h(3)},{equals:(n,i)=>n.directory===i.directory&&n.client===i.client})})),t.add(w.Style,()=>{const r=g().flatMap(n=>{const i=o[n.key];return!n.server.connected||!i?.pulls.length?[]:H(n.tab,i,[...i.pulls].sort(T)[0])});return r.length?[Q,...r].join(`
`):void 0}),t.add(w.ComposerPill,{id:"pulls",show:r=>{const{server:n,id:i,key:c,directory:h}=r.session,s=o[c];if(!s||s.pulls.length===0)return;const d={location:{directory:h}},u=[...s.pulls].sort(T),v=u[0],m=_(u),O=()=>n.client.rpc(M),R=a=>()=>{a().then(b=>f(n.id,b)).catch(b=>t.toast.show({variant:"error",title:"PR watch failed",description:String(b)}))},L=[...u.flatMap(a=>{const b=()=>t.system.openExternal(a.url),y=[{id:a.url,label:`#${a.number} ${j(a.title,40)}`,icon:K[a.status],tone:B[a.status],detail:a.detail,run:b}];return x(a)?(a.review&&a.review!==a.detail&&y.push({id:`${a.url}:review`,label:"Reviews",detail:a.review,icon:"comment",run:b}),a.conflict&&a.status!=="conflict"&&y.push({id:`${a.url}:conflict`,label:"Merge conflict",icon:"warning",tone:"danger",run:b}),u.length>1&&s.autofix&&a.budget&&y.push({id:`${a.url}:budget`,label:`#${a.number} wake-ups left`,detail:P(a.budget)}),[...y,...X(a,()=>t.system.openExternal(`${a.url}/checks`))]):y}),{id:"autofix",label:s.autofix?"Auto-fix is on":"Turn on auto-fix",detail:m?.left===0?"Limit reached":s.autofix&&m?`${P(m)} wake-ups left`:void 0,icon:s.autofix?"check":"refresh",tone:s.autofix?m?.left===0?"danger":m&&m.left<=2?"warning":"success":void 0,run:R(()=>O().configure({sessionID:i,autofix:!s.autofix},d))},{id:"archive",label:"Auto-archive on merge or close",icon:s.archiveOnMerge?"check":"archive",run:R(()=>O().configure({sessionID:i,archiveOnMerge:!s.archiveOnMerge},d))},{id:"refresh",label:"Refresh now",icon:"refresh",run:R(()=>O().refresh({sessionID:i},d))},...u.map(a=>({id:`dismiss:${a.url}`,label:`Dismiss #${a.number}`,icon:"close-small",run:R(()=>O().dismiss({sessionID:i,url:a.url},d))}))],q=`${u.length===1?`#${v.number}`:`${u.length} PRs`} · ${v.detail}`,V=s.autofix?m?`⚡︎ ${P(m)} left`:"Auto-fix on":"Auto-fix off";return{icon:K[v.status],tone:B[v.status],label:x(v)?`${q} · ${V}`:q,title:u.length===1?v.title:"Pull requests",rows:L}}})}});exports.default=ee;
