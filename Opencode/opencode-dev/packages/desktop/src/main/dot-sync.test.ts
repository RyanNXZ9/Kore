import {expect,test} from "bun:test"
import {mkdtempSync,rmSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {agenda} from "@opencode/util/dots"
import {atomic,blank,merge,paths,read,synchronize,type Item} from "./dot-sync"
const a={id:"a",text:"A",kind:"memory",done:false}
const b={...a,id:"b",text:"B"}
test("independent edits and deletions merge without reviving stale data",()=>{
 expect(merge([a],[a],[])).toEqual([])
 expect(merge([a],[],[a])).toEqual([])
 expect(merge([a],[{...a,text:"edit"}],[])[0].text).toBe("edit")
 expect(merge([], [a],[b])).toEqual([b,a])
})
test("active profile changes what Dot reads and an edit during upload survives",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"dot-cloud-"))
 const id="a".repeat(32)
 const {file,meta,marker}=paths(dir,id)
 try{
 atomic(file,JSON.stringify([a]))
 atomic(marker,id)
 atomic(meta,JSON.stringify({...blank,enabled:true}))
 await synchronize(dir,id,async payload=>{
  if(!payload.items)return {revision:1,items:[b]}
  await agenda({action:"add",kind:"task",text:"later"},dir)
  return {revision:2,items:payload.items}
 },()=>true)
 expect(read<Item[]>(file,[]).map(x=>x.text)).toEqual(["B","A","later"])
 atomic(marker,"b".repeat(32))
 expect((await agenda({action:"list"},dir)).items).toEqual([])
 rmSync(marker)
 expect((await agenda({action:"list"},dir)).items).toEqual([])
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test("account switch aborts the write and a missing file does not erase cloud data",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"dot-cloud-"))
 const id="a".repeat(32),{file,meta}=paths(dir,id)
 try{
 atomic(meta,JSON.stringify({revision:1,items:[a],enabled:true}))
 const request=async (payload:{items?:Item[]})=>{expect(payload.items).toBeUndefined();return {revision:1}}
 await synchronize(dir,id,request,()=>false)
 expect(read(file,null)).toBeNull()
 await synchronize(dir,id,request,()=>true)
 expect(read(file,[])).toEqual([a])
 }finally{rmSync(dir,{recursive:true,force:true})}
})
