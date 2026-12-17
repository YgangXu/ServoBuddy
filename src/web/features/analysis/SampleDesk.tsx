import {useState} from "react";

export const groups = [
  ["时域分析","阶跃响应","统计指标","时序对比"],
  ["频域分析","FFT 频谱分析","PSD 功率谱密度","Bode 图","Nyquist 图","时频谱图 (Spectrogram)"],
  ["控制分析","开环","闭环","灵敏度","稳定裕度"],
  ["信号处理","滤波","去均值","去趋势","重采样"],
  ["数学运算","微分","积分","四则运算","函数"],
  ["数据比较","多数据集","通道对比","差值分析"]
];
export function SampleMenu({tool,choose}:{tool:string;choose:(s:string)=>void}) {
  const [open,set]=useState("");
  return <div className="tool-menu-row" role="group" aria-label="分析工具库" onKeyDown={e=>{if(e.key==="Escape")set("")}}>
    {groups.map(([name,...items],i)=><div key={name} className={"tool-menu "+(items.includes(tool)?"has-selection":"")}
      onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))set("")}}>
      <button className="tool-menu-trigger" aria-label={name} aria-expanded={open===name}
        onClick={()=>set(open===name?"":name)}><span aria-hidden>{"∿▥◎≋∑⊞"[i]}</span>{name} ﹀</button>
      {open===name&&<div className="tool-menu-panel" role="menu" aria-label={name}>
        {items.map(t=><button role="menuitem" className="tool-menu-entry" key={t}
          aria-pressed={tool===t} onClick={()=>{choose(t);set("")}}>{t}</button>)}
      </div>}
    </div>)}
  </div>
}

