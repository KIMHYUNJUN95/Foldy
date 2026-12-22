// PLAYWRIGHT_PATH=/path/to/playwright-core CHROME_CHANNEL=chrome node scripts/dev/task-note-check.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const mocks = {
  "@/app/mobile/tasks/[id]/actions": `
    export const updateTaskCore=()=>{};
    export async function addTaskUpdate(data){
      window.ids.push(data.get("noteId"));
      window.calls.push([data.get("body"), ...data.getAll("imageUrls")]);
      return window.calls.length > 1;
    }`,
  "@/components/requests/request-image-upload": `
    export async function uploadRequestImages(){
      window.uploads++;
      await new Promise(done=>window.finish=done);
      return {imageUrls:["photo"]};
    }`,
  "@/lib/haptics": "export const haptic=()=>{}",
  "@/app/mobile/tasks/new/actions": "export const createTask=()=>{}",
  "@/components/request-image": "export const RequestImage=()=>null",
  "@/components/tasks/task-schedule-sheet": "export const TaskSchedulePicker=()=>null",
  "@/components/tasks/share-picker": "export const SharePicker=()=>null",
  "@/components/tasks/context-link-section": "export const ContextLinkSection=()=>null",
  "@/components/tasks/context-picker-sheet": "export const ContextPickerSheet=()=>null",
  probe: `
    import {createElement as h} from "react";
    import {createRoot} from "react-dom/client";
    import {TaskNoteForm} from "@/components/tasks/task-note-form";
    import {TaskCreateForm} from "@/components/tasks/task-create-form";
    import {getDictionary} from "@/lib/i18n";
    const d=getDictionary("ko"), root=createRoot(document.querySelector("main"));
    const props={userId:"qa",locale:"ko",savedNotes:[],expectedUpdatedAt:"v1",taskId:"test",organizationId:"test",copy:d.tasks,imgCopy:d.requestImages};
    window.ids=[];window.calls=[];window.uploads=0;
    window.note=(userId="qa")=>root.render(h(TaskNoteForm,{...props,userId,key:crypto.randomUUID()}));
    window.note();
    window.create=(projectId,defaultTitle,org="test",userId="qa")=> root.render(h(TaskCreateForm,{
      ...props,key:crypto.randomUUID(),organizationId:org,userId,users:[],buildingLabels:{},taskId:undefined,
      projectId,defaultTitle,expectedUpdatedAt:""
    }));
    window.edit=(maxImages,version="v1",title="test")=>root.render(h(TaskCreateForm,{...props,expectedUpdatedAt:version,key:maxImages+version,taskId:"edit-"+maxImages,maxImages,
      users:[],buildingLabels:{},locale:"ko",mode:"edit",initial:{title,description:"",
      imageUrls:Array(maxImages-1).fill("existing"),tags:[],priority:"normal"}}));
  `,
};
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error", resolve:{alias:{"@":resolve("src")}},
  define:{"process.env.NODE_ENV":'"production"'},
  plugins:[{
    name:"probe",enforce:"pre",
    resolveId(id){id=id.replace(resolve("src")+"/", "@/");if(Object.hasOwn(mocks,id))return "\0"+id;},
    load(id){if(id.startsWith("\0"))return mocks[id.slice(1)];return mocks[id.replace(resolve("src")+"/", "@/").replace(/\.tsx?$/, "")];},
  }],
  build:{write:false,rollupOptions:{input:"probe",output:{format:"iife",codeSplitting:false}}},
});
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL});
const file = {name:"one.gif",mimeType:"image/gif",buffer:Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==","base64")};
try {
  for (const width of [390,640,1024]) {
    const page = await browser.newPage({viewport:{width,height:844}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("https://qa.invalid/", route => route.fulfill({contentType:"text/html",body:"<main></main>"}));
    await page.goto("https://qa.invalid/");
    await page.addScriptTag({content:output.find(x=>x.type==="chunk").code});
    const toggle=page.locator("button[aria-pressed]");
    const input=page.locator("input[enterkeyhint]");
    const picker=page.locator("input[type=file]");
    const submit=page.locator("button[type=submit]");
    await input.fill("memo");
    await toggle.click();
    await picker.setInputFiles(file);
    await page.locator("img").waitFor();
    await toggle.click();
    await toggle.click();
    await page.locator("img").waitFor();
    await page.locator("form").evaluate(form=>{form.requestSubmit();form.requestSubmit();});
    await page.waitForFunction(()=>window.finish);
    assert.equal(await submit.isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.uploads),1);
    await page.evaluate(()=>window.finish());
    await page.getByRole("alert").waitFor();
    assert.equal(await input.inputValue(),"memo");
    assert.equal(await page.locator("img").count(),1);
    await submit.click();
    await page.waitForFunction(()=>document.querySelector("[enterkeyhint]").value==="");
    assert.ok(await page.evaluate(()=>window.ids[0] && window.ids[0]===window.ids[1]));
    assert.deepEqual(await page.evaluate(()=>window.calls),[["memo","photo"],["memo","photo"]]);
    assert.equal(await page.evaluate(()=>window.uploads),1);
    assert.equal(await page.locator("img").count(),0);
    // 사진을 펼치는 동안 닫아도 오류를 숨긴 채 본문만 보내지 않는다.
    await input.fill("unsaved");
    await toggle.click();
    await page.evaluate(()=>{
      window.createImageBitmap=()=>new Promise((_,reject)=>{window.failDecode=()=>reject(Error("decode"));});
    });
    await picker.setInputFiles({name:"bad.jpg",mimeType:"image/jpeg",buffer:Buffer.from("bad")});
    await page.waitForFunction(()=>!!window.failDecode);
    assert.ok(await submit.isDisabled());
    await toggle.click();
    await page.evaluate(()=>window.failDecode());
    await page.locator("button.tkw-err").waitFor();
    assert.ok(await submit.isDisabled());
    await page.locator("button.tkw-err").click();
    await page.locator("[role=alert] button").click();
    assert.ok(await submit.isEnabled());
    await picker.setInputFiles(file);
    await page.locator("img").waitFor();
    await page.evaluate(()=>window.note("other"));
    await page.waitForFunction(()=>document.querySelector("[enterkeyhint]").value==="");
    await page.evaluate(()=>window.note());
    await page.waitForFunction(()=>document.querySelector("[enterkeyhint]").value==="unsaved");
    await page.getByRole("alert").waitFor();
    assert.ok(await submit.isDisabled());
    await page.locator("[role=alert] button").click();
    assert.ok(await submit.isEnabled());
    const title=page.locator("input[name=title]");
    for(const [project,seed,org,user,expected] of [
      ["a","alpha","org","u","alpha"],["b","beta","org","u","beta"],
      ["a","alpha","org","v","alpha"],["a","alpha","org2","u","alpha"],
      ["a","alpha","org","u","project draft"],
    ]){
      const old=await page.locator("form").elementHandle();
      await page.evaluate(args=>window.create(...args),[project,seed,org,user]);
      await old.waitForElementState("hidden");
      await title.waitFor();
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
      assert.equal(await title.inputValue(),expected);
      if(project==="a" && user==="u" && org==="org") await title.fill("project draft");
    }
    for(const max of [5,20]){
      await page.evaluate(n=>window.edit(n),max);
      const more=page.locator(".tkw-moretog");
      await more.waitFor();
      await page.waitForFunction(n=>document.querySelectorAll(".tkw-imgs__t").length===n-1,max);
      await picker.setInputFiles([file,{...file,name:"two.gif"}]);
      await page.locator(".tkw-uploader [role=alert]").waitFor();
      await picker.setInputFiles(file);
      const preview=page.locator(".tkw-uploader img");
      await preview.waitFor();
      await more.click();
      assert.equal(await preview.isVisible(),false);
      await more.click();
      await preview.waitFor();
      await title.fill("local edit");
      await page.evaluate(n=>window.edit(n,"v2","changed by teammate"),max);
      await page.waitForFunction(()=>document.querySelector("input[name=title]")?.value==="changed by teammate");
      await page.locator(".tkw-form__err").waitFor();
      assert.equal(await title.inputValue(),"changed by teammate");
    }
    assert.deepEqual(errors,[]);
    console.log(width,"PASS");
    await page.close();
  }
} finally { await browser.close(); }
