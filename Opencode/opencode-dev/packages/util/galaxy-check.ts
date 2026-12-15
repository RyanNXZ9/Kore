import {openGraph} from "./src/kore-graph"
import {mkdtemp,mkdir,writeFile,rm} from "node:fs/promises"
import {join} from "node:path"
import {tmpdir} from "node:os"
const root=await mkdtemp(join(tmpdir(),"kore-ui-")),project=join(root,"demo")
await mkdir(project)
for(let i=0;i<20;i++){
 await mkdir(join(project,"part"+i))
 await Promise.all(Array.from({length:34},(_,j)=>writeFile(join(project,"part"+i,j+".ts"),"export const value="+j)))
}
const html=await Bun.file("src/kore-graph.html").text()
const map=await Bun.file("../desktop/src/main/kore-map.html").text()
const brain=await Bun.file("../desktop/src/main/kore-brain.js").text()
const graph=await openGraph(html.replace("</html>",()=>map.replace("/* KORE_BRAIN_RENDERER */",()=>brain)+"</html>"),join(root,"graph"),project,"http://localhost")
try{
 const {active}=await (await fetch(graph.url+"projects")).json()
 await (await fetch(graph.url+"files/"+active+"?manual")).text()
 const proc=Bun.spawn(["node","-e",`
 const {chromium}=require("../../node_modules/.bun/playwright@1.60.0/node_modules/playwright")
 ;(async()=>{
 const browser=await chromium.launch({channel:"msedge",headless:true})
 try{
 const page=await browser.newPage()
 page.setDefaultTimeout(5000)
 const errors=[]
 page.on("pageerror",e=>errors.push(e.stack))
 await page.goto("${graph.url}")
 await page.waitForTimeout(900)
 console.log(errors.slice(0,2),await page.locator("body").innerText().then(t=>t.slice(0,180)))
 await page.click("#universe-toggle")
 await page.waitForTimeout(550)
 await page.screenshot({path:require("path").join(require("os").tmpdir(),"kore-galaxy.png")})
 await page.click("#health-toggle")
 await page.waitForTimeout(650)
 console.log(await page.locator("#lens").innerText().then(t=>t.slice(0,200)))
 await page.click("#live-toggle")
 await page.waitForTimeout(400)
 console.log(await page.locator("#lens").innerText())
 if(errors.length)throw Error(errors[0])
 }finally{await browser.close()}
 })()
 `],{stdout:"inherit",stderr:"inherit"})
 process.exitCode=await proc.exited
}finally{graph.close();await rm(root,{recursive:true,force:true})}
