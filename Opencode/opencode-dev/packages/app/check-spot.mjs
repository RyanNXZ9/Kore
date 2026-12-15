import {build} from "vite"
import solid from "vite-plugin-solid"
import {chromium} from "../../node_modules/.bun/playwright@1.60.0/node_modules/playwright/index.mjs"
import {join} from 'node:path'
const entry=join(process.cwd(),"check.tsx")
const result=await build({configFile:false,logLevel:"error",plugins:[solid(),{name:"test",enforce:"pre",resolveId(id){
 if(id===entry)return entry
 if(id.startsWith("@/")||id.startsWith("@opencode/")||["./api","./dev-suite","./create-studio"].includes(id))return "\0mocks"
},load(id){
 if(id===entry)return 'import {render} from "solid-js/web";import {KoreSpotlight} from "./src/kore/spotlight";render(()=><KoreSpotlight current={()=>undefined}/>,document.body)'
 if(id==="\0mocks")return 'export const Session={},SessionMessage={},launchDevSuite=()=>{},launchCreateStudio=()=>{},useTabs=()=>({}),useGlobal=()=>({}),getKoreBridge=()=>({privateQuery:async()=>({answer:"Local answer",tokens:23})}),emitKoreToast=alert,updateKoreVisual=()=>{},useKoreVisual=()=>()=>({}),ServerConnection={},serverLabel=String,useServers=()=>({visible:[]})'
}}],build:{write:false,minify:false,lib:{entry,formats:["es"]}}})
const browser=await chromium.launch({channel:"msedge"})
try{
const page=await browser.newPage()
const errors=[]
page.on("pageerror",e=>errors.push(e.stack))
page.setDefaultTimeout(2600)
await page.route("http://localhost:11780/",r=>r.fulfill({contentType:"text/html",body:"<!doctype html><html><body></body></html>"}))
await page.goto("http://localhost:11780/")
for(const item of result[0].output)if(item.type==="chunk")await page.addScriptTag({type:"module",content:item.code});else if(item.fileName.endsWith(".css"))await page.addStyleTag({content:item.source})
await page.waitForTimeout(100)
const button=t=>page.getByRole("button",{name:t,exact:true}).first().click()
try{
await page.keyboard.press("Alt+Space")
await button("Canvas infinito")
await button("+ Ideia")
await page.locator("article textarea").fill("teste")
await button("Voltar")
await button("Canvas infinito")
if(await page.locator("article textarea").inputValue()!=="teste")throw Error("board persistence")
await button("Voltar")
for(const name of ["Comunidade","Temas animados","Conquistas","Automações prontas","Cloud Workspace","Área de transferência"]){await button(name);await button("Voltar")}
await page.locator(".kspot textarea").fill("Oi")
await button("Privado · local")
await page.getByText("Local answer").waitFor()
await button("Encerrar e apagar conversa")
console.log("Spotlight OK")
}finally{if(errors.length)throw Error(errors[0]);console.log((await page.locator("body").innerText()).slice(0,120))}
}finally{await browser.close()}
