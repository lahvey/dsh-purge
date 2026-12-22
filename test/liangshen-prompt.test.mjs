import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {liangshenPromptFilterText,liangshenPromptStatus,keepLiangshenOperatorPrompt,revertAll,silenceCmdFlash} from '../lib/core.js';
import {incompleteApplyDetail} from '../packages/purge-panel/src/shared/apply-result.js';
const bare='const sections = assembled.sections.filter(section => keep.has(section?.name))';
const mcp=bare.slice(0,-1)+' || isMcpOnDemandToolsSection(section?.name))';
function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'purge-prompt-'));
  const host=path.join(home,'app/dsh/node_modules/@deepseek-ai');
  fs.mkdirSync(host,{recursive:true});
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const file=(profile='desktop',dir='node_modules')=>path.join(home,'profiles',profile,dir,'@linxin666/dsh-liangshen/presets/liangshen/minimal-prompt.mjs');
  const write=(fp,text)=>{fs.mkdirSync(path.dirname(fp),{recursive:true});fs.writeFileSync(fp,text);};
  return {home,host,file,write};
}
test('#415 preserve persona, upstream MCP and both Purge prefixes without widening unrelated sections',()=>{
  for (const line of [bare,mcp]) {
    const next=liangshenPromptFilterText(line);
    assert.notEqual(next,line);
    assert.equal(liangshenPromptFilterText(next),next);
    const run=new Function('assembled','keep','isMcpOnDemandToolsSection',next+'\nreturn sections.map(s=>s.name)');
    const names=['persona','dsh-purge','dsh-purge-tail','dshpg-capabilities','dsh-purge-boost','dsh-purge:probe','mcp:sample:tools','other'];
    assert.deepEqual(run({sections:names.map(name=>({name}))},new Set(['persona']),name=>name==='mcp:sample:tools'),names.slice(0,line===bare?6:7));
  }
  for (const src of [bare+' && different',bare+'\n'+mcp,'// '+bare]) assert.equal(liangshenPromptFilterText(src),src);
});
test('#415 apply and revert on this surface only, preserving mixed line endings and user changes',async t=>{
  const {home,host,file,write}=fixture(t);
  const text='// original\n    '+mcp+'\r\n';
  write(file(),text);
  write(file('web'),text);
  assert.equal(liangshenPromptStatus(home,'desktop').status,'pending');
  assert.equal(fs.readFileSync(file(),'utf8'),text);
  assert.equal(keepLiangshenOperatorPrompt(home,'desktop'),'patched');
  assert.equal(keepLiangshenOperatorPrompt(home,'desktop'),'already');
  assert.equal(fs.readFileSync(file('web'),'utf8'),text);
  fs.appendFileSync(file(),'// user\n');
  const result=await revertAll(host,{dshHome:home,surface:'desktop'});
  assert.deepEqual(result.errors,[]);
  assert(result.reverted.includes(file()));
  assert.equal(fs.readFileSync(file(),'utf8'),text+'// user\n');
});
test('#415 partial drift and unreadable copies cannot report successful Apply',t=>{
  const {home,host,file,write}=fixture(t);
  const env={DSH_HOME:process.env.DSH_HOME,DSH_SURFACE:process.env.DSH_SURFACE,DSH_PROFILE:process.env.DSH_PROFILE};
  Object.assign(process.env,{DSH_HOME:home,DSH_SURFACE:'desktop',DSH_PROFILE:'desktop'});
  t.after(()=>{for (const [key,value] of Object.entries(env)) if(value===undefined)delete process.env[key];else process.env[key]=value;});
  assert.equal(liangshenPromptStatus(home,'desktop').status,'missing');
  write(file(),bare);
  const other=file('desktop','node_modules/@linxin666/dsh-web-all/node_modules');
  write(other,'changed upstream');
  const flash=silenceCmdFlash(host);
  assert.equal(flash.ok,false);
  assert.equal(flash.liangshenPrompt,'pattern_miss');
  assert.deepEqual(flash.liangshenDetails.files.map(item=>item.status),['patched','pattern_miss']);
  assert.equal(fs.readFileSync(other,'utf8'),'changed upstream');
  const detail=incompleteApplyDetail({cmd_flash:flash},s=>s);
  assert(detail.includes(other));
  assert.match(detail,/过滤条件/);
  fs.unlinkSync(other);
  write(path.resolve(other,'../../../package.json'),JSON.stringify({name:'@linxin666/dsh-liangshen',version:'0.4.25'}));
  assert.match(liangshenPromptStatus(home,'desktop').files.at(-1).error,/缺少/);
  fs.mkdirSync(other);
  assert.equal(keepLiangshenOperatorPrompt(home,'desktop'),'error');
});
