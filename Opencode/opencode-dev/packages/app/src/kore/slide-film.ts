import type { PresentationDeck } from "@opencode/util/kore-office"
import { scenes } from "@opencode/util/kore-scenes"

export async function renderFilm(deck:PresentationDeck){
  if(deck.slides.length>40) throw Error("O vídeo aceita até 40 slides.")
  const canvas=document.createElement("canvas")
  canvas.width=1920
  canvas.height=1080
  const ctx=canvas.getContext("2d")!
  const frames:string[]=[]
  for(const [i,scene] of scenes(deck).entries()){
    ctx.fillStyle="#"+scene.background
    ctx.fillRect(0,0,1920,1080)
    ctx.fillStyle="#"+scene.accent
    ctx.fillRect(0,1068,1920*scene.progress,12)
    for(const b of scene.blocks){
      let size=Math.floor(b.size)
      for(;;size-=2){
        if(size<20) throw Error("Encurte o texto do slide "+(i+1)+" para manter a leitura em vídeo.")
        ctx.font=(b.bold?"bold ":"")+size+"px "+b.font
        const lines:string[]=[]
        let line=""
        for(const word of b.text.trim().split(/\s+/)){
          const next=line?line+" "+word:word
          if(line && ctx.measureText(next).width>b.w){lines.push(line);line=word}
          else line=next
        }
        lines.push(line)
        const height=size*1.16
        if(height*lines.length>b.h||lines.some(l=>ctx.measureText(l).width>b.w)) continue
        ctx.fillStyle="#"+b.color
        ctx.textBaseline="middle"
        lines.forEach((l,n)=>ctx.fillText(l,b.x,b.y+b.h/2+(n-(lines.length-1)/2)*height))
        break
      }
    }
    frames.push(canvas.toDataURL().split(",")[1]!)
    await new Promise(resolve=>setTimeout(resolve,0))
  }
  return frames
}
