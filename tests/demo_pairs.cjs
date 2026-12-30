const assert=require('node:assert/strict');

module.exports=function demoPairChecks(demoData){
 const data=demoData(60);
 const pairs=new Map();
 for(const row of data.flows){
  if(!pairs.has(row.flowRecordId))pairs.set(row.flowRecordId,{});
  const pair=pairs.get(row.flowRecordId);
  assert(!pair[row.biflowLeg],'duplicate direction in demo export');
  pair[row.biflowLeg]=row;
 }
 assert.equal(pairs.size,1200);
 for(const {forward:a,reverse:b} of pairs.values()){
  assert(a&&b);
  assert.notEqual(a.id,b.id);
  assert(a.exportTime<=a.received&&b.exportTime<=b.received,'export follows receipt');
  for(const key of ['received','exportTime','duration','durationScope','protocol','protocolNumber','application','domain','version']){
   assert.equal(b[key],a[key],key);
  }
  for(const [src,dst] of [['src','dst'],['srcPort','dstPort'],['srcAs','dstAs'],['srcMask','dstMask'],['input','output']]){
   assert.equal(b[src],a[dst],src);
   assert.equal(b[dst],a[src],dst);
  }
  for(const r of [a,b]){
   const incoming=!r.src.startsWith('10.10.');
   assert.equal(r.direction,incoming?'Ingress':'Egress');
   assert.equal(r.input,incoming?1:2);
   assert.equal(r.output,incoming?2:1);
   assert.equal(incoming?r.srcAs:r.dstAs,data.enrichment[incoming?r.src:r.dst].asns[0].asn);
   assert.equal(r.version,10);
   assert.equal(r.tos>>2,r.dscp);
  }
 }
 for(const template of data.exporter.templates)assert(data.exporter.versions.includes(template.version));
};
