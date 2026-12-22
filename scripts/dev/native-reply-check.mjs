// Real StaffComposer, fake Capacitor + send action. No network, including translation.
import assert from "node:assert/strict";

export async function checkNativeReply(browser, output) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", r => r.request().isNavigationRequest()
    ? r.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width"><style>body{margin:0} [data-shell-scroll]{overflow:auto;height:100dvh;--tabbar-h:80px}</style><div data-shell-scroll><div id="root" data-shell-column></div></div>'})
    : r.abort());
  await page.goto("https://localhost/mobile/messages/local");
  await page.evaluate(() => {
    window.lang="ko";
    window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"ios",isPluginAvailable:name=>name==="NativeReply"};
    window.sent=[];
    window.unexpected=async payload => {
      window.sent.push(payload.body);
      return {ok:false,errorKey:"unexpected"};
    };
    window.fieldFocus=0;
    document.addEventListener("focusin",event=>{
      if(event.target.matches(".gm-field__input")) window.fieldFocus++;
    });
    window.edits=[];
    window.dismissed=[];
    window.nativeBridge={
      addListener:async (_,fn) => {
        window.change=fn;
        return {remove:async()=>{if(window.change===fn) window.change=null}};
      },
      edit:options => new Promise((resolve,reject)=>{
        window.edits.push(options);
        window.finish=(text,send)=>resolve({id:options.id,text,send});
        window.fail=()=>reject(Error("unavailable"));
      }),
      dismiss:async ({id})=>{window.dismissed.push(id)},
    };
  });
  for (const file of output) {
    if (file.type==="chunk") await page.addScriptTag({content:file.code});
    else if (file.fileName.endsWith(".css")) await page.addStyleTag({content:String(file.source)});
  }
  const field=page.locator(".gm-field__input");
  const open=async n=>{
    // 실제 좌표를 탭한다. textarea.click()은 iOS의 포커스 이동을 재현하지 못한다.
    await field.scrollIntoViewIfNeeded();
    const box=await field.boundingBox();
    const before=await page.evaluate(()=>window.fieldFocus);
    await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
    assert.equal(await page.evaluate(()=>window.fieldFocus),before,"Web input took focus before native editor");
    await page.waitForFunction(n=>window.edits.length===n,n);
  };
  const footer = page.locator(".gm-mfoot");
  await footer.evaluate(el => {
    const status = document.createElement("div");
    status.className = "gm-aistatus gm-aistatus--line";
    status.dataset.status = "human_active";
    status.textContent = "Staff";
    el.prepend(status);
    const scroll = el.closest("[data-shell-scroll]");
    scroll.scrollTop = scroll.scrollHeight;
  });
  const heights = () => footer.evaluate(el => [
    el.offsetHeight, el.querySelector(".gm-aistatus").offsetHeight,
    el.querySelector(".gm-composer").offsetHeight,
  ]);
  const normal = await heights();
  assert.ok(normal.every(value => value > 0));
  await open(1);
  await field.waitFor({state:"hidden"});
  console.log("Reply footer, status, composer before and during native editing", normal, await heights());
  assert.deepEqual(await heights(),[0,0,0]);
  await page.evaluate(()=>{
    window.change({id:"other",text:"wrong"});
    window.change({id:window.edits[0].id,text:"안녕하세요"});
    window.finish("안녕하세요 日本語",false);
  });
  await field.waitFor();
  assert.equal(await field.inputValue(),"안녕하세요 日本語");
  assert.deepEqual(await heights(),normal);
  assert.ok(await footer.evaluate(el=>{
    const scroll=el.closest("[data-shell-scroll]");
    return Math.abs(scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop)<2;
  }),"Dismissal lost the end of the conversation");
  assert.ok(await page.locator(".gm-send-round").evaluate(el=>{
    const box=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
  }), "Native trigger obscures Send");
  await open(2);
  assert.equal(await page.evaluate(()=>window.edits[1].text),"안녕하세요 日本語");
  await page.evaluate(()=>window.finish("최종 입력 🙂",true));
  await page.waitForFunction(()=>window.sent.length===1);
  assert.deepEqual(await page.evaluate(()=>window.sent),["최종 입력 🙂"]);
  await open(3);
  await page.evaluate(()=>{window.writer="new";window.draw()});
  await page.waitForFunction(()=>window.dismissed.length===1);
  await page.evaluate(()=>window.finish("stale",true));
  await field.waitFor();
  assert.equal(await field.inputValue(),"");
  const shell = page.locator("[data-shell-scroll]");
  const readingTop = await shell.evaluate(el => {
    el.scrollTop = el.scrollHeight - el.clientHeight - 115;
    return el.scrollTop;
  });
  assert.ok(readingTop > 0);
  await open(4);
  await field.waitFor({state:"hidden"});
  assert.deepEqual(await heights(),[0,0,0]);
  await page.evaluate(()=>window.dispatchEvent(new Event("pagehide")));
  await field.waitFor();
  assert.ok(Math.abs(await shell.evaluate(el => el.scrollTop) - readingTop) < 2, "Lost reading position");
  await page.evaluate(()=>window.finish("cancelled",true));
  assert.equal(await field.inputValue(),"");
  await page.locator("select").first().selectOption({index:1});
  await open(5);
  await page.evaluate(()=>window.finish("번역 전 확인",true));
  await page.locator(".gm-preview").waitFor();
  assert.equal(await page.locator(".gm-preview textarea").inputValue(),"Translation");
  assert.equal(await page.evaluate(()=>window.sent.length),1);
  await page.locator(".gm-preview button").first().tap();
  await page.locator(".gm-tools [aria-pressed]").tap();
  await open(6);
  await page.evaluate(()=>window.finish("메모",false));
  await field.waitFor();
  assert.equal(await field.inputValue(),"메모");
  await page.locator(".gm-tools [aria-pressed]").tap();
  assert.equal(await field.inputValue(),"번역 전 확인");
  await page.locator(".gm-composer__langline button").tap();
  assert.ok(await field.isEditable());
  await page.locator(".gm-composer__langline button").tap();
  await open(7);
  await page.evaluate(()=>window.fail());
  await page.waitForFunction(()=>!document.querySelector(".gm-field__input").readOnly);
  await field.fill("web");
  assert.equal(await field.inputValue(),"web");
  assert.deepEqual(await page.evaluate(()=>window.sent),["최종 입력 🙂"]);
  await page.evaluate(()=>{window.writer="restored";window.draw()});
  await page.waitForFunction(()=>document.querySelector(".gm-field__input")?.value==="restored draft");
  await open(8);
  await page.evaluate(()=>window.sentElsewhere());
  await field.waitFor();
  await page.evaluate(()=>window.finish("restored draft",true));
  assert.equal(await field.inputValue(),"");
  assert.deepEqual(await page.evaluate(()=>window.sent),["최종 입력 🙂"]);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log("Native reply draft, explicit send, account isolation and web fallback passed");
}
