'use strict';
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const p = require('./health-protocol.cjs');
const fresh = (at,now) => Number.isFinite(Date.parse(at)) && now-Date.parse(at)>=-60000 && now-Date.parse(at)<=p.STALE;
function collectHealth({monitor,cycle,reconciliation,schedule},now=Date.now()) {
  const problems=[];
  const add=(code,scope,orders=[])=>{
    if (!/^[A-Z_]{3,80}$/.test(code || '')) code='BRT_OPERATION_FAILED';
    const problem={code,scope,orders:[...new Set(orders.map(String).filter(v=>/^\d{1,20}$/.test(v)))].sort().slice(0,20)};
    problem.key=p.keyFor(problem);
    if (!problems.some(v=>v.key===problem.key)) problems.push(problem);
  };
  if (!fresh(monitor?.issuedAt,now)) add('BRT_MONITOR_STALE','monitor');
  else {
    if (schedule?.enabled===false) add('BRT_SCHEDULE_DISABLED','schedule');
    if (cycle?.state==='failed') add(cycle.error || 'BRT_CYCLE_FAILED','cycle');
    else if (cycle?.state==='running' && now-Date.parse(cycle.updatedAt || cycle.startedAt)>10*60000) add('BRT_CYCLE_STALLED','cycle');
    else {
      if (monitor.browser==='auth_required') add('BRT_LOGIN_REQUIRED','browser');
      else if (monitor.browser!=='ready') add('BRT_BROWSER_UNAVAILABLE','browser');
      if (monitor.browser==='ready' && fresh(reconciliation?.observedAt,now) && reconciliation.blocked>0) {
        const groups=reconciliation.groups || [];
        const codes=[...new Set(groups.flatMap(g=>g.issues || []))].sort();
        for (const code of codes) add(code,'orders',groups.filter(g=>g.issues?.includes(code)).flatMap(g=>g.orders || []));
        if (!codes.length) add('BRT_ORDERS_BLOCKED','orders');
      }
    }
    for (const printer of monitor.printers || []) {
      if (['labels','bordero'].includes(printer.id) && ['offline','paper_out','blocked'].includes(printer.state) && fresh(printer.observedAt,now))
        add('BRT_PRINTER_'+printer.state.toUpperCase(),printer.id);
    }
  }
  const event={version:1,purpose:p.PURPOSE,issuedAt:now,observedAt:now,problems:problems.slice(0,10)};
  if (!p.validEvent(event,now)) throw Error('BRT_HEALTH_INVALID');
  return event;
}
async function collect(root,now=Date.now()) {
  const read=async n=>{try{return JSON.parse(await readFile(join(root,n),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
  const [monitor,cycle,reconciliation,schedule]=await Promise.all(['monitor-state.json','cycle-state.json','reconciliation.json','schedule.json'].map(read));
  return collectHealth({monitor,cycle,reconciliation,schedule},now);
}
module.exports={collectHealth,collect};
