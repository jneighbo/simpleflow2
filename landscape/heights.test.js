import test from 'node:test';
import assert from 'node:assert/strict';
import {crossSection,midpoint,peakHeight,fraction} from './heights.js';
import {nameGroups} from './networks.js';

test('shared height preserves the byte split including empty and one-way traffic',()=>{
 for(const log of [false,true]){
  assert.ok(Math.abs(fraction(midpoint(1e9,log),1e9,log)-.5)<1e-10);
  for(const [down,up] of [[0,0],[0,9],[8,0],[700,300]]){
   const row={bins:Array(15).fill({down,up})};
   const {height,mix}=crossSection(row,14,1e9,log);
   assert.equal(height,peakHeight*fraction(down+up,1e9,log));
   assert.equal(mix,up/(up+down||1));
  }
 }
});

test('distinct origins retain identity after holder shortening',()=>{
 const rows=nameGroups(['AMAZON-AES - Amazon.com, Inc.','Amazon Incorporated, LLC'].map((holder,i)=>({
  key:'AS'+(i+1),holders:new Map([[i+1,holder]])
 })));
 assert.deepEqual(rows.map(g=>g.label),['Amazon · AS1','Amazon · AS2']);
});

test('organization labels keep the actual ASN and original registration',()=>{
 for(const holder of ['Anthropic, PBC','ANTHROPIC - Anthropic, PBC']){
  const [network]=nameGroups([{key:'AS399358',holders:new Map([[399358,holder]])}]);
  assert.equal(network.name,'Anthropic');
  assert.equal(network.holders.get(399358),holder);
 }
});
