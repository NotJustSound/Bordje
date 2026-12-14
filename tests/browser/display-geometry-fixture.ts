export const displayGeometryFixture = `
import React,{useState,useLayoutEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider,useStoreApi} from '@xyflow/react';
import {BandedEdge} from './src/webview/connections/banded-edge';
import {ConnectionBundlingContext} from './src/webview/settings/ui-settings';
import {connectionLabelRegistry} from './src/webview/connections/connection-labels';
const cases=[
 {id:'straight',path:'M 30 60 L 400 60',bundling:false},
 {id:'elbow',path:'M 30 130 L 180 130 L 180 210 L 400 210',bundling:false,endType:'arrow'},
 {id:'manual',path:'M 30 280 L 130 280 L 130 230 L 300 230 L 300 320 L 400 320',bundling:false,startType:'diamond-open',endType:'triangle',width:6},
 {id:'loop',path:'M 550 80 L 630 80 L 630 20 L 500 20 L 500 80 L 530 80',bundling:false,startType:'diamond',endType:'arrow',width:12,cap:'round'},
 {id:'bundled-a',path:'M 40 400 L 180 400 L 180 480 L 400 480',bundling:true,endType:'arrow'},
 {id:'bundled-b',path:'M 40 400 L 180 400 L 180 480 L 400 480',bundling:true,startType:'triangle',endType:'diamond-open'},
 {id:'thin',path:'M 500 230 L 630 230 L 630 320 L 850 320',bundling:true,width:1,startType:'none',endType:'diamond'},
 {id:'dotted',path:'M 500 420 L 630 420 L 630 520 L 850 520',bundling:false,width:4,cap:'round',endType:'arrow'},
];
function Fixture(){
 const [state,setState]=useState({version:0,mode:'stable'});
 const store=useStoreApi(),labels=connectionLabelRegistry(store.getState);
 useLayoutEffect(()=>labels.label('manual',{text:state.mode==='label'?'Changed':'Label',point:{x:220,y:230},width:70,height:20}),[labels,state.mode]);
 globalThis.updateFixture=(mode,version)=>flushSync(()=>setState({mode,version}));
 globalThis.readLabels=()=>[...labels.snapshot()];
 return <svg xmlns='http://www.w3.org/2000/svg' width='1000' height='650'>
 {cases.map(c=>{
  const path=state.mode==='path'?c.path.replace(/400/g,'430').replace(/850/g,'880'):c.path;
  const width=state.mode==='width'?(c.width??2)+1:c.width??2;
  const cap=state.mode==='cap'?'round':c.cap??'butt';
  const endType=state.mode==='marker'?'triangle':c.endType;
  return <g key={c.id} data-case={c.id}><ConnectionBundlingContext.Provider value={c.bundling}>
   <BandedEdge id={c.id} path={path} startType={c.startType} endType={endType}
    markerEnd={c.endType?undefined:'url(#native)'}
    style={{stroke:state.mode==='colour'?(state.version%2?'#aa3344':'#3344aa'):'#abcdef',strokeWidth:width,strokeLinecap:cap,opacity:state.mode==='stable'?(state.version%2?.7:1):1}}/>
  </ConnectionBundlingContext.Provider></g>;
 })}</svg>;
}
createRoot(document.getElementById('root')).render(<ReactFlowProvider><Fixture/></ReactFlowProvider>);
`;
