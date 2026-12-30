import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeProject, encodeProject, MAX_PROJECT_BYTES, type DrawingProject } from '../src/app/drawingProject';
import { rotateCalibration, readScale } from '../src/app/components/UploadCalibration';
import { defaultParams,findSpec } from '../src/core/library';
import { buildBundle } from '../src/engines/GeometryEngine';
import { extractView } from '../src/core/exercise';

// Real PNG with a valid IHDR and alpha channel. Geometry for the edits comes
// from the solid model, not a solver answer supplied by a project file.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWJiYGBgAAAAAP//XRcpzQAAAAZJREFUAwAADwADJDd96QAAAABJRU5ErkJggg==','base64');
const spec=findSpec('cell-notch')!;
const graphic=extractView(buildBundle(spec,defaultParams(spec)).drawing,'front');
const point=graphic.strokes.find(s=>s.type==='visible')!.points;
const ref: DrawingProject={
  width:1,height:1, regions:{front:{x:0,y:0,w:1,h:1},top:null,left:null},
  dims:{L:'60',W:'',H:'30.0'}, calibration:{method:'points',a:{x:'0',y:'0'},b:{x:'0.8',y:'0'},length:'40',manual:'',estimateConfirmed:false},
  lines:[{id:23,kind:'dashed',view:'front',confirmed:false,uncertain:true,confidence:0.45,votes:8,
    a:{x:point[0].x/100,y:point[0].y/100}, b:{x:point[1].x/100,y:point[1].y/100}}],
  pairChoice:'front-left',allowCurved:true,
};
test('项目往返保留像素、线号、待确认、标定、尺寸和组合，不带求解结果、AI 或未知字段',async()=>{
  const extra={...ref,solver:'never-export',apiKey:'never-export',file:'never-export',
    dims:{...ref.dims,extra:'never-export'},lines:[{...ref.lines[0],secret:'never-export'}]};
  const file=await encodeProject(extra,new Blob([png],{type:'image/png'}));
  assert.ok(file.size < MAX_PROJECT_BYTES);
  assert.doesNotMatch(await file.text(), /never-export/);
  const decoded=await decodeProject(file);
  assert.deepEqual(decoded.project,ref);
  assert.deepEqual(Buffer.from(await decoded.image.arrayBuffer()),png);
  assert.equal(decoded.image.type,'image/png');
});
test('允许未画线、空白尺寸和待完成的两点标定；多次导入彼此独立',async()=>{
  const unfinished={...ref,lines:[],pairChoice:'auto' as const,calibration:{...ref.calibration,b:{x:'',y:''},length:''}};
  const blob=await encodeProject(unfinished,new Blob([png]));
  const a=await decodeProject(blob), b=await decodeProject(blob);
  a.project.calibration.a.x='0.3';
  assert.deepEqual(b.project,unfinished);
});
test('拒绝截断、非项目、错误版本、超限文件与像素不符，不接收外部图片引用',async()=>{
  const file=await encodeProject(ref,new Blob([png]));
  for (const bad of [file.slice(0,10), file.slice(0,-1), new Blob(['not a project']),new Blob([new Uint8Array(MAX_PROJECT_BYTES+1)])]) {
    await assert.rejects(decodeProject(bad),/项目|图片/);
  }
  const bytes=Buffer.from(await file.arrayBuffer());
  const pos=bytes.indexOf('"version":1');
  assert.ok(pos>0);
  bytes.write('"version":9',pos);
  await assert.rejects(decodeProject(new Blob([bytes])),/版本/);
  await assert.rejects(encodeProject({...ref,width:2},new Blob([png])),/尺寸/);
  await assert.rejects(encodeProject(ref,new Blob(['https://invalid.example/'])),/图片/);
});
test('拒绝非有限值、非法视图、重号、越界选框和不合法线型，禁止把普通文本混入尺寸',async()=>{
  for (const change of [
    {lines:[...ref.lines,...ref.lines]},
    ...[{id:-1},{id:Number.MAX_SAFE_INTEGER},{a:{x:1.5,y:0}},{confidence:NaN},{view:'right'},{kind:'polyline'},{confirmed:1}].map(v=>({lines:[{...ref.lines[0],...v}]})),
    {regions:{...ref.regions,front:{x:0,y:0,w:1.2,h:1}}},
    {dims:{...ref.dims,L:'1e309'}},{dims:{...ref.dims,W:'impersonate'}},{pairChoice:'top-top'},
    {calibration:{...ref.calibration,method:'not-a-method'}},{width:30000}
  ]) await assert.rejects(encodeProject({...ref,...change} as DrawingProject,new Blob([png])),/项目|图线|尺寸|比例|视图|坐标|标定/);
});


test('标定跟随图像顺时针旋转，四次回到原坐标，手动比例保留且选框估算失效',()=>{
  const first = {...ref.calibration, a:{x:'0',y:'80.125'}, b:{x:'80',y:'80.125'}, manual:'0.45'};
  let c = first;
  for (const [w,h] of [[800,600],[600,800],[800,600],[600,800]]) {
    c = rotateCalibration(c,h);
    assert.equal(readScale(c,h,w,0,'').mmPerPixel,0.5);
    if(w===800 && c.a.x==='519.875') assert.deepEqual(c.b, {x:'519.875',y:'80'});
  }
  assert.deepEqual(c,first);
  const manual=rotateCalibration({...first,method:'manual'},600);
  assert.equal(readScale(manual,600,800,0,'').mmPerPixel,0.45);
  const estimate=rotateCalibration({...first,method:'estimate',estimateConfirmed:true},600);
  assert.ok(readScale(estimate,600,800,300,'60').error);
  assert.equal(rotateCalibration({...first,a:{x:'12',y:''}},600).a.x,'');
});