const titles=["转速响应 ω(t)","电流频谱 |Iᵩ(f)|","开环频率特性（Bode）","uᵩ 与 iᵩ 散点图","FFT 频谱（电流 iᵩ）","PSD 功率谱密度","时域波形（原始信号）","Nyquist 图","时频谱图"];
const colors=["#0084ee","#9444df","#007ee4","#03a99d","#007ee4","#8d47d8","#00a7bd","#0084ee","#8358dc"];
// Illustrative SVG coordinates only. Never derived from a user dataset.
const paths=[
 "M0 148H22 C32 148 45 3 61 17 S74 28 90 21 S115 19 135 18 H480",
 "", "M0 13 Q220 17 480 60","","", "",
 Array.from({length:20},(_,i)=>(i?"":"M0 75")+"q6 -112 12 0t12 0").join(""),
 "M440 75 C370 -20 95 -15 95 75 S370 170 440 75",""
];
function spectrum(id:number){
  return Array.from({length:900},(_,i)=>{
    const x=i*480/900;
    const y=(id===1?138:121)-Math.sin(i*17)*Math.cos(i*1.7)*(3+x*x/15500)
      -(id===1?87:103)/(1+((x-239)/2.2)**2)-41/(1+((x-265)/1.8)**2);
    return (i?"L":"M")+x.toFixed(1)+" "+y.toFixed(1)
  }).join("")
}
for(const id of [1,4,5])paths[id]=spectrum(id);
const ticks=["3000 2500 2000 1500 1000 500 0","10 8 6 4 2 0","40 0 −40 0 −90 −180 −270","20 10 0 −10 −20","0 −20 −40 −60 −80 −100 −120","−40 −60 −80 −100 −120 −140","20 10 0 −10 −20","2 1 0 −1 −2","10k 5k 0"];
function Plot({id,expand}:{id:number;expand:()=>void}){
  const labels=ticks[id].split(" ");
  const xlabels=({0:"0 0.2 0.4 0.6 0.8 1.0",3:"−24 −16 −8 0 8 16 24",6:"0 .02 .04 .06 .08 .10",7:"−2 −1 0 1 2",8:"0 .5 1"} as Record<number,string>)[id]||"10¹ 10² 10³ 10⁴";
  return <article className="sample-plot">
    <header>{titles[id]} <small style={{background:colors[id]}}>{["时域","FFT","Bode","散点"][id]}</small>
      <button title="切换最大化" onClick={expand}>⛶</button></header>
    <div className="sample-axes">
      <b>{["ω (rpm)","幅值 (A)","相位 (°)　 幅值 (dB)","iᵩ (A)","幅值 (dB)","PSD (dB/Hz)","iᵩ (A)","Im","f (Hz)"][id]}</b>
      {labels.map((v,i)=><span key={i} style={{top:i*100/(labels.length-1)+"%"}}>{v}</span>)}
      <svg viewBox="0 0 480 150" preserveAspectRatio="none">
        <path d={paths[id]} stroke={colors[id]} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke"/>
        {id===3&&Array.from({length:1200},(_,i)=>{
          const x=24+(i*137%1200)*.355;
          return <circle key={i} cx={x} cy={143-x*.29+Math.sin(i*5)*3} r="1.55" fill={colors[id]} opacity=".72"/>;
        })}
        {id===2&&<path d="M0 88 C300 90 210 132 480 136" fill="none" stroke="#9142da" strokeWidth="2"/>}
        {id===8&&Array.from({length:25},(_,i)=><path key={i} d={'M0 '+(i*6)+' l480 -42'} stroke={colors[i%7]} strokeWidth="5" opacity=".65"/>)}
      </svg>
      {id===2&&<em>Fc 315.8 Hz<br/>GM 12.4 dB<br/>PM 56.7°</em>}
      {(id===4||id===5)&&<em>250.00 Hz</em>}
      <footer>{xlabels.split(" ").map(x=><span key={x}>{x}</span>)}</footer>
      <center>{[0,6,8].includes(id)?"t (s)":id===3?"uᵩ (V)":id===7?"Re":"f (Hz)"}</center>
    </div>
  </article>
}
const metrics=[
 ["上升时间 (s)|0.082","峰值时间 (s)|0.118","调节时间 (s)|0.236","超调量 (%)|4.63","稳态误差 (rpm)|0.72"],
 ["主频 (Hz)|250.00","幅值 (dB)|−18.36","二次谐波 (Hz)|500.00","THD (%)|2.63","噪声底 (dB)|−109.21","有效值 RMS (A)|7.071"],
 ["增益裕度 (dB)|12.4","相位裕度 (°)|56.7","截止频率 (Hz)|315.8"]
];
export function SampleDesk({tool,choose}:{tool:string;choose:(s:string)=>void}){
  const [full,setFull]=useState<number|null>(null);
  const [tab,setTab]=useState(0);
  const [bottom,setBottom]=useState(0);
  const group=groups.findIndex(g=>g.includes(tool));
  const freq=group===1, bode=tool==="Bode 图"||group===2;
  const primary=groups[1].indexOf(tool);
  const selectTool=(next:string)=>{setFull(null);setTab(0);setBottom(0);choose(next)};
  const frequencyLayouts=[[0],[4,5,6],[5,4,6],[2],[7],[8]];
  const ids=bode?[2]:freq?frequencyLayouts[primary]:[0,1,2,3];
  const visible=full!==null&&ids.includes(full)?[full]:ids;
  const file=freq?"current_data.csv":"step_response.csv";
  const fields=bode?["传递函数|G(s)H(s)|G(s)","起始频率|10 Hz|1 Hz","截止频率|10 kHz|1 kHz","扫频方式|对数|线性","扫频点数|512|1024"]:
    freq?["采样率|20,000 Hz|10,000 Hz","分析通道|iᵩ (q轴电流)|ω (转速)","窗函数|Hann（汉宁窗）|Hamming","重叠率|50 %|75 %",primary===5?"窗口长度|256|512":"FFT 点数|32,768|16,384"]:
    ["分析工具|"+tool,"信号通道|ω (转速)|iᵩ (q轴电流)",...(group>2?["处理范围|全部样本|选中范围"]:[])];
  const rows=[metrics[bode?2:freq?1:0],["采样率|20 kHz","时长|1.000 s","样本数|20,000"],["文件|"+file,"项目|Servo_Demo"],["工具|"+tool,"状态|示例预览，未运行计算"]][bottom];
  return <>
    <aside className="sample-left">
      <header>项目资源</header>
      <details open><summary>▰　Servo_Demo</summary>
        <details open><summary>数据集 (4)</summary>
          {[file,"sine_sweep.csv","load_disturb.csv",freq?"step_response.csv":"foc_current.csv"].map((f,i)=><div key={f} className={i?"":"current"}>∿　{f}</div>)}
        </details>
        <details open><summary>通道 (5)</summary>
          {["ω (转速, rpm)","iᵩ (q轴电流, A)","uᵩ (q轴电压, V)","θ (电角度, rad)","e (误差, rpm)"].map((c,i)=><div key={c}><span style={{color:[colors[0],"#e45555","#14ab75",colors[1],"orange"][i]}}>{i<3?"☑":"□"} ━ </span>{c}</div>)}
        </details>
      </details>
      <details open><summary>分析历史</summary>
        {["阶跃响应","FFT 频谱分析","Bode 图"].map((t,i)=><button key={t} aria-pressed={tool===t} onClick={()=>selectTool(t)}>◷　{t}<small>{["14:32","14:20","13:56"][i]}</small></button>)}
      </details>
    </aside>
    <section className="sample-center">
      <header>{["系统响应分析","频率特性分析"].map((s,i)=><button key={s} aria-pressed={!!i===(freq||bode)} onClick={()=>{selectTool(i?"FFT 频谱分析":"阶跃响应")}}>{s}</button>)}
        <button style={{marginLeft:"auto"}} onClick={()=>setFull(visible.length===1?null:ids[0])}>⊞　{visible.length===1?"还原":"单图"}</button></header>
      <div className={"sample-grid count"+visible.length}>{visible.map(id=><Plot id={id} key={id} expand={()=>setFull(full===id?null:id)}/>)}</div>
      {!freq&&<header>时间范围　 t:　0.000　—　1.000 s <div className="sample-track"/></header>}
    </section>
    <aside className="sample-right">
      <header>{["分析参数","数据属性","图形属性"].map((s,i)=><button key={s} aria-pressed={i===tab} onClick={()=>setTab(i)}>{s}</button>)}</header>
      {tab===0?<div key={tool}><h4>{freq||bode?tool:"工具设置"}</h4>
        {fields.map(f=>{const [name,...opts]=f.split("|");return <label key={name}>{name}<select>{opts.map(o=><option key={o}>{o}</option>)}</select></label>})}
        <h4>{freq||bode?"显示设置":"计算选项"}</h4>
        {(freq||bode?["幅值 (dB)","对数频率轴","峰值标记","显示网格细节"]:["阶跃特性指标","稳态误差","上升 / 调节时间","超调量","峰值时间"]).map((s,i)=><label key={s}><input type="checkbox" defaultChecked={i<(freq?3:4)}/>{s}</label>)}
        {!freq&&!bode&&<><h4>滤波设置</h4><label>预处理<select><option>低通滤波</option><option>无</option></select></label><label>截止频率<input defaultValue="1.00 kHz"/></label><label>滤波阶次<input type="number" defaultValue={2}/></label></>}
      </div>:<div><h4>{tab===1?file:"当前图表"}</h4>{tab===1?"20,000 Hz · 20,000 点":visible.map(id=><p key={id} style={{color:colors[id]}}>{titles[id]}</p>)}</div>}
    </aside>
    <section className="sample-bottom">
      <header>▣　分析结果　{["关键指标","特征参数","数据集信息","运行消息"].map((s,i)=><button key={s} aria-pressed={bottom===i} onClick={()=>setBottom(i)}>{s}</button>)}</header>
      <div>{rows.map(row=><div key={row}>{row.split("|")[0]}<strong>{row.split("|")[1]}</strong></div>)}
        <aside>✓　示例预览<br/><small>{visible.length} 个图表　·　导入数据后可运行分析</small></aside>
      </div>
    </section>
  </>
}
