import { DECK_THEMES, type PresentationDeck } from "./kore-office"

export function scenes(deck: PresentationDeck) {
  const p = DECK_THEMES[deck.theme] ?? DECK_THEMES.dark
  return deck.slides.map((slide,index)=>{
    const items = slide.bullets.filter(t=>t.trim())
    const cover = !items.length
    const blocks: {text:string,x:number,y:number,w:number,h:number,size:number,color:string,bold:boolean,font:string}[]=[]
    function line(text:string,x:number,y:number,w:number,h:number,size:number,color:string,bold=false,font="Arial"){
      blocks.push({text,x,y,w,h,size,color,bold,font})
    }
    line("KORE    /    STUDIO",112,58,760,56,26,p.muted,true)
    line(String(index+1).padStart(2,"0")+"   /   "+String(deck.slides.length).padStart(2,"0"),1610,58,230,56,28,p.muted)
    line(slide.title,110,cover?320:150,1680,cover?300:190,cover?116:80,p.fg,true,deck.theme==="editorial"?"Georgia":"Arial")
    if(slide.subtitle) line(slide.subtitle,112,cover?625:350,1660,115,44,p.muted)
    const start=slide.subtitle?500:390
    const step=(993-start)/items.length
    items.forEach((item,i)=>{
      line(String(i+1).padStart(2,"0"),112,start+i*step,96,step-6,32,p.accent,true)
      line(item,235,start+i*step,1550,step-6,Math.min(49,step*.61),p.fg)
    })
    return {blocks,background:p.bg,accent:p.accent,progress:(index+1)/deck.slides.length,notes:slide.notes}
  })
}
