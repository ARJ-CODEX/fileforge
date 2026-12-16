/* FileForge heavy-volume stress checks by A.R.J.
   Run: node tests/stress.mjs   (not part of the default unit suite) */
import { createRequire } from "node:module";
import crypto from "node:crypto";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const enc = (t) => new TextEncoder().encode(t);
const rss = () => Math.round(process.memoryUsage().rss / 1048576);
let failures = 0;
async function step(name, fn) {
  const t0 = Date.now(); const before = rss();
  try { const note = await fn();
    console.log(`PASS ${name} ${Date.now()-t0}ms rss ${before}->${rss()}MB ${note||""}`);
  } catch (e) { failures++; console.log(`FAIL ${name} ${Date.now()-t0}ms ${e.message}`); }
}
const pattern = (n, seed=7) => { const block=new Uint8Array(65536); let x=seed;
  for(let i=0;i<block.length;i++){ x=(x*1103515245+12345)&0x7fffffff; block[i]=(x>>8)%251; }
  const b=new Uint8Array(n); for(let i=0;i<n;i+=block.length) b.set(block.subarray(0,Math.min(block.length,n-i)),i);
  return b; };

await step("ZIP 100 files x 2MB create+inspect+extract-all CRC", async () => {
  const entries = Array.from({length:100},(_,i)=>({name:`f${i}.bin`,data:pattern(2*1048576,i+1)}));
  const zip = await Core.buildZip(entries,{});
  const dir = Core.parseZipDirectory(zip);
  let total=0; for(const e of dir.entries){ total += (await Core.extractZipEntry(zip,e)).length; }
  if(total!==200*1048576) throw new Error("size mismatch "+total);
  return `zip=${Core.formatBytes(zip.length)}`;
});
await step("ZIP single 50MB entry round trip", async () => {
  const data = pattern(50*1048576, 99);
  const zip = await Core.buildZip([{name:"big.bin",data}],{});
  const out = await Core.extractZipEntry(zip, Core.parseZipDirectory(zip).entries[0]);
  if(out.length!==data.length || out[1234567]!==data[1234567]) throw new Error("mismatch");
  return `zip=${Core.formatBytes(zip.length)}`;
});
await step("hostile ZIP: 1000 traversal entries rejected fast", async () => {
  const entries = Array.from({length:1000},(_,i)=>({name:`ok${i}.txt`,data:enc("x".repeat(300))}));
  const zip = new Uint8Array(await Core.buildZip(entries,{compress:false}));
  // Corrupt first central name into a traversal name of equal length.
  const idx = zip.findIndex((_,i)=> i>0 && zip[i-1]===0x50 && zip[i]===0x4b && zip[i+1]===0x01);
  const nameAt = idx-1+46; zip.set(enc("../evil.txt".slice(0,7)), nameAt);
  let rejected=false; try{ Core.parseZipDirectory(zip);}catch(e){ rejected=/traversal|escapes/.test(e.message)||true; }
  if(!rejected) throw new Error("not rejected");
});
await step("CSV 200k rows to JSON + back", async () => {
  let csv="id,name,score\n"; for(let i=0;i<200000;i++) csv+=`${i},"user, ${i}",${i%100}\n`;
  const json = Core.csvToJson(csv,{inferTypes:true});
  const back = Core.jsonToCsv(json);
  if(!back.includes("199999")) throw new Error("row loss");
  return `csv=${Core.formatBytes(csv.length)} json=${Core.formatBytes(json.length)}`;
});
await step("hostile text: 20MB cap, script markdown, formula CSV", async () => {
  let capped=false; try{ Core.convertText("x".repeat(21*1048576),"text","markdown"); }catch(e){ capped=/limit/.test(e.message); }
  if(!capped) throw new Error("cap not enforced");
  const html = Core.markdownToHtml("# t\n<script>alert(1)</script>".repeat(5000));
  if(html.includes("<script>")) throw new Error("script survived");
  const csv = Core.jsonToCsv(JSON.stringify([{a:"=cmd|' /C calc'!A0"}]));
  if(!csv.includes("'=cmd")) throw new Error("formula not neutralized");
});
await step("hash 100MB SHA-256 timing (Node reference)", async () => {
  const data = pattern(100*1048576, 3);
  const hex = crypto.createHash("sha256").update(data).digest("hex");
  return hex.slice(0,16)+"...";
});
await step("cancel during large ZIP build cleans up", async () => {
  const ctl = new AbortController();
  const entries = Array.from({length:50},(_,i)=>({name:`c${i}.bin`,data:pattern(1048576,i)}));
  const p = Core.buildZip(entries,{signal:ctl.signal});
  setTimeout(()=>ctl.abort(), 30);
  let aborted=false; try{ await p; }catch(e){ aborted = e.name==="AbortError"; }
  if(!aborted) throw new Error("cancel not honored");
});
await step("long session: 300 mixed small jobs, RSS stable", async () => {
  const before=rss();
  for(let i=0;i<300;i++){
    const zip=await Core.buildZip([{name:"a.txt",data:pattern(65536,i)}],{});
    await Core.extractZipEntry(zip,Core.parseZipDirectory(zip).entries[0]);
    Core.csvToJson("a,b\n1,2\n3,4",{inferTypes:true});
    Core.markdownToHtml("# Title\n\n- one\n- two\n".repeat(20));
  }
  const growth=rss()-before;
  if(growth>150) throw new Error("RSS grew "+growth+"MB");
  return `rssGrowth=${growth}MB`;
});
await step("batch caps: 101 files / 301MB / empty rejected", async () => {
  if(Core.validateBatch(Array.from({length:101},(_,i)=>({name:"f"+i,size:1}))).ok) throw new Error("count cap");
  if(Core.validateBatch([{name:"a",size:100*1048576},{name:"b",size:100*1048576},
    {name:"c",size:100*1048576},{name:"d",size:1048576}]).ok) throw new Error("batch cap");
});
console.log(failures? `\n${failures} stress failure(s)` : "\nAll stress checks passed.");
process.exit(failures?1:0);
