const {test}=require('node:test');
const assert=require('node:assert/strict');
const workflow=require('../workflows/nms-incident-alerts.json');
const code=name=>workflow.nodes.find(n=>n.name===name).parameters.jsCode;
test('incident digest is disabled by default and checkpoints only after delivery',()=>{
  assert.equal(workflow.active,false);
  const state={incidentCursor:3};
  const config={from:'sender@example.invalid',to:'recipient@example.invalid',after:3};
  const runPrepare=page=>new Function('$input','$',code('Prepare incident email'))({first:()=>({json:page})},()=>({first:()=>({json:config})}));
  assert.deepEqual(runPrepare({items:[],next_cursor:3}),[]);
  assert.throws(()=>runPrepare({items:[{}],next_cursor:3}));
  const prepared=runPrepare({items:[{reference:'GUIDE-1',event_id:'event-4',status:'failed',reason:'DEMO',received_at:'2026-12-31'}],next_cursor:4})[0].json;
  assert.match(prepared.text,/event-4/);assert.equal(state.incidentCursor,3);
  assert.equal(workflow.connections['Send incident digest'].main[0][0].node,'Checkpoint after successful send');
  new Function('$','$getWorkflowStaticData',code('Checkpoint after successful send'))(()=>({first:()=>({json:prepared})}),()=>state);
  assert.equal(state.incidentCursor,4);
});
