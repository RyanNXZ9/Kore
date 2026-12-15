// Only user data is serialized. Templates never evaluate model output as source.
export function template(id: string, source: string): Record<string, string> {
  const lines = source
    .split("\n")
    .map((s) => s.replace(/^#+\s*/, "").trim())
    .filter((s) => s && s !== "---")
    .slice(0, 24)
  const data = JSON.stringify(lines.length ? lines : ["Kore Studio"])
  if (id === "remotion")
    return {
      "index.jsx":
        'import React from "react";import {registerRoot,Composition,AbsoluteFill,useCurrentFrame,interpolate} from "remotion";const lines=' +
        data +
        ";" +
        `
function Film(){
 const frame=useCurrentFrame(),i=Math.floor(frame/105),t=frame%105
 const a=interpolate(t,[0,16,88,104],[0,1,1,0],{extrapolateRight:"clamp"})
 return <AbsoluteFill style={{background:"radial-gradient(circle at 90% 95%,#13565c,#091424 65%)",justifyContent:"center",fontFamily:"Arial",color:"white",padding:140}}>
 <div style={{color:"#83ecd3",fontSize:35,letterSpacing:7}}>KORE STUDIO　/　{String(i+1).padStart(2,"0")}</div>
 <div style={{opacity:a,transform:"translateY("+(1-a)*48+"px)",fontWeight:700,fontSize:Math.min(110,960/Math.sqrt(lines[i].length)),marginTop:60,overflowWrap:"anywhere"}}>{lines[i]}</div>
 <div style={{position:"absolute",bottom:0,left:0,height:12,background:"#83ecd3",width:(frame+1)/(lines.length*105)*100+"%"}}/></AbsoluteFill>
}
registerRoot(()=> <Composition id="Kore" component={Film} durationInFrames={105*lines.length} fps={30} width={1920} height={1080}/>)
`,
    }
  if (id === "motion")
    return {
      "vite.config.mjs":
        'import motion from "@motion-canvas/vite-plugin"; export default {plugins:[(motion.default||motion)({proxy:false})]}',
      "src/project.ts":
        'import {makeProject} from "@motion-canvas/core";import scene from "./scene?scene";export default makeProject({scenes:[scene]})',
      "src/scene.ts":
        'import {makeScene2D,Txt,Circle} from "@motion-canvas/2d";import {all,waitFor} from "@motion-canvas/core";const lines=' +
        data +
        ";" +
        `
export default makeScene2D(function*(view){
 view.fill("#0d1828")
 const halo=new Circle({size:800,fill:"#12665e",opacity:.4,x:650,y:350})
 const title=new Txt({fill:"#e7fff9",fontFamily:"Arial",fontWeight:700,width:1550,textWrap:true,textAlign:"center"})
 view.add(halo);view.add(title)
 for(const line of lines){
 title.text(line);title.fontSize(Math.min(108,900/Math.sqrt(line.length)));title.opacity(0);title.y(80)
 yield* all(title.opacity(1,.6),title.y(0,.6),halo.scale(1.35,.6))
 yield* waitFor(2)
 yield* all(title.opacity(0,.5),halo.scale(1,.5))
 }
})`,
    }
  if (id === "manim")
    return {
      "scene.py":
        "from manim import *\nlines=" +
        data +
        "\n" +
        `
class Kore(Scene):
    def construct(self):
        self.camera.background_color = "#0b1425"
        axes = Axes(x_range=[-3,3,1], y_range=[-1,5,1], x_length=9, y_length=4, tips=False).shift(DOWN*.65)
        self.play(Create(axes))
        for i, label in enumerate(lines):
            title = Text(label, font_size=38)
            if title.width > 12: title.scale_to_fit_width(12)
            title.to_edge(UP)
            plot = axes.plot(lambda x: x*x/(i+2), color=TEAL)
            self.play(Write(title), Create(plot))
            self.wait(1)
            self.play(FadeOut(plot),FadeOut(title))
`,
    }
  const html =
    '<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#101923;color:white;font:14px Arial}button,label{padding:9px 14px;cursor:pointer;background:#253547;color:white;border:none;border-radius:6px}nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px}#app{height:100vh}.canvas-container{margin:16px auto}</style><div id="app"></div><script type="module" src="./main.jsx"></script>'
  if (id === "excalidraw")
    return {
      "index.html": html,
      "main.jsx": `
import React from "react"
import {createRoot} from "react-dom/client"
import {Excalidraw,convertToExcalidrawElements} from "@excalidraw/excalidraw"
import "@excalidraw/excalidraw/index.css"
const elements=convertToExcalidrawElements((${data}).map((text,i)=>({type:"rectangle",x:100+(i%3)*370,y:90+Math.floor(i/3)*210,width:305,height:150,backgroundColor:"#b2f2bb",label:{text,fontSize:20}})))
createRoot(document.querySelector("#app")).render(<Excalidraw initialData={{elements,scrollToContent:true}}/>)
`,
    }
  return {
    "index.html": html,
    "main.jsx": `
import {Canvas,FabricImage,Textbox,Rect} from "fabric"
document.querySelector("#app").innerHTML='<nav><button id="text">Texto</button><button id="rect">Bloco</button><label>Imagem<input hidden type="file" accept="image/png,image/jpeg,image/webp"></label><input type=color value="#42cfba"><button id="remove">Remover</button><button id="png">Baixar PNG</button><button id="svg">SVG para Penpot</button></nav><canvas id="art"></canvas>'
const q=s=>document.querySelector(s), c=new Canvas("art",{width:1080,height:608,backgroundColor:"#101b2a"})
function add(o){c.add(o);c.setActiveObject(o)}
function resize(){const k=Math.min(1,innerWidth/1080);c.setDimensions({width:1080*k+"px",height:608*k+"px"},{cssOnly:true})}
resize();window.onresize=resize
add(new Rect({left:54,top:95,width:10,height:360,fill:"#42cfba"}))
add(new Textbox((${data}).join("\\n"),{left:110,top:98,width:890,fontFamily:"Arial",fontSize:44,fill:"#ffffff"}))
q("#text").onclick=()=>add(new Textbox("Editar",{width:400,fontSize:48,fill:"white"}))
q("#rect").onclick=()=>add(new Rect({width:180,height:140,fill:q("input[type=color]").value}))
q("input[type=color]").oninput=e=>{c.getActiveObject()?.set("fill",e.target.value);c.requestRenderAll()}
q("input[type=file]").onchange=async e=>{if(!e.target.files.length)return;const url=URL.createObjectURL(e.target.files[0]);try{const im=await FabricImage.fromURL(url);im.scaleToWidth(400);add(im)}finally{URL.revokeObjectURL(url)}}
q("#remove").onclick=()=>{const items=c.getActiveObjects();c.discardActiveObject();c.remove(...items)}
function save(href,name){const a=document.createElement("a");a.href=href;a.download=name;a.click()}
q("#png").onclick=()=>save(c.toDataURL({format:"png",multiplier:2}),"Kore.png")
q("#svg").onclick=()=>save("data:image/svg+xml;charset=utf-8,"+encodeURIComponent(c.toSVG()),"Kore.svg")
`,
  }
}
