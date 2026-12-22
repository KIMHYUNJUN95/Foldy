import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";
import { mocks } from "../../guest-composer-mocks.mjs";

if (!process.argv[2]) throw Error("Pass a new temporary output directory");
const dir = resolve(process.argv[2]);
await mkdir(dir);
await mkdir(resolve(dir, "mobile/messages/local"), {recursive:true});

const entry = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { getDictionary } from "@/lib/i18n";
  import { Composer } from "@/components/guest-messages/gm-parts";
  import "@/components/guest-messages/guest-messages.css";
  const d = getDictionary("ko");
  window.unexpected = async () => {
    document.body.textContent = "Unexpected send";
    throw Error("Unexpected send");
  };
  createRoot(document.querySelector("#root")).render(h("div", {className:"gm-root gm-mthread"},
    h("div", {className:"gm-mfoot"},
      h("div", {className:"gm-aistatus gm-aistatus--line", "data-status":"human_active"}, "QA-STATUS"),
      h(Composer, {
      organizationId:"local", variant:"phone", locale:"ko", canReply:true, canManageReplies:false,
      copy:d.guestMessages, clockCopy:d.worldClock, notify:()=>{}, onSent:window.unexpected,
      thread:{conversation:{id:"local",channel:"airbnb",guestLanguage:"ja"},messages:[],reservation:{}},
      sendReply:window.unexpected,
    }))));
`;
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"keyboard-test", enforce:"pre",
    resolveId(id) {
      if (id === "test-entry" || Object.hasOwn(mocks,id)) return "\0"+id;
    },
    load(id) {
      if (id.startsWith(resolve("src")+"/")) {
        const key="@"+id.slice(resolve("src").length).replace(/\.tsx?$/, "");
        if (Object.hasOwn(mocks,key)) return mocks[key];
      }
      if (id === "\0test-entry") return entry;
      if (id.startsWith("\0")) return mocks[id.slice(1)];
    },
  }],
  build:{write:false,rollupOptions:{input:"test-entry",output:{format:"iife",codeSplitting:false}}},
});

await writeFile(resolve(dir, "realComposer.js"), output.find(f=>f.type==="chunk").code);
await writeFile(resolve(dir, "mobile/messages/local/index.html"), `
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="connect-src 'none'; form-action 'none'">
<style>body{padding-top:120px} textarea{width:90%;font-size:18px;min-height:84px}</style>
<div style="position:fixed;top:70px;z-index:10000">FOLDY-QA-LOCAL</div>
<div id="root"></div>
<script>window.process={env:{NODE_ENV:"production"}}</script>
<script src="/realComposer.js"></script>`);

// Android Debug starts at the origin root and allows NativeReply only on thread paths.
await writeFile(resolve(dir, "index.html"), '<meta http-equiv="refresh" content="0;url=/mobile/messages/local/">');
