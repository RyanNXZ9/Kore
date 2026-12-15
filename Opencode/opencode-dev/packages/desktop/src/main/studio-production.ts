import PptxGenJS from "pptxgenjs"
import type { PresentationDeck } from "@opencode/util/kore-office"
import { scenes } from "@opencode/util/kore-scenes"
import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile, copyFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

export async function professionalDeck(deck:PresentationDeck){
  const pptx = new PptxGenJS()
  pptx.layout="LAYOUT_WIDE"
  pptx.author="Kore Studio"
  pptx.title=deck.title
  for(const scene of scenes(deck)){
    const page=pptx.addSlide()
    page.background={color:scene.background}
    page.addShape(pptx.ShapeType.rect,{x:0,y:7.42,w:13.333*scene.progress,h:.08,line:{transparency:100},fill:{color:scene.accent}})
    for(const b of scene.blocks) page.addText(b.text,{
      x:b.x/144,y:b.y/144,w:b.w/144,h:b.h/144,
      fontSize:b.size/2,fontFace:b.font,color:b.color,bold:b.bold,margin:0,fit:"shrink",valign:"middle"
    })
    if(scene.notes) page.addNotes(scene.notes)
  }
  return Buffer.from(await pptx.write({outputType:"nodebuffer",compression:true}) as Uint8Array)
}

export async function encodeFilm(bin:string,frames:string[],target:string,seconds:number){
  if(!Array.isArray(frames)||!frames.length||frames.length>40||!Number.isInteger(seconds)||seconds<2||seconds>20)
    throw Error("Use de 1 a 40 slides e de 2 a 20 segundos por slide.")
  const dir=await mkdtemp(join(tmpdir(),"kore-film-"))
  try{
    for(const [i,data] of frames.entries()){
      if(typeof data!=="string"||data.length>4000000||!data.startsWith("iVBORw0KGgo")) throw Error("Quadro PNG inválido.")
      const png=Buffer.from(data,"base64")
      if(png.readUInt32BE(16)!==1920||png.readUInt32BE(20)!==1080) throw Error("Use quadros Full HD.")
      await writeFile(join(dir,i+".png"),png)
    }
    const out=join(dir,"video.mp4")
    await promisify(execFile)(bin,["-hide_banner","-loglevel","error","-framerate","1/"+seconds,"-i",join(dir,"%d.png"),
      "-vf","fps=30,fade=t=in:d=0.35,fade=t=out:st="+(frames.length*seconds-.4)+":d=0.4,format=yuv420p",
      "-c:v","libx264","-preset","veryfast","-crf","18","-movflags","+faststart",out],{windowsHide:true,timeout:600000})
    await copyFile(out,target)
  }finally{await rm(dir,{recursive:true,force:true})}
}
